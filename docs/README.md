# ピッチレコーダー

ブラウザだけで動く音程レコーダーです。マイクの波形から基本周波数を推定し、直近 8 秒を一画面のグラフに描きます。初期の検出は ACF2+→Basic で、ほかの検出器は設定から選べます。音声も推定結果も、アプリ専用のサーバーへは送りません。利用者が保存を押したときだけ、その人の Google Drive へ録音とピッチのコピーを置けます。

公開しているサイトは [https://uttne.github.io/recoding/](https://uttne.github.io/recoding/) で、公開の手順は [development.md](development.md) の「GitHub Pages」にあります。

この文書は、コードを初めて開いた人がどこを読めばよいか分かるところまでを担当します。環境の入れ方とコマンドは [development.md](development.md)、処理のつながりは [architecture.md](architecture.md)、検出器の契約は [detectors.md](detectors.md) です。

## 前提

- Windows 上で開発している想定です。人間が手で打つときのシェルは PowerShell です。エージェントがファイルや文字列を加工するときは [development.md](development.md) の Node を使います。
- 環境は [development.md](development.md) の手順で入れます。Node も npm も mise の中にあり、mise を通さないコマンドは使えません。
- マイクが使えること。ページは `http://localhost` で開けばマイク許可を求められます。

## 最初の起動

リポジトリのルートで実行します。

```powershell
mise install
mise exec -- npm ci
mise exec -- npm run dev
```

手順の意味は [development.md](development.md) にあります。

Vite が `http://localhost:5173/` を表示します。ポートが使用中なら、表示された別ポートを開きます。ブラウザで「マイクを開始」を押し、許可したあと声や単音を入れると線が右端から左へ流れます。画面は React と Tailwind CSS です。ボタンと設定ダイアログは `src/shared/ui` にあり、Dialog と Switch は Radix です。部品の見た目は Storybook で確認します。

mise をシェルに有効化している場合は `mise exec --` を外して `npm run dev` でも同じです。有効化していないシェルで `npm` だけ打つと、別の Node を掴むことがあります。

## 日常のコマンド

| コマンド | 役割 |
|---|---|
| `mise exec -- npm run dev` | 開発サーバー。ソースを保存するとページが更新されます |
| `mise exec -- npm test` | Vitest。正弦波と、モデルを呼ばないストリーム制御 |
| `mise exec -- npm run build` | 型チェックのあと `dist/` を作ります |
| `mise exec -- npm run preview` | `dist/` をローカル配信します |
| `mise exec -- npm run storybook` | 部品の見た目を `http://localhost:6006/` で確認します |

`vite.config.ts` を変えたあとは、開発サーバーを止めてから `mise exec -- npm run dev` をやり直します。設定ファイルは起動中のプロセスに自動では入りません。コマンドの一覧は [development.md](development.md) です。

## 画面の仕様

- 画面はブラウザの高さに収まり、ページ自体はスクロールしません。上にいまの音名、中央にグラフ、下に操作が並びます。
- 下の操作はアイコンです。マイク、録音、ピッチの表示、スケール、音程の範囲、前の録音、次の録音、再生、形式、ダウンロード、削除です。ピッチの表示は、時間の線、音量の帯、ピッチと大きさの点を、それぞれの形のアイコンで切り替えます。アイコンにポインタを乗せると名前が出ます。表示は一つだけ出ます。狭い画面では操作が二段になり、ピッチのグラフが横幅いっぱいに残ります。音程の範囲は「全体」「固定」「追従」です。全体は検出できる音域をすべて出します。固定は下限と上限を MIDI 番号で入力するか、音名（C3、D4、F♯3）の一覧から選びます。保存されるのは MIDI 番号です。リセットで C3 から C5 に戻します。追従は幅（オクターブ）を指定し、最新の音程が端に寄ったときだけその幅の窓を動かします。音程は窓の中央には置きません。主の列はマイク、録音、表示の切り替えです。その右の「その他」を開くと、スケール、音程の範囲、録音の操作、メトロノームが出ます。メトロノームは主の列には置きません。開始を押すとスピーカーでクリックが鳴り、停止を押すと止まります。テンポは 30 以上 240 以下の整数で、直接入力も上下のボタンも使えます。間隔は 1 分をテンポで割った秒数で、変えた直後の次のクリックから新しい間隔になります。クリックは録音した WAV には入りません。音程と帯のグラフには、鳴った時刻へ細い縦線が残ります。大きさのグラフには出ません。
- スケールの初期値は「半音」で、今までどおりすべての半音に罫線があり、C だけ音名が付きます。コードを選ぶと、そのコードのスケールの音だけに罫線が変わります。メジャーは長音階、マイナーは自然短音階、セブンスはミクソリディアンです。選択中のスケールの横に、ト音記号と五線の調号を出します。ト音記号とシャープ、フラットは VexFlow の Bravura で描きます。半音のときは出しません。メジャーはその長調の調号、マイナーは平行長調と同じ調号、セブンスは根音の長調から第7音を半音下げた調号です。根音はいちばん濃く音名が付き、コードトーン（根音・3度・5度、セブンスは短7度も）はその次に濃く、残りのスケール音は薄い線です。三つのグラフで同じ罫線を使います。
- 初期の検出器は ACF2+→Basic です。線は `#f2b48a` の 1 色で、置き換え前と置き換え後を分けません。設定の「検出の色分け」を入れると、ACF2+ が `#e6a15c`、MPM が `#e6d36a`、pYIN が `#c792ea`、SwiftF0 が `#7ed0cb`、Tiny-CREPE が `#8eb6f0`、Basic Pitch の単音が `#f0a0b4`、重音が `#e07a6a` になり、ACF2+→Basic は置き換え前が ACF2+、置き換え後が Basic Pitch 単音と同じ色です。検出器、マイク、A4、上限、未確定の区間、音域のガイド、CSV、グラフの消去は設定にあります。マイクは既定のほか、許可後に名前の出る入力機器を選べます。録音中は切り替えません。
- 検出器、マイク、A4、各上限、これ未満は出さない、色分け、未確定の区間、音域のガイド、ピッチの表示、スケール、音程の範囲、ダウンロード形式、メトロノームのテンポは、このブラウザの localStorage に残ります。次に開いたときは、その設定のまま始まります。範囲外の値は読み飛ばし、その項目だけ初期値に戻します。テンポの初期値は 60 で、30 以上 240 以下の整数だけを残します。小数、文字、範囲外、壊れた値はテンポだけ 60 に戻し、他の設定は残します。テンポが保存されていない古い設定も 60 になります。鳴っているかどうかは保存しません。開き直すと停止から始まります。録音の音声は IndexedDB のままです。
- 大きな音名は、いちばん新しい点を基準音 A4 で MIDI 番号に直し、最も近い半音に丸めたものです。その横の cent は、その半音からのずれです。A4 の初期値は 440 Hz で、入力は 415〜466 Hz だけ受け付けます。
- 無音の点では音名が「–」になります。信頼度を出す検出器以外は、有音が「有音」、無音が「無音」です。ACF2+→Basic の大きな音名は、置き換え前の右端だけを見ます。Basic Pitch の重音で複数の音があるときは、音名を並べ、セントの位置に音の数を出します。
- 帯の芯が音程です。太さは声部の中で音量に合わせて連続して変わります。およそ −48 dB 以下は芯だけ、−12 dB 以上がいちばん広がります。大きさのグラフは直近 8 秒の有音を点で示し、新しい点ほど濃くします。
- 「グラフを消去」は画面上の点だけ消します。マイクは止めません。
- 「CSV を保存」は、いまメモリにある点を `pitch.csv` としてダウンロードします。列は `time_s,detector,pitch_hz,midi,note,confidence,voiced` です。先頭に UTF-8 BOM を付けています。MIDI と音名は、保存した瞬間の A4 で計算します。Basic Pitch の重音は、同じ時刻の音を 1 行ずつ書きます。録音を止めたときに端末へ残す CSV も、同じ列と同じ大きさのフィルタです。`time_s` だけは、その録音の開始からの秒になります。
- 「録音を開始」から「録音を停止」までの音を、16 bit モノラル PCM の WAV として、このブラウザの IndexedDB に保存します。止めたとき、その録音のピッチ CSV も同じデータベースへ残します。点は録音開始時のセッション時計以降だけを使い、グラフから落とす大きさのフィルタは CSV のダウンロードと同じです。マイクを開いているだけでは保存しません。録音を始めるときにマイクが止まっていれば、そのボタンがマイクも開きます。録音を止めてもマイクは開いたままです。録音中はマイクを止められません。一覧は `files`、音声は `blobs`、ピッチ CSV は `pitches` です。一覧を出すときに音声とピッチの中身は読みません。この変更より前の録音にはピッチが無く、空の CSV では埋めません。音は端末の中に残ります。48 kHz で 1 分あたり約 5.8 MB です。アプリ専用のサーバーへは送りません。
- 広い画面ではグラフの右に録音の一覧があります。狭い画面では一覧を畳み、下の一覧アイコンで右から開きます。行を押すとその録音を選び、下の前へ・次へでも隣へ移ります。「再生」でスピーカーへ出しながら同じ検出器で音程を描きます。再生を始めると、それまで画面にあった点は消え、時刻は録音の先頭に戻ります。一覧が画面より長いときは、その欄だけがスクロールします。「Google Drive に保存」は、選んだ録音の WAV とピッチ CSV を、サインインした利用者のマイドライブ直下へ `{名前}.wav` と `{名前}.csv` として追加でコピーします。端末内の録音は残ります。削除しても Drive 側は消しません。クライアント ID が無いときは送らず、「クライアント ID が設定されていません」と出します。ピッチが端末に無い録音も送りません。
- 「ダウンロード」は、選んだ録音を WAV、FLAC、MP3 のいずれかで保存します。WAV と FLAC は 16 bit のロスレスです。MP3 は 192 kbps です。FLAC は [libflacjs](https://github.com/mmig/libflac.js)（MIT、中身は BSD の libFLAC）、MP3 は [@breezystack/lamejs](https://github.com/shijinyu/lamejs)（LGPL-3.0 の LAME 移植）です。WAV はこのリポジトリで書いています。変換中も画面が止まらないよう、FLAC と MP3 は Worker で符号化します。
- 点は最大約 20 万件まで保持し、超えると古い方から削って約 18 万件に戻します。

## コードの分け方

画面は Feature-Sliced Design の層に分かれています。`src/pages/recorder` がヘッダー、ステージ、録音一覧、フッターを組み立て、操作は `src/features`、枠は `src/widgets`、セッションと描画は `src/entities`、ボタンやダイアログは `src/shared/ui` です。検出器は `src/audio` のままです。

ピッチの点、音量、追従の窓は React の state に載せず、`requestAnimationFrame` で描きます。ボタンは `useSessionSlice` で自分の項目だけを購読します。見た目だけの部品は Storybook に置き、ストーリーから `session.ts` を値として import しません。層の向きと、描画を React から離す理由は [architecture.md](architecture.md) の「画面の層」です。

## ディレクトリ

```text
mise.toml                 Node 22 と pnpm。使い方は docs/development.md
package.json              npm scripts と依存
package-lock.json         いまの依存を固定するロックファイル
.env.example              VITE_GOOGLE_CLIENT_ID の空の見本。値は書かない
vite.config.ts            @ エイリアス、開発サーバーのヘッダ、ONNX Runtime と FLAC wasm の配信
index.html                画面の起点。script は /src/app/main.tsx
components.json           shared/ui の置き場所。部品そのものは手で書いてある
.storybook/               部品の確認。アプリの配信ヘッダと ONNX 用プラグインは外す
public/capture-worklet.js マイク波形を 512 サンプルずつメインへ渡す
public/models/swift-f0.onnx
public/models/crepe-tiny.onnx
public/models/nmp.onnx
public/models/LICENSE-*.txt
src/app/main.tsx          React の起点。RecorderPage を描く
src/app/styles/index.css  Tailwind と @theme の色
src/pages/recorder/ui     一画面の組み立て
src/widgets               header、footer、stage、settings、library
src/features              microphone、record、playback、view、scale、pitch-axis、download、recording-library、metronome、drive
src/shared/ui             Button、IconButton、Dialog、Switch、Input、Label
src/shared/lib            cn と、録音の長さの表示
src/entities/session/model/session.ts       マイク、録音、再生、描画ループ、スナップショット
src/entities/session/model/use-session.ts   スナップショットの購読
src/entities/session/model/preferences.ts   設定の localStorage
src/entities/recording/model                IndexedDB の録音ファイルと、そのピッチ CSV
src/entities/pitch/model                    ピッチ、帯、大きさ、スケール、音程の範囲。描画は requestAnimationFrame
src/audio/pcm.ts          Float32 と 16 bit PCM
src/audio/wav.ts          WAV の読み書き
src/audio/encode.ts       FLAC と MP3
src/audio/encode.worker.ts 変換をメインスレッドの外で行う
src/audio/download.ts     形式を選んでファイルを作る
src/audio/engine.ts       マイク、保存した録音の再生、検出器の選択、時刻
src/audio/acf2.ts         ACF2+
src/audio/acf-basic.ts    ACF2+ の暫定点を Basic Pitch で置き換える
src/audio/mpm.ts          McLeod Pitch Method（pitchfinder）
src/audio/pyin.ts         pYIN（@audio/pitch-pyin）
src/audio/swiftf0.ts      SwiftF0 のストリーム制御（モデルは呼ばない）
src/audio/crepe.ts        Tiny-CREPE のフレームと復号
src/audio/basicpitch.ts   Basic Pitch の窓と単音・重音
src/audio/*-session.ts    推論を Worker へ渡す
src/audio/*.worker.ts     ONNX Runtime でモデルを実行
src/audio/resample.ts     16 kHz または 22050 Hz への変換
src/audio/notes.ts        Hz と MIDI、音名
src/onnxruntime-web-wasm.d.ts  wasm ビルドの型
```

`node_modules/` と `dist/` は生成物です。`public/ort/` は作りません。理由は [architecture.md](architecture.md) の「ONNX Runtime の置き場所」です。

## このアプリがやらないこと

MIDI ファイルの書き出しとピッチの平滑化は入っていません。Google へのログインは、選んだ録音をその利用者の Google Drive にコピーするときだけです。アプリ専用のサーバーは置きません。和音を別々の音として出すのは Basic Pitch の重音だけです。音程の CSV と音声は、このブラウザの IndexedDB に残ります。そこから WAV / FLAC / MP3 をダウンロードでき、選んだ録音の WAV とピッチ CSV を利用者の Google Drive へ追加でコピーできます。検出の上限は画面で変えられます。初期値は ACF2+ と MPM が 4500 Hz、pYIN が 2000 Hz、SwiftF0 が 2093.75 Hz、Tiny-CREPE が約 2005 Hz、Basic Pitch が約 4186 Hz です。下限は検出器ごとに固定で、画面からは変えません。
