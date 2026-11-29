# OpenCode 作業ノート（v5 設定画面）

## 変更したファイル

- `src/html/config.html`：5章の構成・クラス名・文言で作り直し
- `src/js/config.js`：モデル表・思考の深さを共通オブジェクトから生成、フォーム候補の取得、保存処理を実装
- `src/css/config.css`：5章の参照値を `kvp-config-` で実装
- `tests/config.test.cjs`（新規）：既存の設定画面テスト3件を移植し、7章の OpenCode 担当テストを追加
- `docs/NOTES-opencode.md`（新規）：本ファイル

`common.js`、`desktop.js`、`mobile.js`、`panel.css`、`tests/plugin.test.cjs`、`manifest.json`、`package.json`、`README.md`、`docs/SPEC-v5.md` は変更していません。git commit もしていません。

## 実装内容

### config.html

- `section.kvp-config` → `header.kvp-config-hero` → `form.js-submit-settings` の構成。
- 基本設定カードに APIキー、モデル、添付ファイルフィールド、出力フィールド、ボタンを置くスペースを配置。
- APIキーは `type=password`、`autocomplete="new-password"`、`js-apikey-state` に「設定済み／未設定」を表示。
- フィールド3項目は先頭「選択してください」（value=""）の `select` に変更。
- `div.js-form-state` に読み込み中／失敗メッセージを表示。
- `details.kvp-config-details` の詳細設定に思考の深さとシステムプロンプトを配置。
- アクションは `div.kvp-config-actions`。保存ボタンは初期 `disabled`。
- 保存ボタンはフォーム外に置く構成に合わせ、`form="kvp-config-form"` で送信フォームと関連付け。
- `kintoneplugin-desc`、`kintoneplugin-button-dialog-cancel`、`kintoneplugin-button-dialog-ok` は維持。

### config.js

- モデルの選択肢は `shared.modelOptions`、思考の深さは `shared.reasoningOptions(model)` から生成。
- 初期値・正規化は `shared.normalizeModel` / `shared.normalizeReasoning` のみを使用。新規・不明・GPT-5 系は `gpt-6-luna` / `medium` になる（common.js 側の実装に従う）。
- モデル変更時に思考の深さの選択肢を作り直し、現在値を正規化して維持。
- プレビュー版フォームの fields と layout を取得（15秒タイムアウト）。
  - 添付ファイル：トップレベルの `FILE` のみ。表示は「ラベル（コード）」。
  - 出力：トップレベルの `SINGLE_LINE_TEXT` / `MULTI_LINE_TEXT`。`expression` あり、`lookup` あり、ルックアップの `fieldMappings[].field`（コピー先。テーブル内のルックアップも含む）を除外。
  - スペース：layout の `SPACER` で `elementId` があるもの。`GROUP.layout` も再帰し、重複を除外。
- 保存済みの値が候補にない場合は「コード（見つかりません）」を追加して選択状態にし、保存時に「…が見つかりません。選び直してください。」を alert して保存しない。
- フォーム取得成功後に保存ボタンを有効化。失敗時は `.js-form-state` に「フォーム情報を取得できませんでした。画面を再読み込みしてください。」を出し、`kvp-config-hint-error` を付け、保存ボタンは無効のまま。
- APIキーは Proxy 設定から読み込み、`Authorization` ヘッダー（大文字小文字を問わない）の Bearer を除いて表示。なければ旧 `apikey` を表示。
- Proxy 読み込み失敗時は alert を出し、保存不可のまま。
- 保存は v4 の順序を維持：必須チェック → `setProxyConfig`（キー）成功後に `setConfig`（キーなし、旧 `apikey` を除去）→ 完了 alert → `../../flow?app=ID`。
- 二重保存防止、保存中のキャンセル無効、保存失敗時の復帰、キャンセル遷移を維持。
- システムプロンプトが保存済みなら `details.open = true`。

### config.css

- 5章の参照値をそのまま `kvp-config-` に読み替えて実装。
- `51-modern-default.css` は読み込んでいません。

## テスト

`tests/config.test.cjs` は `node:test` + `node:vm` のみを使い、通信しません。Codex が `common.js` を更新中のため、2章の表と同じ関数を持つ小さなモックをテスト内に置き、`src/js/common.js` は読み込んでいません。

実行コマンド：

```sh
node --test tests/config.test.cjs
```

結果：12件すべて成功（fail 0）。

移植した既存テスト：

1. 旧キーを Proxy 設定にだけ保存し、順序どおりに保存する。二重送信を防ぐ。
2. Proxy の認証情報を優先する。読み込み失敗時は設定を上書きしない。
3. 必須チェック・Proxy 保存失敗・通常設定保存失敗でキーを漏らさない。

追加したテスト：

- ドロップダウンの候補（テーブル内を除外、自動計算・ルックアップ・コピー先を除外、FILE だけ、GROUP 内スペース、重複除外）。
- 見つからない保存値の表示と保存不可、選び直したあとの保存。
- 取得前・取得失敗・15秒タイムアウト・Proxy 読み込み失敗では保存不可。
- 新規・不明・GPT-5 系は Luna / medium。
- モデル切替で思考の深さの選択肢が変わり、値が正規化される。
- APIキー状態表示が入力に追従する。
- システムプロンプト保存済みで details が開く。
- キャンセル遷移と保存中のキャンセル無効。
- config.html / config.css の構成・文言・参照値。

## 未確認事項

- 実 kintone のプレビュー版フォーム API の応答形式（特に `GROUP` の `layout` の入れ子と `SPACER.elementId`）は実環境で確認していません。テストは仕様どおりの形をモックで再現しています。
- フォーム外の保存ボタンを `form` 属性で関連付ける動作はブラウザー標準に依存します。実機のプラグイン設定画面では未確認です。
- `common.js` は Codex が更新中のため、実際の `modelOptions` / `normalizeModel` / `reasoningOptions` / `normalizeReasoning` との結合は未確認です。テストは仕様のモックで検証しています。
- `npm run lint`（全体）、`npm test`、`npm run build` は実行していません（担当外ファイルを変更中のため）。`src/js/config.js` だけ ESLint を実行し、Prettier のエラーは修正済みです。残るのは `max-statements` の警告1件のみで、エラーはありません。
- 実環境での設定保存・アプリ更新・画像解析は未確認です。

## 追記：レイアウト取得 API の実際の形に合わせたスペース収集の修正

レビュー指摘により、`/k/v1/preview/app/form/layout.json` の実際の応答（`SPACER` は `ROW.fields` の中にある）に合わせて `src/js/config.js` の `collectSpaces` を修正しました。

- トップレベルの `ROW` の `fields` にある `SPACER`（`elementId` あり）を収集する。
- `GROUP` の `layout` を再帰し、その中の `ROW.fields` の `SPACER` も収集する。
- 重複する `elementId` は1件にまとめる。
- `SUBTABLE` の中と、`layout` 直下に置かれた不正な `SPACER` は対象外とする。

`tests/config.test.cjs` のレイアウトのモックもすべて実際の形（`SPACER` は `ROW.fields` の中）に直し、`ROW` 内・`GROUP` 内のスペースが候補になること、`SUBTABLE` 内とトップレベルの `SPACER` が候補にならないことを確認するテストを追加しました。

`node --test tests/config.test.cjs` の結果：13件すべて成功（fail 0）。
