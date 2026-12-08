# holiday-fair-pos

学校のチャリティ販売会（12/11）で使う、カレンダーの **当日販売** と **予約受け取り** の Web アプリです。
ブラウザで開くだけで使え、データは Supabase（クラウドのデータベース）に保存され、全端末に1〜2秒で反映されます。

> **結論：下の「設定手順」の 1〜8 を上から順にやれば使えるようになります（所要時間 30〜40分）。**
> パソコンに何かをインストールする必要はありません。

---

## いま入っている機能（フェーズ1 ＋ フェーズ2の「結果の書き出し」）

| 画面 | できること |
|---|---|
| ログイン | チームパスコードで端末のロックを解除（ブラウザが覚えるので1回だけ） |
| 端末の準備 | 端末名（PC-1 など）、現金の受付 ON／OFF、担当者名を選ぶ |
| 共通ヘッダー | 端末名・現金 ON／OFF・担当者名（タップで交代）・Online／Offline・当日販売の残り部数・黄色の TEST MODE 帯 |
| Buy Now | 部数 → CASH／QRIS → 支払い（お釣りを大きく表示）→ 購入者情報（「Add details later」で後回し可）→ 確認 → Complete。受付番号と「Hand 2 calendars」を出して3秒後に最初へ戻る。右側にその端末の直近5件 |
| Pick-up | Order ID（`CAL-003`／`cal003`／`3`）・名前の一部・メールで検索。部分受け取り、代理受け取り、全部受け取り済みは赤い「ALREADY PICKED UP」、未払いは黄色の警告から「Collect payment」で支払い → 受け取り。完了3秒後に Buy Now へ戻る |
| Dashboard | 残り部数、当日販売数、予約の受け取り状況、現金・QRIS・寄付・合計 |
| Admin（Aika のみ） | 設定（搬入部数・価格・原価・TEST／LIVE）、予約 CSV の取り込み（何度でも可）、印刷用の予約者リスト、**結果の書き出し（Excel／CSV）**、テストデータの消去 |

データベース側には、仕様書の6つのテーブル（staff / settings / preorders / sales / pickups / cash_counts）と、
3つのデータベース関数（データベースの中で動く小さなプログラム）`record_sale`・`record_pickup`・`void_transaction` がすべて入っています。

**フェーズ2の残り**（データベースの準備は済み）：Cash タブ（現金カウント）、寄付の入力、取り消しボタン（10分ルール）、後で入力リスト、担当者別・端末別の件数、黒字までの進み具合。

---

## しくみ（ざっくり）

```
各PCのブラウザ ──(インターネット)──> Supabase（シンガポール）
  index.html                          ├ データベース（6つの表）
  config.js  ← URL と公開キーだけ      ├ データベース関数（販売・受け取り・取り消し）
  js/ css/                            ├ ログイン（チーム用・管理者用の2アカウント）
                                      └ Realtime（変更を全端末へ通知）
```

- **販売・受け取り・取り消しは、必ずデータベース関数で処理します。** 2台で同時に押しても1件ずつ順番に処理されるので、
  同じ予約を二重に渡したり、残り部数より多く売ったりすることはできません（試験で確認済み）。
- 通信が切れて「Not saved」と出たときは、もう一度 Complete を押してください。同じ取引が二重に記録されることはありません。
- 画面のコードには「Publishable key（公開キー：誰に見られても問題ない前提の鍵）」だけを入れます。
  データは RLS（Row Level Security：行ごとのアクセス制限）で、チームパスコードでログインした端末しか読めません。

### ファイル一覧

| ファイル | 中身 |
|---|---|
| `index.html` | 画面の入口 |
| `config.js` | **あなたが書き換えるファイル**（Supabase の URL と Publishable key） |
| `css/style.css` | 見た目 |
| `js/app.js` | ログイン、端末の準備、ヘッダー、タブ |
| `js/buy.js` / `js/pickup.js` / `js/dashboard.js` / `js/admin.js` | 各タブ |
| `js/payment.js` | CASH／QRIS の支払い部品（Buy Now と Pick-up で共用） |
| `js/store.js` | Supabase との通信、Realtime、残り部数などの計算 |
| `js/util.js` | 金額の表示、CSV の読み込み、検索などの道具 |
| `js/report.js` | 結果の書き出し（5つのシートの中身を作る。Excel／CSV 共通） |
| `supabase/schema.sql` | テーブル・RLS・データベース関数をまとめた SQL（データベースへの命令文）。**1ファイルだけ** |

