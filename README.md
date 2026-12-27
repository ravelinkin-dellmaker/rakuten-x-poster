# rakuten-x-poster

楽天アフィリエイトの人気ランキング商品を、毎日自動で「投稿案プール」として用意する専用Webアプリ。
**投稿自体は手動**(Webアプリの「𝕏 で投稿する」でX投稿画面を開いて自分でポストするか、「🛋️ ROOM用にコピー」で楽天ROOMアプリに貼り付ける)。X API は使わない(費用0円・ポストボタンは本人が押す)。

## 使い方(完成後のイメージ)

`https://<あなたのアカウント>.github.io/rakuten-x-poster/` をスマホのホーム画面に追加しておく。

1. 毎日自動でおすすめ商品カードが補充される（**コスメ・生活・電化製品の3ジャンルから最低3件ずつ、ランキングの中からランダムに選ぶ**。セール中・急上昇中もタグ付けされる）
2. 上部のタブで「すべて / 💄コスメ / 🏠生活 / 🔌電化製品 / 🔥セール / 📈急上昇」を切り替えて見たいものだけ表示できる
3. 投稿先を選ぶ:
   - **X(おまかせ投稿)**: 画面上の「🎲 おまかせ投稿」が、まだ投稿していない商品からランダムに1件選んでいる(「すべて」のときはジャンルを先にランダムに選び、同じジャンルが続かないようにする。タブを選ぶとそのタブの中から)。「𝕏 で投稿する」を押す → 投稿文が入ったXの投稿画面が開く → 「ポスト」を押すだけ。投稿済みの印は自動で付き、次の商品に替わる(間違えたら下に出る「↩️ 戻す」)。気に入らなければ「🎲 ほかの商品」
   - **X(カードから)**: カードの「𝕏 で投稿」でも同じように開いて、投稿済みが自動で付く
   - **載せたくない商品**: おまかせ投稿・カードの「🚫 投稿しない」で一覧から消える(間違えたら「↩️ 戻す」。「投稿済み・投稿しないも表示」にすると見られる)。印は投稿済みと同じ共有の記録に `skip:商品コード` として入り、毎晩の補充でもその商品は選ばない(config.json の `doneApi`)
   - **楽天ROOM**: カードの「🛋️ ROOM用にコピー」を押す(コメント+商品URLがコピーされ、ROOMのサイトが開く)→ ROOMアプリの投稿画面を開いて貼り付け → 内容確認して投稿
     - ROOMには自動入力できる公式の仕組みが無いため、Xのような完全ワンタップにはできない(コピー&貼り付けが必要)
     - ROOMはアフィリエイトリンクを使わず、投稿から購入されると自動で投稿者(自分)に報酬が入る仕組みなので、コピーされるURLは素の商品ページURL
4. ROOMに投稿し終わったら「✅ 投稿済みにする」を押す(Xは自動。どちらも Cloudflare Workers経由でサーバーに記録されるので、スマホで押した内容がPCにもすぐ反映される)

---

## なぜ完全自動投稿にしないのか

