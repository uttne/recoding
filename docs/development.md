# 開発環境

このリポジトリの Node とパッケージマネージャは mise で入れる。シェルの PATH には置かない。人間もエージェントも、依存のインストール、テスト、ビルドはここに書いたコマンドだけを使う。

## ツール

`mise.toml` は Node を `22`、pnpm を `latest` と指定している。リポジトリのルートで次を実行すると、そのバージョンが入る。

```powershell
mise install
```

mise をこのディレクトリで有効化していないシェルでは、`node`、`npm`、`pnpm` は別のインストールを掴むか、`not recognized` で失敗する。有効化していないときは、すべてのコマンドを `mise exec --` のあとに続ける。

pnpm は mise のツールとして入っているだけで、依存のインストールには使わない。ロックは `package-lock.json` である。`pnpm install` も、mise を通さない `npm` も実行しない。

## 依存

新しい作業ツリーと、Orca が作る子 worktree では、次で入れる。

```powershell
mise exec -- npm ci
```

`orca.yaml` の `scripts.setup` は、このコマンドと同じである。Orca のセットアップが `pnpm install` や、mise を通さない `npm` を実行する設定になっているときは、その設定が先に使われ、上のコマンドは走らない。その場合は子 worktree を作らず、セットアップが `mise exec -- npm ci` になるまで直す。

## 日常のコマンド

リポジトリのルートで実行する。

| コマンド | 役割 |
|---|---|
| `mise exec -- npm ci` | `package-lock.json` どおりに依存を入れる |
| `mise exec -- npm run dev` | 開発サーバー。ソースを保存するとページが更新される |
| `mise exec -- npm test` | Vitest |
| `mise exec -- npm run build` | 型チェックのあと `dist/` を作る |
| `mise exec -- npm run preview` | `dist/` をローカル配信する |
| `mise exec -- npm run storybook` | 部品の見た目を `http://localhost:6006/` で確認する |
| `mise exec -- npm run build-storybook` | Storybook をビルドする |
| `mise exec -- npx tsc --noEmit` | 型チェックだけを行う |

`vite.config.ts` を変えたあとは、開発サーバーを止めてから `mise exec -- npm run dev` をやり直す。

mise をシェルに有効化している場合は `mise exec --` を外してよい。有効化していないシェルで外してはいけない。

## エージェントの一時処理

人間が手で打つシェルは PowerShell でよい。依存のインストール、テスト、ビルドは上の表だけを使う。

表に無い処理のうち、ファイルを読む、文字列を組み立てる、JSON を数える、ブラウザへ渡す式をファイルから作る、といったものは `mise exec -- node` で行う。Python は使わない。PowerShell の .NET 静的呼び出しで文字列を加工しない。`[Text.Encoding]::UTF8.GetBytes` や `[Convert]::ToBase64String` は、その静的呼び出しである。

`orca eval` の `--expression` は、式をファイルに書いてから渡す。式の中の引用符を消すために、スクリプトを Base64 へ包んで `eval(atob(...))` として渡さない。グラフの目盛りを数える処理も、バイト列への変換が要るわけではない。Node で読めるファイルと、ブラウザ上の `orca` の操作に分ける。

PR にレビューレポートと、見た目の変更なら画像が載っているかは、次で確認する。GitHub Actions の `review-evidence` も同じスクリプトである。

```powershell
mise exec -- node scripts/check-review-evidence.mjs <PR番号>
```

## GitHub Pages

公開先はプロジェクトサイト `https://uttne.github.io/recoding/` である。Pages の Source は GitHub Actions にする。ブランチをソースにせず、`gh-pages` ブランチへ push しない。

`main` への push と、Actions からの `workflow_dispatch` で `.github/workflows/pages.yml` が走る。失敗した公開は、空のコミットを作らず、この手動実行でやり直せる。pull request では公開しない。`workflow_dispatch` も `main` 以外では公開しない。

ランナーに mise は無い。`actions/setup-node` の Node 22 で `npm ci` と `npm run build` を実行する。ビルド結果の `dist/` を `actions/upload-pages-artifact` で上げ、`actions/deploy-pages` で公開する。

Vite の `base` は、環境変数 `PAGES_BASE` があるときだけその値になる。無いときは `/` のままで、`mise exec -- npm run dev` と `mise exec -- npm run preview` は変わらない。Actions では `PAGES_BASE` を `/${{ github.event.repository.name }}/` にする。このリポジトリでは `/recoding/` である。Worker と Worklet は `import.meta.env.BASE_URL` を使う。

同じベースをローカルで確認するときは、環境変数だけを付けてビルドする。

```powershell
$env:PAGES_BASE = "/recoding/"
mise exec -- npm run build
```

`PAGES_BASE` を消してから `mise exec -- npm run build` すると、`dist/index.html` のアセットは `/assets/` から読まれる。`/recoding/` を付けたときは `/recoding/` から読まれる。

GitHub Pages は応答に `Cross-Origin-Opener-Policy` と `Cross-Origin-Embedder-Policy` を付けられない。開発サーバーと `vite preview` では、`vite.config.ts` が `Cross-Origin-Opener-Policy: same-origin` と `Cross-Origin-Embedder-Policy: require-corp` を付けている。Pages ではこのヘッダが付かないため、ONNX の検出器は初期化に失敗し得る。検出器の初期化は Pages 向けに変えていない。このヘッダは変えない。`same-origin` の `Cross-Origin-Opener-Policy` があると、Google の同意ポップアップが届かないことがある。公開している GitHub Pages には、このヘッダは付かない。

## Google クライアント ID

選んだ録音を利用者の Google Drive へコピーするとき、画面が読むのは `import.meta.env.VITE_GOOGLE_CLIENT_ID` だけである。前後の空白は捨て、空なら未設定である。未設定のときは Google も Drive も呼ばず、状態表示に「クライアント ID が設定されていません」と出す。

ローカルでは、リポジトリ直下の `.env` に次の行を書く。値はこの文書にも、リポジトリのソース、テスト、ワークフローにも書かない。`.env` と `.env.*` は gitignore し、`.env.example` だけを空の値でコミットしてある。

```text
VITE_GOOGLE_CLIENT_ID=
```

Vite は `mise exec -- npm run dev` と `mise exec -- npm run build` でこのファイルを読む。

公開ビルドは、GitHub の Repository variables `GOOGLE_CLIENT_ID` を読む。Environment variables ではない。ビルドジョブが `github-pages` 環境の外で走るためである。`.github/workflows/pages.yml` の Build が、既存の `PAGES_BASE` に加えて、この変数を `VITE_GOOGLE_CLIENT_ID` として渡す。値そのものはワークフローファイルに書かない。

クライアントシークレットは使わない。アクセストークンはブラウザのメモリだけに置き、localStorage にも IndexedDB にも残さない。スコープは `https://www.googleapis.com/auth/drive.file` だけである。