> `supabase/migrations` フォルダは作っていません。Supabase と GitHub が連携しているため、そこに置いたファイルは自動で実行されてしまうからです。
> `supabase/schema.sql` は自動では実行されません。手順4で手動で実行します。

---

## 設定手順

### 1. Supabase のプロジェクトを作る

1. https://supabase.com/dashboard を開いて **New project**。
2. Name：`holiday-fair-pos`（なんでも可）
3. Database Password：自動生成のままで OK（アプリでは使いません。念のためパスワード管理アプリに保存）
4. **Region：Southeast Asia (Singapore)** を選ぶ（バリから近く速い）
5. **Create new project**。準備に1〜2分かかります。

### 2. 知らない人が勝手にアカウントを作れないようにする

1. 左メニュー **Authentication** → **Sign In / Providers**（または **Settings**）
2. **Allow new users to sign up** を **OFF** にして **Save**

（アカウントは次の手順で私たちが作る2つだけにします）

### 3. ログイン用アカウントを2つ作る

左メニュー **Authentication** → **Users** → 右上 **Add user** → **Create new user**。次の2つを作ります。
どちらも **Auto Confirm User** にチェックを入れてください（メール確認を省略する設定）。

| 用途 | Email（このとおり入力） | Password |
|---|---|---|
| チーム全員で使う | `team@fair.local` | **チームパスコード**（下の注意を参照） |
| Aika の管理者用 | `manageraika@fair.local` | **Aika の管理者パスワード**（チームパスコードとは別のもの） |

- このメールは `config.js` の `TEAM_EMAIL`／`ADMIN_EMAIL` と、`supabase/schema.sql` の `app_accounts` に書いてあるものと **同じ** にしてください（3か所がそろっていないとログインできません）。
- 実在しない（メールが届かない）アドレスにしておくと、パスワード再設定メールを悪用される心配がありません。
- パスコードは **12文字以上** をおすすめします（例：`mango-pine-4827` のように単語と数字を組み合わせる）。公開 URL から総当たりされても破られにくくするためです。最低でも6文字必要です。
- パスコードとパスワードは GitHub やこの README には書かず、チームには口頭や LINE などで伝えてください。

### 4. データベースを作る（schema.sql を実行）

1. GitHub でこのリポジトリの `supabase/schema.sql` を開き、右上のコピーボタンで **全文をコピー**。
2. Supabase の左メニュー **SQL Editor** → **New query**（または **+**）
3. 貼り付けて右下の **Run**（Ctrl + Enter）
4. 下に **Success. No rows returned** と出れば完了です。

> 何度実行しても大丈夫です（すでにあるデータは消えません）。今後のフェーズで schema.sql が更新されたら、同じ手順でもう一度実行します。
> 「destructive operation（削除を含む操作）」の確認が出た場合は、古い版の関数を入れ替えるための削除なので **Run this query** で進めて問題ありません。

### 5. Realtime（全端末への自動反映）を確認する

schema.sql が自動で設定します。念のため確認する場合：
左メニュー **Database** → **Publications** → `supabase_realtime` の中に `settings`・`preorders`・`sales`・`pickups`・`cash_counts` の5つがあれば OK です。

### 6. config.js に URL と Publishable key を入れる

1. Supabase の左下 **Project Settings**（歯車）→ **API Keys**
   - **Publishable key**（`sb_publishable_` で始まる）をコピー
   - **Secret key**（`sb_secret_`）や `service_role` は **絶対に使わない・どこにも貼らない**
2. Project URL（`https://xxxx.supabase.co`）は、画面上部の **Connect** ボタン、または **Project Settings** → **Data API** にあります。
3. GitHub でこのリポジトリの `config.js` を開き、鉛筆アイコン（Edit）で次の2行を書き換えて **Commit changes**：

```js
SUPABASE_URL: 'https://xxxx.supabase.co',
SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_xxxxxxxx',
```

`TEAM_EMAIL` と `ADMIN_EMAIL` は手順3のメールと同じなので、そのままで OK です。

### 7. GitHub Pages で公開する

1. このコードが **main ブランチ**（リポジトリの本流）に入っていることを確認します（作業用ブランチにある場合は、Pull Request を作ってマージ＝本流に取り込む）。
2. リポジトリの **Settings** → **Pages**
3. **Source：Deploy from a branch**、**Branch：main**、フォルダ **/ (root)** → **Save**
4. 1〜2分後、`https://41nmp3.github.io/holiday-fair-pos/` で開けるようになります。

> リポジトリは Public（公開）で問題ありません。コードにはパスワードも個人情報も入っていません。
> config.js などを直したあと画面が古いままなら、**Ctrl + Shift + R**（Mac は Cmd + Shift + R）で強制再読み込みしてください。

