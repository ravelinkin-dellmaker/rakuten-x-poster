// Google Gemini APIを使って、商品情報から短い紹介文（おすすめ理由）を作るモジュール。
// 紹介文は必ず付ける方針（2026-12-26）。作れなかった商品は投稿案に入れない（呼び出し側で次の候補へ進む）。
//
// 2026-12 の不具合: Gemini の返事が5分来ずに時間切れになり、3件に1件は紹介文が付いていなかった。
// → 1回の待ち時間を決める・考える量を減らす・やり直す・使えない言葉が入っていたら書き直させる。

import { checkComment } from "./safety.js";

// 最初に使うモデル。混んでいて返事が来ないときは、同じキーで使える別の Gemini（flash 系）に自動で切り替える
// （2026-12-26 の試しで gemini-3.7-flash が 503・時間切ればかりで、1件も作れなかったため）
const PREFERRED_MODEL = process.env.GEMINI_MODEL || "gemini-3.7-flash";
const API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const MAX_MODELS = 4; // 試すモデルの数（最初のモデル＋予備3つ）
const PASSES = 2; // モデルを一通り試してもだめなとき、少し待ってもう1周する

const REQUEST_TIMEOUT_MS = 45_000; // 1回の問い合わせを待つ長さ（前は無制限＝5分で時間切れ）
const MAX_REWRITES = 3; // 使えない言葉が入っていたときの書き直し回数
const MIN_INTERVAL_MS = 6_500; // 無料枠の回数制限（1分あたり）に当たらないよう、問い合わせの間をあける

let models = null; // 試す順番（最初の問い合わせのときに、使えるモデルを Gemini に聞いて決める）
const thinkingRejected = new Set(); // 「考える量」の指定を受け付けないモデル
let lastCallAt = 0;
let fatalError = null; // キーの間違いなど、やり直しても直らないエラー
let failuresInRow = 0; // どのモデルでも返事が来なかった商品が続いた数
const MAX_FAILURES_IN_ROW = 2; // これだけ続いたら Gemini 全体が止まっているとみて、その日は打ち切る

