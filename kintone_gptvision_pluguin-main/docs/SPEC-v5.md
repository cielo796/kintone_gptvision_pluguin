# 実装仕様：画像解析プラグイン バージョン5（モデル更新＋UI刷新）

対象：このリポジトリ（kintone画像解析プラグイン、ID `ffmkgkhndpfhjcdpchldhfbigdjflifm`）。**この文書に書いた変更だけを行う。**
README.md の「バージョン4への更新」「修正した指摘事項」に書かれた動作（Proxy 経由の認証、旧キー移行、sessionStorage による編集画面への受け渡し、リビジョン・既存出力の比較、10分の有効期限、180秒タイムアウト、自動再送なし、二重クリック防止、画面移動での中止、応答チェック、disabled 欄への反映、署名鍵 ID の照合ビルド）はすべて維持する。

見た目の参照は同じ作者の「kintone テキスト生成プラグイン v9」。寄せるのは構成・色・余白・部品の形だけ。

## 1. 共通ルール
- 素の JavaScript、IIFE、`'use strict'`。ビルドツールは追加しない。
- **kintone UI Component（KUC）と外部 CDN を廃止**する。ボタン・メッセージは DOM で作る。文字列は `textContent`。`innerHTML` にユーザーデータを入れない。
- `console` にキー・画像・回答本文を出さない。`alert` はレコード画面では使わない（パネル内のメッセージで知らせる）。
- git commit、npm install、ネットワーク通信、ビルドはしない。

## 2. モデル表（common.js に1か所だけ定義し、設定画面もこれを使う）
| value | 表示名 | 使える思考の深さ |
|---|---|---|
| `gpt-6.1-sol` | GPT-6.1 Sol | low, medium, high, xhigh, max |
| `gpt-6.2-sol` | GPT-6.2 Sol | low, medium, high, xhigh, max |
| `gpt-6.2-astra` | GPT-6.2 Astra | low, medium, high, xhigh, max |
| `gpt-6.1-terra` | GPT-6.1 Terra | none, low, medium, high, xhigh, max |
| `gpt-6-astra` | GPT-6 Astra | low, medium, high, xhigh, max |
| `gpt-6-sol` | GPT-6 Sol | none, low, medium, high, xhigh, max |
| `gpt-6-luna` | GPT-6 Luna（推奨） | none, low, medium, high, xhigh, max |

- GPT-5 系（5.6 Sol / Terra / Luna、5.5）は削除。
- **既定・フォールバックは `gpt-6-luna` / `medium`**。未保存・不明・削除済み（GPT-5 系を含む）のモデルはすべて `gpt-6-luna` にする（v4 の「不明値は Terra」は廃止）。
- effort 正規化：`minimal`→`none`。none 非対応モデルは `none`→`low`。それ以外の不正値・空は `medium`。
- common.js の公開オブジェクト `window.kintoneVisionPlugins[PLUGIN_ID]` は次を持つ（設定画面はこれだけを使う）：
  `start, endpoint, defaultModel, models（value の配列）, modelOptions（[{value,label}] 上の表の順）, normalizeModel, reasoningOptions(model), normalizeReasoning(model, effort)`

## 3. リクエスト形式
- `gpt-6.2-astra` / `gpt-6.2-sol`：トップレベルの `instructions` を送らず、`input` を
  `[{ role:'developer', content:'<システムプロンプト or 既定プロンプト>' }, { role:'user', content:[ …画像…（v4 と同じ） ] }]` にする。
  （GPT-6.2 では `instructions` が input の後ろに付くよう変わったため。）
- それ以外のモデル：v4 と同じ（`instructions` + user メッセージ）。
- `metadata`、画像の並べ方、既定プロンプトは v4 のまま。