### 8. 動作確認（12/9 のうちに）

PC を2台用意して、次を順に試します。最初は **TEST MODE（黄色の帯）** になっています。

- [ ] 公開 URL を開き、チームパスコードでログインできる（間違えると「Wrong passcode.」）
- [ ] 端末名（PC-1 / PC-2）・現金 ON／OFF・担当者を選べる
- [ ] ヘッダーが緑の **Online** になる
- [ ] PC-1 で Buy Now を1件完了すると、PC-2 の残り部数が1〜2秒で減る
- [ ] 現金 OFF の端末で CASH が押せず「Cash payments at PC-1」と出る
- [ ] 担当者を Aika にして Admin タブ → 管理者パスワードで開ける
- [ ] Admin で予約 CSV を取り込める（下の「予約 CSV の取り込み」）
- [ ] Pick-up で `3` や名前の一部で検索でき、受け取りを記録できる。同じ注文をもう一度開くと赤い ALREADY PICKED UP になる
- [ ] Admin の **Delete test data** で、`RESET` と入力するとテストの販売・受け取りが消える

---

## 当日までの流れ

| いつ | やること | どこで |
|---|---|---|
| 12/9 | 手順1〜8 | Supabase、GitHub |
| 12/10 リハーサル | TEST のまま全員で練習（予約 CSV は本物を取り込んで OK） | 各PC |
| 12/10 リハーサル後 | Admin → **Delete test data**（`RESET` と入力） | Aika の PC |
| 12/11 設営時 | PTA 担当者が数えた実数を **Delivered copies** に入れる → **Mode を LIVE** → Save | Admin |
| 12/11 設営時 | 最新の予約 CSV をもう一度取り込む → **Print the pre-order list** で紙のバックアップを印刷 | Admin |
| 12/11 終了後 | Admin → **Export report (Excel)** で結果を保存（下の「結果の書き出し」） | Aika の PC |
| 12/11 終了後 | 各 PC のヘッダー左の端末名 → **Forget this device**（パスコードの記憶を消す） | 各PC |

### TEST と LIVE について

- TEST 中の販売・受け取りには「テストの印」が付き、受付番号は `T-001` から始まります。LIVE では `W-001` から始まります。
- LIVE に切り替えると、テストの販売・受け取りは **数に入らなくなります**（消し忘れても本番の在庫や受け取りの邪魔をしません）。
- **予約データ（CSV で取り込んだもの）はテストの印を付けません。** テストデータの消去で消えるのは、販売・受け取り・現金カウントだけです。

---

## 使い方メモ

### 端末の準備（各PC、最初の1回だけ・約30秒）

1. 公開 URL を開き、チームパスコードを入力（ブラウザが覚えるので、その日はもう聞かれない）
2. 端末名と、現金の受付 ON／OFF を選ぶ（OFF の場合は現金のお客さんを案内する端末も選ぶ）
3. 担当者名を選ぶ

交代するときはヘッダーの担当者名をタップして選び直します。端末の設定を変えるときはヘッダー左の端末名をタップします。

### 管理者モード（Aika）

- 担当者を Aika にしてから Admin タブを開き、管理者パスワードを入力します。
- **5分間操作がない** とき、または **担当者を Aika 以外に切り替えた** ときは自動でロックされます。
- 管理者のログインはブラウザに保存されません（再読み込みでもロックされます）。

### 予約 CSV の取り込み

1. 予約スプレッドシートの **Orders** タブを開く → **ファイル** → **ダウンロード** → **カンマ区切り形式（.csv）**
2. Admin → **Choose CSV file** でそのファイルを選ぶ
3. 列の対応（Order ID、Name、Copies など）が自動で選ばれます。違っていたらプルダウンで直します。
4. 一覧と合計部数を確認します。
   - **赤い行**：Order ID の重複や部数の空欄など。その行は取り込まれません（シートを直して取り込み直す）
   - **黄色い行**：Amount Check が OK 以外、または支払額が空欄。取り込まれますが、受け取り時に「Payment not confirmed」となり、その場で支払いを受けます
5. **Import ○ orders** を押す

何度取り込んでも大丈夫です。新しい注文は追加、変わった注文は更新、ファイルにない注文は **消さずに残します**。
読み取れる列名の例：`Order ID`、`Name`、`Email`、`Payment Method`、`Qty`（`Copies` など）、`Amount Paid`、`Amount Due`（`Total` など）、`Amount Check`、`Notes`。

