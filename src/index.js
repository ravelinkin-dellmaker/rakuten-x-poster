import "dotenv/config";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { fetchRanking, searchItems } from "./rakuten.js";
import { formatTweet } from "./formatTweet.js";
import { buildPoolEntry, mergePool } from "./pool.js";
import { detectRisers, buildSnapshot } from "./trending.js";
import { generateComment, getFatalCommentError } from "./comment.js";
import { checkItem, checkComment, isSafeName } from "./safety.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const configPath = path.join(__dirname, "..", "config.json");
const historyPath = path.join(__dirname, "history.json");
const tcgHistoryPath = path.join(__dirname, "tcgHistory.json");
const snapshotPath = path.join(__dirname, "rankSnapshot.json");
const poolPath = path.join(__dirname, "..", "docs", "pool.json");

async function loadJson(filePath, fallback) {
  try {
    const raw = await readFile(filePath, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === "ENOENT") return fallback;
    throw err;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 紹介文づくり（Gemini）が遅い日でも、この時間を過ぎたら新しい候補を試すのをやめて保存へ進む
const TIME_BUDGET_MS = 30 * 60 * 1000;
const startedAt = Date.now();

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 順位の記録は「楽天のジャンル番号ごと」に持つ（v2）。前の形（ジャンル1つだけの記録）は使わない
function normalizeSnapshot(raw) {
  if (raw && raw.version === 2 && raw.genres) return raw;
  return { version: 2, genres: {} };
}

// ボードで「🚫 投稿しない」にした商品は「skip:商品コード」として共有の記録に入っている
const SKIP_PREFIX = "skip:";

async function loadSkippedCodes(doneApi) {
  if (!doneApi) return new Set();
  try {
    const res = await fetch(doneApi, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const list = await res.json();
    return new Set(list.filter((c) => typeof c === "string" && c.startsWith(SKIP_PREFIX)).map((c) => c.slice(SKIP_PREFIX.length)));
  } catch (err) {
    // 読めない日は除外なしで続ける（ボードの表示では投稿しないものは出ない）
    console.warn("「投稿しない」の記録を読めませんでした:", err.message);
    return new Set();
  }
}

const DEFAULT_CONFIG = {
  doneApi: "",
  period: "realtime",
  historySize: 150,
  referer: "https://x.com/",
  maxPoolDisplay: 45,
  minPerGenre: 3,
  maxTriesPerGenre: 10,
  trendingEnabled: true,
  trendingPerGenre: 1,
  trendingRankJump: 5,
  genres: [{ key: "all", label: "総合", icon: "🏆", hashtag: "総合", genreIds: ["0"] }],
  tcg: { enabled: false, genreLabel: "トレカ新着", poolSize: 2, keywords: [] },
};

async function main() {
  const config = { ...DEFAULT_CONFIG, ...(await loadJson(configPath, {})) };
  const history = await loadJson(historyPath, []);
  const historySet = new Set(history);
  const tcgHistory = await loadJson(tcgHistoryPath, []);
  const existingPool = await loadJson(poolPath, []);
  const previousSnapshot = normalizeSnapshot(await loadJson(snapshotPath, {}));
  const nextSnapshot = { version: 2, genres: { ...previousSnapshot.genres } };
  const skippedCodes = await loadSkippedCodes(config.doneApi);
  if (skippedCodes.size > 0) console.log(`「投稿しない」にした商品 ${skippedCodes.size}件は選びません`);

  const dryRun = process.env.DRY_RUN === "true";
  const geminiApiKey = process.env.GEMINI_API_KEY;
  // 手元でジャンル選び・危ない商品の除外だけを試すとき用（DRY_RUN のときだけ）。本番では使えない
  const stubComment = dryRun && !geminiApiKey;
  if (!geminiApiKey && !dryRun) {
    throw new Error("GEMINI_API_KEY が設定されていません（紹介文は必ず付ける方針なので、キーが無いと投稿案を作れません）");
  }
  if (stubComment) console.log("(GEMINI_API_KEY が無いので、試し用の仮の紹介文で動かします)");

  const auth = {
    appId: process.env.RAKUTEN_APP_ID,
    accessKey: process.env.RAKUTEN_ACCESS_KEY,
    affiliateId: process.env.RAKUTEN_AFFILIATE_ID,
    referer: config.referer,
  };

  const minPerGenre = config.minPerGenre;
  const pickedCodes = new Set();
  const newEntries = [];
  const shortages = [];

  async function makeComment(item, genreLabel) {
    if (stubComment) return `（試し用の仮の紹介文）${genreLabel}の人気商品です。`;
    return generateComment({ apiKey: geminiApiKey, item, genreLabel });
  }

  // ① ジャンル（コスメ・生活・電化製品）ごとに、ランキングから最低 minPerGenre 件をランダムに選ぶ
  for (const genre of config.genres) {
    console.log(`\n=== ${genre.label} ===`);
    const items = [];
    const risers = [];
    for (const genreId of genre.genreIds) {
      try {
        const ranking = await fetchRanking({ ...auth, genreId, period: config.period });
        if (config.trendingEnabled) {
          risers.push(
            ...detectRisers(ranking, previousSnapshot.genres[genreId], {
              minJump: config.trendingRankJump,
              maxResults: ranking.length,
            })
          );
        }
        nextSnapshot.genres[genreId] = buildSnapshot(ranking);
        items.push(...ranking);
      } catch (err) {
        console.error(`ランキングの取得に失敗(ジャンル ${genreId}):`, err.message);
      }
      await sleep(1200); // 楽天APIの回数制限（1秒に1回）に合わせる
    }

    // 危ない商品を外す
    const unique = [...new Map(items.map((item) => [item.itemCode, item])).values()];
    const safe = [];
    for (const item of unique) {
      if (skippedCodes.has(item.itemCode)) continue;
      const result = checkItem(item);
      if (result.safe) safe.push(item);
      else console.log(`  除外(${result.reason}): ${item.itemName.slice(0, 40)}`);
    }

    // 候補の順番: 急上昇（まだ出していない物）→ まだ出していない物をランダム → 足りなければ前に出した物をランダム
    const safeCodes = new Set(safe.map((item) => item.itemCode));
    const trending = risers
      .filter((item) => safeCodes.has(item.itemCode) && !historySet.has(item.itemCode))
      .slice(0, config.trendingPerGenre);
    const trendingCodes = new Set(trending.map((item) => item.itemCode));
    const fresh = shuffle(safe.filter((item) => !historySet.has(item.itemCode) && !trendingCodes.has(item.itemCode)));
    const filler = shuffle(safe.filter((item) => historySet.has(item.itemCode)));
    const candidates = [
      ...trending.map((item) => ({ item, source: "trending" })),
      ...fresh.map((item) => ({ item, source: "ranking" })),
      ...filler.map((item) => ({ item, source: "ranking" })),
    ];

    let picked = 0;
    let tries = 0;
    for (const { item, source } of candidates) {
      if (picked >= minPerGenre || tries >= config.maxTriesPerGenre || getFatalCommentError()) break;
      if (Date.now() - startedAt > TIME_BUDGET_MS) {
        console.warn(`  ${TIME_BUDGET_MS / 60000}分を過ぎたので、ここで打ち切ります`);
        break;
      }
      if (pickedCodes.has(item.itemCode)) continue;
      tries++;
      const comment = await makeComment(item, genre.label);
      if (!comment) {
        console.warn(`  紹介文が作れなかったので次の候補へ: ${item.itemName.slice(0, 30)}`);
        continue;
      }
      const tweetText = formatTweet(item, genre.hashtag || genre.label, comment);
      newEntries.push(buildPoolEntry(item, tweetText, source, comment, genre));
      pickedCodes.add(item.itemCode);
      picked++;
      console.log(`  ○ ${source === "trending" ? "📈" : "  "} ${item.itemName.slice(0, 30)}…\n      💬 ${comment}`);
    }
    if (picked < minPerGenre) shortages.push(`${genre.label} ${picked}/${minPerGenre}件`);
  }

  // ② トレカ新着（いまは止めている。config.json の tcg.enabled）
  const tcgConfig = config.tcg || {};
  const tcgEntries = [];
  if (tcgConfig.enabled && (tcgConfig.keywords ?? []).length > 0) {
    const seen = new Set(tcgHistory);
    for (const keyword of tcgConfig.keywords) {
      if (tcgEntries.length >= (tcgConfig.poolSize ?? 2)) break;
      try {
        const items = await searchItems({ ...auth, keyword, sort: "-updateTimestamp", hits: 10 });
        const fresh = items.find(
          (item) =>
            checkItem(item).safe && !seen.has(item.itemCode) && !pickedCodes.has(item.itemCode) && !skippedCodes.has(item.itemCode)
        );
        if (!fresh) continue;
        const label = tcgConfig.genreLabel || "トレカ新着";
        const comment = await makeComment(fresh, label);
        if (!comment) continue;
        tcgEntries.push(buildPoolEntry(fresh, formatTweet(fresh, label, comment), "tcg", comment));
        pickedCodes.add(fresh.itemCode);
      } catch (err) {
        console.error(`TCG検索エラー(キーワード「${keyword}」):`, err.message);
      }
      await sleep(1200);
    }
  }

  // 並びもランダムに（ボードでジャンルが固まらないように）
  const allNew = shuffle([...newEntries, ...tcgEntries]);
  console.log(`\n----- ${allNew.length}件の投稿案 -----`);

  if (dryRun) {
    console.log("(DRY_RUN=true のためpool.json・記録の更新はスキップしました)");
  } else {
    await writeFile(snapshotPath, JSON.stringify(nextSnapshot, null, 2) + "\n", "utf-8");

    // 前からある投稿案のうち、危ない商品・紹介文の無いもの・使えない言葉の入った紹介文・「投稿しない」にした物は外す
    const keepExisting = (entry) =>
      entry.comment && isSafeName(entry.name) && checkComment(entry.comment).ok && !skippedCodes.has(entry.itemCode);
    const removed = existingPool.filter((entry) => !keepExisting(entry));
    if (removed.length > 0) console.log(`前の投稿案から ${removed.length}件を外しました（危ない商品・紹介文なし・投稿しない など）`);
    const updatedPool = mergePool(existingPool, allNew, config.maxPoolDisplay, keepExisting);
    await mkdir(path.dirname(poolPath), { recursive: true });
    await writeFile(poolPath, JSON.stringify(updatedPool, null, 2) + "\n", "utf-8");
    console.log(`pool.json を更新しました(${updatedPool.length}件)`);

    const newCodes = newEntries.map((entry) => entry.itemCode);
    const updatedHistory = [...newCodes, ...history]
      .filter((code, idx, arr) => arr.indexOf(code) === idx)
      .slice(0, config.historySize);
    await writeFile(historyPath, JSON.stringify(updatedHistory, null, 2) + "\n", "utf-8");

    // TCG(トレカ)分はジャンルが全く異なるので、通常ランキングの履歴とは別ファイルで重複管理する
    const updatedTcgHistory = [...tcgEntries.map((entry) => entry.itemCode), ...tcgHistory]
      .filter((code, idx, arr) => arr.indexOf(code) === idx)
      .slice(0, tcgConfig.historySize ?? 60);
    await writeFile(tcgHistoryPath, JSON.stringify(updatedTcgHistory, null, 2) + "\n", "utf-8");
  }

  // 件数が足りない日は、作れた分を保存して知らせだけ出す。
  // 1件も作れなかったときだけ「失敗」にする（GitHub からメールが届いて気づける）。
  // ※ 失敗にすると、その後の保存の手順が動かないため（.github/workflows/daily-post.yml）
  const fatal = getFatalCommentError();
  if (fatal) console.error(`紹介文が作れません: ${fatal}`);
  if (shortages.length > 0) console.warn(`件数が足りないジャンルがあります: ${shortages.join(" / ")}`);
  if (allNew.length === 0) {
    console.error("投稿案を1件も作れませんでした");
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("エラーが発生しました:", err);
  process.exitCode = 1;
});