## 4. レコード画面（common.js / desktop.js / mobile.js / panel.css）
詳細画面（record.detail.show）のスペースに次のパネルを置く。クラス接頭辞 `kvp-`。
```
div.kvp-panel（モバイルは div.kvp-panel.kvp-mobile）
  button.kvp-ask[type=button]   「画像を解析」／処理中は「解析中…」かつ disabled
  p.kvp-message[role=status][aria-live=polite]   空のときは hidden
```
- メッセージ種類クラス：処理中 `kvp-message-info`、エラー `kvp-message-error`、注意（画像がない等）`kvp-message-warning`。**自動で消さない**（次のクリック・画面移動・dispose で消す）。
- 文言は v4 と同じ（「画像を取得しています...」「AIが回答を生成しています...」、各エラー）。
- 添付ファイルが空のとき、v4 の `alert` の代わりにパネルに warning「添付ファイルがありません。画像を追加してください。」。画像以外しかないときは warning「添付ファイルに画像がありません。」。
- プラグイン設定が未完了・旧版キー未移行のときは、ボタンを disabled にしてパネルに v4 と同じ案内（error）を出す。
- スペースが見つからないときは、ヘッダースペース（PC `kintone.app.record.getHeaderMenuSpaceElement()`、モバイル `kintone.mobile.app.getHeaderSpaceElement()`）にパネルを置き、エラー「スペース「ID」が見つかりません。管理者に設定確認を依頼してください。」だけを出す。取得できなければ何もしない。
- 成功時は v4 どおり編集画面へ移動し、edit.show で結果を反映する（この流れは変えない）。
- `pagehide`/`popstate`/`hashchange` は v4 どおり送信中の処理の取り消しだけ（パネルを消さない）。index/create/edit/detail.show でパネルを片付け、再表示で重複させない。
- desktop.js / mobile.js は `start({ recordApi, getAppId, prefix, mobile, getHeaderSpace })` を渡す（Button / Notification は渡さない）。

### panel.css（参照値）
```css
.kvp-panel { box-sizing:border-box; width:0; min-width:100%; max-width:100%; padding:0 8px; margin:4px 0 12px; color:#333; font-family:inherit; font-size:14px; line-height:1.6; overflow-wrap:anywhere; }
.kvp-ask { min-width:163px; height:48px; min-height:48px; padding:0 24px; margin:0; border:1px solid #e3e7e8; border-radius:0; background:#f7f9fa; box-shadow:1px 1px 1px #fff inset; color:#3498db; font:inherit; font-size:16px; cursor:pointer; }
.kvp-ask:hover { background:#f7f9fa; box-shadow:0 0 2px rgba(0,0,0,.1); }
.kvp-ask:focus-visible { outline:3px solid #3498db; outline-offset:2px; }
.kvp-ask:disabled { opacity:.55; cursor:wait; }
.kvp-message { margin:8px 0 0; }
.kvp-message-info { color:#526174; }
.kvp-message-warning { color:#785000; }
.kvp-message-error { color:#aa2222; }
.kvp-mobile .kvp-ask { width:100%; }
@media (max-width:600px) { .kvp-ask { width:100%; } }
```