> **ダウンロードした CSV は GitHub にアップロードしないでください。** 個人情報（名前・メール）が入っています。
> 念のため `.gitignore`（Git に無視させるファイルの一覧）で `*.csv` などを除外してあります。使い終わった CSV はパソコンから削除してください。

### 結果の書き出し（Excel／CSV）

Admin → **Export report** → **Export report (Excel)** を押すと、`holiday-fair-report-2026-12-11.xlsx` のような名前の
Excel ファイルが「ダウンロード」フォルダに保存されます（日付はバリ時間の今日）。押した時点のデータベースの最新の内容で作ります。

| シート | 中身 |
|---|---|
| **Summary** | 当日販売の部数、予約の受け取り済み／未受け取り（部数と件数）、現金合計、QRIS 合計、寄付合計、売上合計、原価、利益、**売上の内訳**（下記） |
| **Walk-in Sales** | 販売の全件。取り消した取引も入り、**Status** 列で `Valid`（有効）／`Void`（取り消し）を区別。取り消しの時刻・担当・理由も入ります |
| **Pre-orders** | 予約ごとの部数・受け取り済み部数・未受け取り部数、支払いの状況 |
| **Pickups** | 受け取り記録の全件（代理受け取りの名前、取り消したものは `Void`） |
| **Cash Counts** | 現金カウントの全件（金種ごとの枚数、数えた額、差額など） |

- **LIVE モード**：TEST の印が付いたデータは入りません。予約データにはテストの印がないので、そのまま入ります。
- **TEST モード**：TEST データも含めて書き出します（画面の数字と同じ）。ファイル名が `holiday-fair-report-TEST-2026-12-10.xlsx` になり、
  Summary の1行目に **TEST DATA** と出ます。各一覧の右端の **Test record** 列で、テストの記録（`Yes`）がわかります。リハーサルの確認用です。
- **金額は数値**（`300000` のようにカンマなし）なので、Excel でそのまま足し算できます。
- **日時はバリ時間（WITA、UTC+8）** で `2026-12-11 14:05:09` の形です。
- Summary の数え方：
  - 現金合計・QRIS 合計 ＝ 当日その方法で受け取ったお金（カレンダー代＋寄付）。取り消した取引は入りません。
  - 売上合計 ＝ 当日販売 ＋ 予約の当日支払い ＋ 予約の事前支払い（取り込んだ CSV の Amount Paid）。寄付は入りません。
  - 原価 ＝ **搬入部数（Delivered copies）× 1部の原価（156,750）**。売れ残りも仕入れ済みなので搬入部数で計算しています。
  - 利益 ＝ 売上合計 − 原価。その下に「利益 ＋ 寄付」（チャリティに集まった額）もあります。
- Summary の **Sales breakdown（売上の内訳）**：
  - 事前予約の入金：**QRIS**／**Bank Transfer** 別（予約 CSV の Payment Method 列で分けます。「Transfer」「bank」を含むものは Bank Transfer。どちらでもないものがあると「other / blank」の行が出るので、Pre-orders シートで確認してください）
  - 当日の現金売上・当日の QRIS 売上（当日販売 ＋ 受け取り時の支払い。寄付は含まない）
  - Breakdown total ＝ 上の行の合計。**売上合計と同じ数字になります**（違ったら知らせてください）
  - 寄付：現金／QRIS 別
- 各シートを **CSV** でも保存できます（**Summary (CSV)**、**Walk-in Sales (CSV)** などのボタン）。Google スプレッドシートに読み込むときに便利です。
  ファイル名は `holiday-fair-report-2026-12-11-walk-in-sales.csv` のようになります。
- Excel を作る部品（SheetJS）は、ボタンを押したときに公式の配布元 `cdn.sheetjs.com` から読み込みます。読み込めないときは CSV のボタンを使ってください。

> **書き出したファイルには名前とメールが入っています。GitHub にアップロードしたり、公開の場所で共有したりしないでください。**
> 念のため `.gitignore` で `*.xlsx`・`*.csv` などを除外してあります。必要な人に渡したら、パソコンからは削除してください。

### 未払いの予約（黄色の警告）

「Amount Check が OK でない」または「支払額が空欄」の予約は、受け取りの前に **Collect payment** で支払いを受けます。
受け取る金額は「請求額 − 支払額」（請求額が空欄なら 部数 × 価格）です。
支払額が足りているのに Amount Check が OK でない場合は「Call Aika」と表示されます。Aika がスプレッドシートを直して CSV を取り込み直してください。

---

## 困ったとき