楽天アフィリエイトの[公式ガイドライン](https://affiliate.rakuten.co.jp/guideline/rule/)には、
「スクリプトや外部プログラムを使い、機械的に投稿やコメントを行う行為」を禁止する規定があり、
実際に警告を受けた事例も報告されている([参考記事](https://note.com/etc_999/n/n64862c4ad6de))。
違反するとアカウント停止・報酬没収のリスクがある。

そのため、このツールは**投稿文の作成まで**を自動化し、実際にXへ投稿するボタンを押すのは人間(あなた)にしている。
これにより:
- 楽天の禁止事項(機械的な自動投稿)に抵触しない
- X Developer Portalでのアプリ申請・APIキー取得が不要になる(投稿用APIを使わないため)

---

## 1. 必要なもの

### 楽天API
1. [楽天ウェブサービス](https://webservice.rakuten.co.jp/) にアプリ登録し、**アプリケーションID**と**アクセスキー(`pk_`から始まる文字列)**を取得する(アプリケーションタイプは「WEB」、許可されたWebサイトは投稿先のXアカウントのドメイン`x.com`など)。
   - 2026年のAPI移行により、この2つがセットで必須になった。
   - APIリクエストには、登録した許可サイトと同じ`Referer`・`Origin`ヘッダーの両方が必要(`src/rakuten.js`で対応済み)。
2. [楽天アフィリエイト](https://affiliate.rakuten.co.jp/) に登録し、**アフィリエイトID**を取得する。
   - これが無くても動くが、無いと成果報酬が発生しないリンクになるので必ず取得すること。

### X (Twitter) アカウント
- 通常のXアカウントがあればよい。API申請は不要。

### Google Gemini API(任意・AIコメント機能を使う場合)
1. [Google AI Studio](https://aistudio.google.com/apikey) でAPIキーを発行する(Googleアカウントがあれば無料で取得可能)。
2. 無料枠のあるモデル(`gemini-3.7-flash`)を使っているため、この程度の利用量(1日数件)なら実質無料で運用できる見込み。
3. 設定しなくても動く(その場合はAIコメント無しの従来テンプレートで投稿文が作られる)。

---

## 2. ローカルで試す(任意)

```bash
npm install
cp .env.example .env
# .env に RAKUTEN_APP_ID / RAKUTEN_ACCESS_KEY / RAKUTEN_AFFILIATE_ID (/ GEMINI_API_KEY) を書き込む(DRY_RUN=true のままなら投稿案はコンソール表示のみ)
npm start
```

`DRY_RUN=false` で実行すると `docs/pool.json` が生成される。`npx http-server docs` などでローカル確認できる。

---

## 3. GitHubにpush・Pages公開・Actions自動化

1. GitHubリポジトリを作りpush、Secretsに `RAKUTEN_APP_ID` / `RAKUTEN_ACCESS_KEY` / `RAKUTEN_AFFILIATE_ID` (/ 任意で `GEMINI_API_KEY`) を登録する。
2. **Settings > Pages** で、Source を「Deploy from a branch」、Branch を `main` / `docs` に設定して保存する。
   - 数分で `https://<あなたのアカウント>.github.io/rakuten-x-poster/` が公開される。
3. **Actions** タブ → `Rakuten Affiliate Pool Refill` → **Run workflow** で手動実行して動作確認する。
   - `dry_run` を `true` にすれば `pool.json` を更新せずログだけ確認できる。
4. 成功すると `docs/pool.json` が更新・commitされ、Webアプリに反映される。
5. 問題なければ毎日 `.github/workflows/daily-post.yml` の cron (`0 12 * * *` = 毎日21時JST) で自動的にプールが補充される。

---

## 4. カスタマイズ

`config.json` を編集する（2026-12-26 からジャンル別）:

```json
{
  "period": "realtime",
  "historySize": 150,
  "referer": "https://x.com/",
  "maxPoolDisplay": 45,
  "minPerGenre": 3,
  "maxTriesPerGenre": 10,
  "trendingEnabled": true,
  "trendingPerGenre": 1,
  "trendingRankJump": 5,
  "genres": [
    { "key": "cosme", "label": "コスメ", "icon": "💄", "hashtag": "コスメ", "genreIds": ["100939"] },
    { "key": "life", "label": "生活", "icon": "🏠", "hashtag": "日用品", "genreIds": ["215783"] },
    { "key": "kaden", "label": "電化製品", "icon": "🔌", "hashtag": "家電", "genreIds": ["562637"] }
  ],
  "tcg": { "enabled": false, "...": "..." }
}
```

- `genres`: 投稿案を作るジャンル。`genreIds` は楽天のジャンル番号（2026-12 に確認：100939＝美容・コスメ・香水、215783＝日用品雑貨・文房具・手芸、562637＝家電）。1つのジャンルに番号を複数並べると、まとめて候補にする。`key` を変えたら `docs/index.html` のタブと `GENRE_ICONS` も合わせる。`hashtag` は投稿文の最後のハッシュタグ。
- `minPerGenre`: 1回の実行で、ジャンルごとに最低何件を追加するか（3ジャンル×3＝1日9件）。
- `maxTriesPerGenre`: 紹介文が作れなかったときに、ジャンルごとに何商品まで試すか。
- 選び方：ランキング（約30件）から危ない商品を外し、急上昇を1件 → まだ出していない商品をランダム → 足りなければ前に出した商品をランダム、の順。
- `period`: `realtime` / `daily` / `weekly` / `monthly` から選択。
- `historySize`: 直近何件を「提案済み」として重複を避けるか。
- `referer` / `Origin`: 楽天アプリ登録時の「許可されたWebサイト」と一致させること。
- `maxPoolDisplay`: Webアプリに表示するプールの最大件数(古いものから溢れて消える)。
- `trendingEnabled`: 順位急上昇検知を有効にするか。
- `trendingPerGenre`: ジャンルごとに何件まで急上昇の商品を入れるか。
- `trendingRankJump`: 前回からこの順位数以上上がっていたら「急上昇」とみなす（新規ランクインも急上昇。前回の記録が無いジャンルは急上昇なし）。

### 危ない商品の除外と紹介文（2026-12-26）

- **危ない商品は入れない**（`src/safety.js`）：商品名・キャッチコピーに、タバコ・医薬品・医薬部外品・医療機器・コンタクト・サプリ・ダイエット・育毛・美白・シミ・脱毛・アダルト・武器・ギャンブル・お酒・殺虫剤などの言葉がある商品、商品説明に「医薬部外品」「第◯類医薬品」「機能性表示食品」などがある商品は外す。前からある投稿案も、次の更新で同じ基準で外れる。
- **紹介文は必ず付ける**：作れなかった商品は投稿案に入れず、次の候補へ進む。紹介文に効き目（効く・改善・シミ・痩せる など）・言い切り（最安・No.1・絶対）・値段やセールの言葉が入っていたら、Gemini に書き直させる（最大3回）。
- Gemini は1回60秒まで待ち、時間切れ・混雑なら3回までやり直す。4商品つづけて返事が来なければ、その日は打ち切る。全体で30分を過ぎても打ち切る。
- 件数が足りない日は作れた分だけ保存する。1件も作れなかった日は GitHub Actions が「失敗」になる（GitHub からメールが届く）。
- `tcg`: ポケモンカード等のトレカ新着情報を発信する設定。
  - `enabled`: 有効にするか。
  - `keywords`: 商品検索APIに投げるキーワードの配列。上から順に試し、まだ提案していない商品が見つかり次第採用する。
  - `poolSize`: 1回の実行で何件新規追加するか。
  - `genreLabel`: 投稿文とハッシュタグに使うラベル。

補充頻度・時刻を変えたい場合は `.github/workflows/daily-post.yml` の `cron` を編集する(UTC指定なのでJSTから9時間引いた時刻)。

### セール検知・急上昇検知・TCG新着の仕組み

- **セール中バッジ**: 楽天ランキングAPIのレスポンスに含まれる `startTime`/`endTime`(期間限定セール)、`pointRate`(ポイントアップキャンペーン)を見て、現在その期間内かどうかを判定している(追加のAPI呼び出し・追加コストなし)。
- **急上昇バッジ**: 楽天には「話題の商品」を示す公式APIが無いため、代わりに**前回実行時の順位と比較して大きく順位が上がった商品**(新規ランクイン含む)を検知する自前ロジック(`src/trending.js`)。前回分の順位は `src/rankSnapshot.json` に保存され、次回実行時に比較に使われる。**初回実行時は比較対象が無いため急上昇は検知されない**(2回目以降から機能する)。
- **TCG新着バッジ**: 楽天の商品検索API(`IchibaItem/Search`)を`config.json`の`tcg.keywords`でキーワード検索し、更新時刻の新しい順(`-updateTimestamp`)で拾う(`src/rakuten.js`の`searchItems`)。**楽天には「発売日順」ソートが無いため、これは近似的な仕組みで100%予約開始のタイミングを検知できるわけではない**。通常ランキングとはジャンルが全く異なるため、重複管理は`src/tcgHistory.json`で別管理している。
- **AIコメント（紹介文）**: `GEMINI_API_KEY` は**必須**（2026-12-26 から。紹介文の無い投稿案は作らない）。商品名・キャッチコピー・商品説明からGoogle Gemini(`gemini-3.7-flash`。環境変数 `GEMINI_MODEL` で変えられる)が一言コメント(おすすめ理由)を生成し、投稿文に使う(`src/comment.js`)。レビュー本文自体は楽天APIで取得できないため、実際のレビュー内容そのものを読んで書いているわけではない点に注意。手元で `DRY_RUN=true` かつキー無しで動かしたときだけ、試し用の仮の紹介文になる。

---

## 5. 「投稿済み」状態の端末間共有(Cloudflare Workers)

「✅ 投稿済みにする」はローカルの記録だけでなく、`worker/` の小さなCloudflare Worker + KVにも保存され、スマホ・PCなど複数端末で共有される。

- API: `GET/POST https://<あなたのWorker名>.<サブドメイン>.workers.dev/done`
  - `GET` で投稿済みitemCodeの配列を取得
  - `POST` で `{ "itemCode": "...", "action": "done" | "undo" }` を送ると更新
- デプロイ方法:
  ```bash
  cd worker
  npx wrangler kv namespace create DONE_STORE   # 初回のみ。出力されたidをwrangler.tomlに設定
  npx wrangler deploy
  ```
- 認証は付けていない(1人での運用前提。第三者が叩けても「投稿済み表示のON/OFFが変わる」程度で実害は小さいため)。もし公開範囲が気になる場合は、Worker側で簡単な共有シークレットをチェックする処理を追加するとよい。
- `docs/index.html` 側の `DONE_API` 定数がWorkerのURLと一致している必要がある(Worker名やアカウントを変えた場合は要更新)。
- サーバーに繋がらない場合(オフライン等)は自動的にその端末内のlocalStorageの記録にフォールバックする(壊れない設計)。

---

## 6. 法律・規約まわりの注意

- 2023年10月施行のステマ規制(景品表示法)により、アフィリエイト投稿だと分かるよう **#PR** を必ず入れている(X用は`src/formatTweet.js`、ROOM用コピー文言は`docs/index.html`の`buildRoomText`)。消さないこと。
- **投稿ボタンは必ず自分の手で押すこと。** 完全自動投稿は楽天アフィリエイト規約違反のリスクがある(上記参照)。
- 楽天アフィリエイトの規約で禁止されている行為(自己購入、他人の投稿へのリプライでのリンク掲載など)がないか、運用しながら適宜 [ガイドライン](https://affiliate.rakuten.co.jp/guideline/rule/) を確認すること。

---

## ファイル構成

```
rakuten-x-poster/
├── config.json              # ジャンル・件数・プールサイズなどの設定
├── src/
│   ├── index.js             # エントリーポイント
│   ├── rakuten.js           # 楽天ランキングAPI・商品検索API呼び出し(Referer/Origin対応)
│   ├── formatTweet.js       # 投稿文の組み立て
│   ├── pool.js              # pool.jsonのマージ・整形、セール判定
│   ├── trending.js          # 順位急上昇の検知ロジック
│   ├── comment.js           # Gemini APIによる紹介文の生成(必須・書き直し・やり直し)
│   ├── safety.js            # 危ない商品の除外と、紹介文の言葉のチェック
│   ├── history.json         # 提案済み商品コードの履歴(自動更新、ランキング・急上昇用)
│   ├── tcgHistory.json      # 提案済み商品コードの履歴(自動更新、TCG新着用)
│   └── rankSnapshot.json    # 前回実行時の順位スナップショット(ジャンル番号ごと・自動更新)
├── docs/
│   ├── index.html           # 専用Webアプリ本体(GitHub Pagesで公開、タブ切り替え・バッジ表示)
│   └── pool.json            # 投稿案プールのデータ(自動更新)
├── worker/
│   ├── wrangler.toml        # Cloudflare Workerの設定(KV namespaceバインディング)
│   └── src/index.js         # 「投稿済み」状態を端末間で共有する小さなAPI(GET/POST /done)
└── .github/workflows/
    └── daily-post.yml       # 毎日プールを補充するGitHub Actions定義
```
