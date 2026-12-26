// 「危ない商品」を投稿案に入れないためのチェックと、AIが書いた紹介文のチェック。
// 楽天アフィリエイトのガイドライン（薬機法・健康増進法・景品表示法・アダルト等の禁止）と、
// SNSで紹介すると問題になりやすい商品（タバコ・医薬品・お酒・武器など）を除く。
// 迷うものは「出さない」側に倒す（1日に必要な件数は、ランキングの残りの商品で埋まる）。

// 商品名・キャッチコピーにこの言葉があれば、その商品は使わない
const ITEM_NG_WORDS = [
  // タバコ
  "電子タバコ", "タバコ", "たばこ", "煙草", "VAPE", "ベイプ", "ニコチン", "タール", "加熱式タバコ", "加熱式たばこ", "IQOS", "アイコス", "プルーム", "シーシャ", "禁煙", "喫煙",
  // 医薬品・医療機器（効き目を言うと薬機法に触れやすい）
  "医薬品", "医薬部外品", "薬用", "医療機器", "コンタクト", "カラコン", "アキュビュー", "治療", "低周波", "漢方", "処方",
  // 健康食品・サプリ（効き目・飲み方を言うと健康増進法に触れやすい）
  "サプリ", "葉酸", "機能性表示食品", "特定保健用食品", "トクホ", "ダイエット", "痩せ", "やせ", "脂肪燃焼", "便秘", "デトックス",
  // 効き目をうたう化粧品・美容
  "育毛", "発毛", "増毛", "抜け毛", "美白", "ホワイトニング", "シミ", "しみ取り", "ニキビ", "しわ改善", "シワ改善", "脱毛", "除毛",
  // アダルト・性
  "アダルト", "成人向け", "18禁", "R18", "R-18", "大人のおもちゃ", "媚薬", "精力", "ラブグッズ", "コンドーム", "避妊",
  "妊娠検査", "排卵検査",
  // 武器・護身
  "スタンガン", "催涙", "護身用", "エアガン", "電動ガン", "モデルガン",
  // ギャンブル・転売
  "パチンコ", "パチスロ", "スロット", "宝くじ", "馬券", "転売", "せどり",
  // お酒
  "お酒", "ビール", "ワイン", "日本酒", "焼酎", "ウイスキー", "リキュール", "チューハイ", "ハイボール",
  // 農薬・殺虫剤（医薬部外品・農薬の登録がからむ）
  "殺虫", "殺鼠", "防除", "除草剤", "農薬",
];

// 商品説明（長い文）にこの言葉があれば使わない。
// 「本品は医薬品ではありません」のような断り書きに引っかからないよう、言葉を絞っている。
const CAPTION_NG_WORDS = [
  "医薬部外品", "第1類医薬品", "第2類医薬品", "第3類医薬品", "指定第2類", "管理医療機器", "医療機器認証",
  "機能性表示食品", "ニコチン", "電子タバコ", "成人向け", "アダルト",
];

// AIが書いた紹介文に入っていたら書き直させる言葉（効き目・言い切り・すぐ変わる値段やセール）
const COMMENT_NG_WORDS = [
  // 効き目・医薬品のような表現
  "効く", "効き目", "効果", "効能", "治る", "治す", "治療", "改善", "予防", "防止", "解消", "消える", "消す",
  "若返", "アンチエイジング", "老化", "美白", "白くな", "シミ", "シワ", "しわ", "たるみ", "ニキビ", "毛穴が",
  "痩せ", "やせる", "脂肪", "代謝", "免疫", "血行", "血流", "疲労回復", "デトックス", "殺菌", "細胞", "再生",
  "浸透", "医師", "臨床",
  // 言い切り・誇張
  "最安", "日本一", "世界一", "No.1", "NO.1", "ナンバーワン", "絶対", "必ず", "確実", "100%", "100％", "永久",
  // すぐ変わる値段・セール・期限（投稿する時には終わっていることがある）
  "今だけ", "本日限り", "期間限定", "セール", "クーポン", "OFF", "割引", "半額", "ポイント還元", "ポイントアップ",
  // タバコ・お酒
  "タバコ", "ニコチン", "お酒",
];

function findWords(text, words) {
  // 化粧品の成分「ニコチン酸アミド」「ニコチンアミド」をタバコと間違えないよう、先に取り除いてから調べる
  const s = String(text || "").replace(/ニコチン(酸アミド|酸|アミド)/g, "");
  return words.filter((w) => s.includes(w));
}

/**
 * 楽天の商品（APIの生データ）を見て、投稿してよいかを返す。
 * @returns {{ safe: boolean, reason: string | null }}
 */
export function checkItem(item) {
  const head = `${item.itemName || ""} ${item.catchcopy || ""}`;
  const headHits = findWords(head, ITEM_NG_WORDS);
  if (headHits.length > 0) return { safe: false, reason: headHits.join("・") };
  const captionHits = findWords(item.itemCaption, CAPTION_NG_WORDS);
  if (captionHits.length > 0) return { safe: false, reason: `説明文: ${captionHits.join("・")}` };
  return { safe: true, reason: null };
}

/** 商品名だけで判定する（pool.json に残っている前の投稿案の見直し用） */
export function isSafeName(name) {
  return findWords(name, ITEM_NG_WORDS).length === 0;
}

/**
 * AIが書いた紹介文を確かめる。
 * @returns {{ ok: boolean, hits: string[], reason: string | null }}
 */
export function checkComment(text) {
  const s = String(text || "");
  const length = [...s].length;
  if (length < 15) return { ok: false, hits: [], reason: `短すぎる（${length}文字）` };
  if (length > 90) return { ok: false, hits: [], reason: `長すぎる（${length}文字）` };
  if (/https?:\/\//.test(s) || s.includes("#")) return { ok: false, hits: [], reason: "URL・ハッシュタグが入っている" };
  if (/\d+\s*円/.test(s)) return { ok: false, hits: ["◯円"], reason: "値段が入っている" };
  if (/ポイント\s*\d+\s*倍|\d+\s*[%％]\s*オフ/.test(s)) return { ok: false, hits: ["ポイント◯倍・◯％オフ"], reason: "セールの条件が入っている" };
  const hits = findWords(s, COMMENT_NG_WORDS);
  if (hits.length > 0) return { ok: false, hits, reason: `使えない言葉: ${hits.join("・")}` };
  return { ok: true, hits: [], reason: null };
}