| 症状 | 原因と対処 |
|---|---|
| 「Setup needed: config.js is not filled in yet」 | 手順6の config.js がまだ。書き換えて Commit し、1〜2分後に再読み込み |
| 「Wrong passcode.」 | パスコードが違う。Supabase の Authentication → Users で team のパスワードを再設定できます |
| 「This login is not allowed」 | config.js のメールと schema.sql の `app_accounts` のメールが違う。両方を同じにして schema.sql を再実行 |
| 「Could not load data」 | schema.sql を実行していない／途中で失敗した。手順4をもう一度 |
| 手順3で「メールアドレスが不正」と出る | 別のアドレス（例：`pos-team@example.org`）を使い、**config.js** と **schema.sql の `app_accounts`** の両方を同じアドレスに変えてから schema.sql を再実行 |
| Export で「Not downloaded: The Excel maker (SheetJS) could not be loaded」 | Excel を作る部品（SheetJS）を `cdn.sheetjs.com` から読み込めなかった。インターネットを確認してもう一度押す。学校のネットワークで止められている場合は、下の **CSV ボタン** で各シートを保存する（CSV は SheetJS なしで作れます） |
| ヘッダーが黄色「Online, updates delayed」 | 保存はできるが自動反映が止まっている。30秒ごとの自動再読み込みで追いつきます。続くなら再読み込み |
| ヘッダーが赤「Offline」 | インターネットが切れている。販売は保存されません。つながったら Complete をもう一度押す（二重記録にはなりません）。長く続く場合は紙の予約者リストで対応 |
| データが API で読めない | Project Settings → Data API で Data API が有効か、Exposed schemas に `public` があるか確認 |

### 緊急時：間違えた販売を無効にする（取り消しボタンはフェーズ2）

フェーズ2の取り消しボタンができるまでは、Aika が Supabase の **SQL Editor** で次を実行して「無効」の印を付けます（データは削除されません）。
`W-015` と理由を書き換えて Run：

```sql
update public.sales
   set voided = true, voided_at = now(), voided_by = 'Aika', voided_device = 'SQL Editor',
       void_reason = '理由をここに書く'
 where receipt_no = 'W-015' and not voided;
```

受け取りを間違えた場合は、その予約の受け取り記録を無効にします（`CAL-003` を書き換え）：

```sql
update public.pickups
   set voided = true, voided_at = now(), voided_by = 'Aika', voided_device = 'SQL Editor',
       void_reason = '理由をここに書く'
 where id = (select max(id) from public.pickups where preorder_id = 'CAL-003' and not voided);
```

---

## 安全のためのルール

- GitHub に入れてよいのは、このリポジトリにあるコードと `config.js`（URL と Publishable key）だけです。
- **入れてはいけないもの**：予約者リスト（CSV・Excel）、書き出したデータ、Secret key、パスコード、パスワード。
- 公開 URL を知られても、チームパスコードがなければ中身は見えず、販売も記録できません。
- 終了後は各 PC で **Forget this device** を押します。そのPCのログインだけが消え、他のPCには影響しません。
- イベントが終わって不要になったら、Supabase の **Authentication → Users** で2つのアカウントのパスワードを変えるか削除してください。

---

## データベースの中身（参考）

| テーブル（表） | 中身 |
|---|---|
| `staff` | Aika（admin）、Sara A・Sara G・Elsa（staff） |
| `settings` | 搬入部数（初期値300）、価格 Rp 300.000、原価 Rp 156.750、TEST／LIVE |
| `preorders` | 事前予約（CSV から取り込み） |
| `pickups` | 受け取り記録（担当者・端末・時刻・受け取った人・無効の印） |
| `sales` | 当日販売と、未払い予約の精算（受付番号・金額・支払い方法・お釣り・寄付・購入者・担当者・端末・時刻・無効の印） |
| `cash_counts` | 現金カウント（フェーズ2で画面を作成） |

| データベース関数 | 役割 |
|---|---|
| `record_sale` | 販売・未払い予約の精算。残り部数を確認し、受付番号を付ける |
| `record_pickup` | 受け取り。支払い済みか、残り部数があるかを確認 |
| `void_transaction` | 取り消し（無効の印）。スタッフは自分の取引を10分以内だけ、Aika はすべて |
| `admin_update_settings` / `admin_import_preorders` / `admin_reset_test_data` | Admin 用（管理者アカウントのみ） |

- 受け取り済み部数は予約の表には保存せず、毎回 `pickups` から数えます。取り消しやテストデータの消去をしても数がずれません。
- 当日販売の残り部数 ＝ 搬入部数 − 予約部数の合計 − 当日販売済み部数（取り消した販売は除く）。