// 毎回似た切り口にならないよう、商品ごとに切り口をランダムに選ぶ
const ANGLES = [
  "使いどころ・使う場面が目に浮かぶように",
  "毎日の暮らしで助かるところが伝わるように",
  "レビュー評価の高さ・選ばれている理由が伝わるように",
  "冬・年末年始など今の季節に合うところが伝わるように",
  "贈り物にも良さそうなところが伝わるように",
  "手軽さ・手間が省けるところが伝わるように",
  "見た目・使い心地の良さが伝わるように",
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 日本時間の今日（例: 2026年12月26日）
function todayJst() {
  const d = new Date(Date.now() + 9 * 60 * 60 * 1000);
  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
}

function pickRandom(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function buildPrompt(item, genreLabel, bannedWords) {
  const lines = [
    "楽天市場の商品をXで紹介します。下の商品情報から、投稿に使う「おすすめ理由」を日本語で1つ書いてください。",
    "",
    "書き方:",
    `- ${pickRandom(ANGLES)}書く`,
    "- 30〜60文字。本文だけを出す（前置き・かぎかっこ・絵文字・ハッシュタグ・URLは付けない）",
    "- 商品名をそのまま繰り返さない。「〜な一品」のような決まり文句は使わない",
    "- 薬機法・景品表示法を守る。効果・効能（効く・治る・改善・予防・美白・シワ・痩せる など）や医薬品のような言い方、「最安」「No.1」「絶対」「必ず」のような言い切り・大げさな言い方はしない",
    "- 値段・割引・クーポン・ポイント・セール・期限には触れない（投稿するときには変わっているため）",
    "- 書いてよいのは、商品情報にある特徴・使う場面・レビュー評価の高さだけ",
    `- 今日は${todayJst()}。季節や行事に触れるなら、今の時期に合うものだけにする`,
  ];
  if (bannedWords.length > 0) {
    lines.push(`- 前の案には使えない言葉（${bannedWords.join("・")}）が入っていました。これらを使わずに書き直す`);
  }
  lines.push(
    "",
    `ジャンル: ${genreLabel || "楽天"}`,
    `商品名: ${item.itemName}`,
    `キャッチコピー: ${item.catchcopy || "なし"}`,
    `商品説明の抜粋: ${(item.itemCaption || "").slice(0, 300)}`
  );
  if (item.reviewAverage) lines.push(`レビュー評価: ${item.reviewAverage}（${item.reviewCount}件）`);
  return lines.join("\n");
}

// AIの返事から余計なもの（かぎかっこ・改行・「おすすめ理由：」など）を取る
function cleanText(text) {
  return String(text || "")
    .replace(/\r?\n+/g, "")
    .replace(/^(おすすめ理由|紹介文)\s*[:：]\s*/, "")
    .replace(/^[「『"“']+|[」』"”']+$/g, "")
    .trim();
}

// 版の数字（gemini-3.7-flash → 3.7）。数字の無い別名（gemini-flash-latest など）は 0
function versionOf(name) {
  const m = name.match(/^gemini-(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : 0;
}

// 使えるモデルを Gemini に聞いて、試す順番を決める（最初に使うモデル → 新しい版の flash 系）
async function loadModels(apiKey) {
  if (models) return models;
  models = [PREFERRED_MODEL];
  try {
    const res = await fetch(`${API_BASE}/models?pageSize=1000`, {
      headers: { "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) {
      const data = await res.json();
      const names = (data.models ?? [])
        .filter((m) => (m.supportedGenerationMethods ?? []).includes("generateContent"))
        .map((m) => String(m.name).replace(/^models\//, ""))
        .filter((n) => n !== PREFERRED_MODEL)
        .filter((n) => /^gemini-\d+(\.\d+)?-flash(-lite)?(-preview(-[\w-]+)?)?$/.test(n) || /^gemini-flash(-lite)?-latest$/.test(n));
      const isPreview = (n) => (n.includes("preview") ? 1 : 0);
      names.sort((a, b) => versionOf(b) - versionOf(a) || isPreview(a) - isPreview(b) || a.length - b.length);
      models.push(...names);
      models = models.slice(0, MAX_MODELS);
    } else {
      console.warn(`  使えるモデルの一覧を取れなかった(${res.status})。${PREFERRED_MODEL} だけで続けます`);
    }
  } catch (err) {
    console.warn(`  使えるモデルの一覧を取れなかった(${err?.message})。${PREFERRED_MODEL} だけで続けます`);
  }
  console.log(`  紹介文に使うモデルの順番: ${models.join(" → ")}`);
  return models;
}

// 返事が来たモデルを先頭にする（次の商品からはそのモデルを最初に使う）
function promote(model) {
  if (models[0] !== model) {
    models = [model, ...models.filter((m) => m !== model)];
    console.log(`  これからは ${model} を最初に使います`);
  }
}

// Gemini に1回分の文章を頼む（時間切れ・混雑なら別のモデルで試す）。
// 返り値: 文章 / null（どのモデルでも作れなかった）
async function callGemini(apiKey, prompt, itemCode) {
  const list = [...(await loadModels(apiKey))];
  for (let pass = 1; pass <= PASSES; pass++) {
    for (let i = 0; i < list.length; i++) {
      const model = list[i];
      const wait = lastCallAt + MIN_INTERVAL_MS - Date.now();
      if (wait > 0) await sleep(wait);
      lastCallAt = Date.now();

      const generationConfig = { temperature: 0.9 };
      if (!thinkingRejected.has(model)) {
        // 考える量を減らして速く返してもらう（2.x は thinkingBudget、3.x 以降は thinkingLevel）
        generationConfig.thinkingConfig = /^gemini-2\./.test(model) ? { thinkingBudget: 0 } : { thinkingLevel: "low" };
      }

      try {
        const res = await fetch(`${API_BASE}/models/${model}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });

        if (res.ok) {
          const data = await res.json();
          const parts = data.candidates?.[0]?.content?.parts ?? [];
          const text = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("").trim();
          if (text) {
            promote(model);
            return text;
          }
          console.warn(`  紹介文が空だった(${model}・${itemCode}): ${data.candidates?.[0]?.finishReason ?? "理由不明"}`);
          continue;
        }

        const body = await res.text().catch(() => "");
        if (res.status === 400 && !thinkingRejected.has(model) && /thinking/i.test(body)) {
          // このモデルは「考える量」の指定を受け付けない → 外して同じモデルでやり直す
          thinkingRejected.add(model);
          i--;
          continue;
        }
        if (res.status === 429 || res.status === 404 || res.status >= 500) {
          // 混雑・回数の上限・モデルが無い → 別のモデルへ
          console.warn(`  ${model} が使えない(${res.status}・${itemCode})。別のモデルで試します`);
          continue;
        }
        // キーの間違い・権限など、やり直しても直らないもの
        fatalError = `Gemini エラー ${res.status}(${model}): ${body.slice(0, 300)}`;
        console.error(`  ${fatalError}`);
        return null;
      } catch (err) {
        const reason = err?.name === "TimeoutError" ? `${REQUEST_TIMEOUT_MS / 1000}秒で返事が来ない` : err?.message;
        console.warn(`  ${model} で失敗(${itemCode}): ${reason}`);
      }
    }
    if (pass < PASSES) await sleep(15_000);
  }
  return null;
}

/**
 * 商品の紹介文を作る。使えない言葉が入っていたら書き直させる。
 * @returns {Promise<string|null>} 作れなかったら null（その商品は投稿案に入れない）
 */
export async function generateComment({ apiKey, item, genreLabel }) {
  if (!apiKey || fatalError) return null;

  let banned = [];
  for (let round = 1; round <= MAX_REWRITES; round++) {
    const raw = await callGemini(apiKey, buildPrompt(item, genreLabel, banned), item.itemCode);
    if (!raw) {
      failuresInRow++;
      if (failuresInRow >= MAX_FAILURES_IN_ROW && !fatalError) {
        fatalError = `Gemini から ${MAX_FAILURES_IN_ROW}商品つづけて返事が来ない`;
      }
      return null;
    }
    failuresInRow = 0;
    const text = cleanText(raw);
    const check = checkComment(text);
    if (check.ok) return text;
    console.warn(`  紹介文を書き直し(${item.itemCode}・${round}回目): ${check.reason}「${text}」`);
    banned = [...new Set([...banned, ...check.hits])];
  }
  return null;
}

/** キーの間違いなど、続けても直らないエラーがあればその内容 */
export function getFatalCommentError() {
  return fatalError;
}