## 5. 設定画面（config.html / config.js / config.css）
構成はテキスト生成プラグイン v9 と同じ（クラス接頭辞 `kvp-config-`）。
```
section.kvp-config
  header.kvp-config-hero
    h2.kvp-config-heading 「画像解析プラグイン設定」
    p.kintoneplugin-desc 「添付ファイルの画像を OpenAI で解析し、結果を指定したフィールドに書き込みます。」
  form.js-submit-settings
    div.kvp-config-card  h3.kvp-config-title「基本設定」  div.kvp-config-grid
      APIキー［必須］ input[type=password].js-apikey（placeholder "sk-..."、autocomplete=new-password）
          div.js-apikey-state.kvp-config-hint「設定済み」/「未設定」（入力に追従）
          hint「入力欄では伏せ字で表示します。組織のセキュリティポリシーに沿って管理してください。」
      モデル  select.js-model（2章の表の順・表示名。選択肢は common.js の modelOptions から作る）
          hint「GPT-6 Luna は低価格で大量処理向け（推奨）、GPT-6.2 Astra は高度な推論向け、GPT-6.2 Sol は日常業務向けです。保存済みのモデル設定は引き継ぎます。」
      添付ファイルフィールド［必須］ select.js-file-field 先頭「選択してください」(value="")
          hint「解析する画像を入れる添付ファイルフィールド（テーブル外）。」
      出力フィールド［必須］ select.js-reply-field 先頭「選択してください」
          hint「文字列（複数行）を推奨。自動計算・ルックアップ・コピー先は選べません。」
      ボタンを置くスペース［必須］ select.js-space-id 先頭「選択してください」
          hint「レイアウトのスペース（グループ内も含む）。」
    div.js-form-state.kvp-config-hint  フォーム読み込み中／失敗（失敗時 kvp-config-hint-error）
    details.kvp-config-details  summary.kvp-config-summary「詳細設定（任意）」
      div.kvp-config-card.kvp-config-details-body  div.kvp-config-section  h4.kvp-config-section-title「AIの動作」
        思考の深さ select.js-reasoning（モデルに合わせて選択肢を作る）
          hint「Astra・6.1 Sol・6.2 Sol は low〜max、6.1 Terra・6 Sol・6 Luna は none〜max。高いほど時間と費用がかかります。」
        システムプロンプト textarea.js-role rows=4（placeholder「例：画像の内容説明と文字抽出を日本語で行ってください。」）
          hint「空欄なら画像解析用の既定プロンプトを使います。」
  div.kvp-config-actions
    button[type=button].js-cancel-button.kintoneplugin-button-dialog-cancel「キャンセル」
    button[type=submit].js-save-button.kintoneplugin-button-dialog-ok「保存」（初期 disabled）
```
- システムプロンプトが保存済みなら details を開いた状態にする。
- フィールドは**手入力からドロップダウンに変更**（保存する値 `fileField` / `replyField` / `spaceId` の形式は同じ）。
- 表示時にプレビュー版フォーム fields と layout を取得（`kintone.api(kintone.api.url('/k/v1/preview/app/form/fields.json', true), 'GET', {app})`、layout も同様、15秒タイムアウト）。
  - 添付ファイルの候補：トップレベルの `FILE`。表示「ラベル（コード）」。
  - 出力の候補：トップレベルの `SINGLE_LINE_TEXT` / `MULTI_LINE_TEXT` から、`expression` が空でないもの、`lookup` を持つもの、ルックアップ `fieldMappings[].field` のコピー先を除く。
  - スペースの候補：layout の `SPACER` で `elementId` があるもの（GROUP 内も含む、重複除外）。
  - 保存済みの値が候補にないときは「コード（見つかりません）」を追加して選択状態にし、**その状態では保存させない**（alert「…が見つかりません。選び直してください。」）。
  - 取得後に保存ボタンを有効化。失敗時は `.js-form-state` に「フォーム情報を取得できませんでした。画面を再読み込みしてください。」、保存ボタンは無効のまま。
- 保存処理は v4 どおり（必須チェック→ setProxyConfig（キー）成功後に setConfig（キーなし、旧 apikey を除去）→ alert →`../../flow?app=ID`、二重保存防止、Proxy 読み込み失敗時は保存不可、キャンセル遷移）。
- config.css はテキスト生成プラグイン v9 の config.css と同じ値を `kvp-config-` に読み替えて使う（参照値は下）。`51-modern-default.css` は読み込まない。
```css
.kvp-config { max-width:960px; margin:0 auto; }
.kvp-config-hero { padding:16px 12px 8px; }
.kvp-config-heading { margin:0 0 8px; padding:8px 0; font-size:18px; }
.kvp-config-card { margin-top:12px; padding:16px 18px; border:1px solid #e3e7eb; border-radius:10px; background:#fff; box-shadow:0 1px 4px rgba(0,0,0,.06); }
.kvp-config-title { margin:0 0 10px; font-size:15px; }
.kvp-config-grid { display:grid; grid-template-columns:200px 1fr; gap:12px 16px; align-items:start; }
.kvp-config-label { align-self:center; font-weight:600; }
.kvp-config-control input, .kvp-config-control textarea, .kvp-config-control select { width:100%; box-sizing:border-box; min-height:36px; padding:6px 10px; border:1px solid #c7ccce; border-radius:4px; background:#fff; color:#333; font:inherit; font-size:14px; }
.kvp-config-control textarea { line-height:1.6; resize:vertical; }
.kvp-config-control input:focus, .kvp-config-control textarea:focus, .kvp-config-control select:focus { outline:2px solid #2a72ad; outline-offset:1px; }
.kvp-config-hint { margin-top:4px; color:#666; font-size:12px; }
.kvp-config-hint-error { color:#aa2222; }
.kvp-config-details { margin-top:12px; }
.kvp-config-summary { padding:14px 18px; border:1px solid #e3e7eb; border-radius:10px; background:#fff; box-shadow:0 1px 4px rgba(0,0,0,.06); font-size:15px; font-weight:600; cursor:pointer; }
.kvp-config-summary:focus { outline:2px solid #2a72ad; outline-offset:1px; }
.kvp-config-details[open] .kvp-config-summary { border-bottom-right-radius:0; border-bottom-left-radius:0; }
.kvp-config-details-body { margin-top:0; border-top:0; border-top-right-radius:0; border-top-left-radius:0; }
.kvp-config-section + .kvp-config-section { margin-top:20px; padding-top:16px; border-top:1px solid #eef1f3; }
.kvp-config-section-title { margin:0 0 8px; font-size:14px; }
.kvp-config-required { margin-left:4px; color:#d23f31; font-size:11px; }
.kvp-config-actions { display:flex; justify-content:flex-end; gap:8px; padding:16px 0; }
.kvp-config-actions button { min-width:120px; min-height:44px; padding:0 20px; border:1px solid #c7ccce; border-radius:4px; background:#fff; color:#333; font:inherit; font-size:14px; cursor:pointer; }
.kvp-config-actions .js-save-button { border-color:#2a72ad; background:#2a72ad; color:#fff; font-weight:700; }
.kvp-config-actions button:disabled { opacity:.55; cursor:wait; }
@media (max-width:768px) { .kvp-config-grid { grid-template-columns:1fr; } .kvp-config-label { padding-top:4px; } }
```

## 6. 担当（同時作業。他人の担当ファイルは編集しない）
- **Codex**：`src/js/common.js`、`src/js/desktop.js`、`src/js/mobile.js`、`src/css/panel.css`（新規）、`src/css/desktop.css`・`src/css/mobile.css`・`src/css/51-modern-default.css`（削除）、`tests/plugin.test.cjs`、`docs/NOTES-codex.md`（新規）。
  - `tests/plugin.test.cjs` から設定画面のテスト（'settings migrate the legacy key…'、'proxy credentials take precedence…'、'configuration validation and save failures…'）を**削除**する（OpenCode が tests/config.test.cjs に移す）。
- **OpenCode**：`src/html/config.html`、`src/js/config.js`、`src/css/config.css`、`tests/config.test.cjs`（新規）、`docs/NOTES-opencode.md`（新規）。
- **Claude（管理）**：`src/manifest.json`（version 5、KUC・旧 CSS を外し済み）、README、ビルド。

## 7. テスト（node:test + node:vm、通信なし）
- Codex（PC・モバイル両方）：モデル表と正規化（GPT-5 系→Luna、none/minimal の扱い）、6.2 系は developer 形式で instructions なし／他は instructions 形式、KUC なしのパネル（ボタン文言・disabled・メッセージ種類・自動で消えない・再表示で重複しない・スペースなしはヘッダー）、添付なし／画像なしの warning（alert を呼ばない）、既存の受け渡し・リビジョン・タイムアウト・中止・応答チェックのテストは維持。
- OpenCode：旧キー移行・Proxy 優先・保存順序・二重保存・読み込み失敗（既存テストを移植）、ドロップダウンの候補（テーブル内・自動計算・ルックアップ・コピー先の除外、FILE だけ、GROUP 内スペース）、見つからない保存値の表示と保存不可、取得前・失敗時は保存不可、新規は Luna/medium、モデル切替で思考の深さの選択肢が変わる、APIキー状態表示、role 保存済みで details が開く。
