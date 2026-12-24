# 🎵 KuroFufu — 初音ミク Fufu デスクトップペット

<p align="center">
  <a href="./README.md">🇨🇳 简体中文</a> &nbsp;|&nbsp;
  <a href="./README.en.md">🇺🇸 English</a> &nbsp;|&nbsp;
  <strong>🇯🇵 日本語</strong>
</p>

<p align="center">
  <a href="https://github.com/hls333555/kurofufu/releases/latest"><img src="https://img.shields.io/badge/GitHub-Releases-59c6c1?style=flat-square&amp;logo=github" alt="KuroFufu Releases" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/Code-MIT-22c55e?style=flat-square" alt="ソフトウェアの MIT ライセンス" /></a>
  <img src="https://img.shields.io/badge/Build-Windows%20%7C%20macOS%20%7C%20Linux-818cf8?style=flat-square" alt="デスクトップのビルド対象。Windows、macOS、Linux" />
</p>

KuroFufu は、初音ミク Fufu が登場する背景透過のデスクトップペットです。最前面に表示でき、カーソルを目で追ったり、マウスやキーボードを操作したり、ツインテールでキーをたたいたりします。デスクトップ版は Tauri v2、Rust、Canvas 2D で作られています。

KuroFufu は KuroCat をフォークし、独自に開発を続けているプロジェクトです。[KuroCat の元リポジトリ](https://github.com/qianyiai/KuroCat)

[ダウンロード](https://github.com/hls333555/kurofufu/releases/latest) · [ブラウザ体験版をローカルで起動](#playground)

## v1.8.3 の主な変更

Codex の利用枠を取得できないときや、照会回数が制限されたときも、前回の残量を表示します。少し暗くなったバーにカーソルを合わせると、最終取得日時を確認できます。利用枠の回復時にアニメーションが再生されない問題、セッション完了の誤通知、macOS で更新時に Fufu が上下にちらつく問題も修正しました。

## AI 連携

**セッションのモード表示（Codex のみ）**。「AI 連携モード」でセッション一覧を表示すると、先頭のカードと展開した一覧で Ultra と Persistent を見分けられます。実行中の Persistent セッションには ∞ が表示され、Fast も有効な場合は青と紫のグラデーションに変わります。それ以外のセッションでは青い稲妻が Fast を示します。既存の Codex フックを設定し直す必要はありません。

**AI 連携モード（ベータ版）**。デスクトップ設定で有効にし、「AI に設定を任せる」で Codex に接続したら、Codex でフックを信頼してください。実行中・完了・エラーのセッションを一覧で確認し、クリックで該当のセッションを開けます。Fufu はタスクの進捗に合わせて反応し、アニメーションを OBS に表示できます。通知音も設定できます。今回の動作確認は Codex のみです。

**Codex の利用枠**。Codex と接続したら、Fufu の頭上または「システム設定 → AI 連携モード → 残りの利用枠を表示」で「許可する」を選びます。契約に応じて 5 時間枠や週間枠の残量を表示します。カーソルを合わせるとリセットまでの時間を確認できます。セッション一覧が空のときや非表示のときも残量バーが表示され、残量の低下や回復に合わせて Fufu が反応します。

**照会の許可**。許可すると、通常は毎分、この端末の Codex アクセストークンとアカウント ID を HTTPS で `chatgpt.com` に送信します。再起動やアカウントの切り替え後も許可は有効です。「残りの利用枠を表示」をオフにすると許可を取り消せます。取り消しを保存できなかった場合は、再起動前に「再保存」を選んでください。通信が途切れても、同じアカウントでログインしていることを端末で確認できる間は、照会が再開するか各利用枠がリセットされるまで前回の残量を表示します。取得した残量はメモリ内にのみ保持します。API キーの使用中は照会を停止し、許可が有効な場合は ChatGPT で再ログインすると自動で再開します。

[AI 連携の接続ガイド](docs/ai-integration.md) · [v1.8.3 リリースノート](.github/release-notes/v1.8.3.md)

<p align="center">
  <a href="docs/fufu-ai-integration-v1.8.webp"><img src="docs/fufu-ai-integration-v1.8.webp" width="420" alt="Codex のサンプルセッションに合わせて Fufu が読み取り、入力、コマンド実行、完了の動きを見せる AI 連携デモ" /></a>
</p>

<p align="center"><sub>サンプルセッションで収録した AI 連携デモ。</sub></p>

## 🎬 アニメーションデモ

<p align="center">
  <a href="docs/fufu-demo-single-ponytail.webp"><img src="docs/fufu-demo-single-ponytail.webp" width="560" alt="初音ミク Fufu の待機、視線追従、マウスを持ちながらのタイピング、片側のツインテールでの打鍵、プライバシーモードの目隠し、なでたときの反応" /></a>
</p>

<p align="center"><sub>v1.8.1 の 2D デモです。画面左側のツインテールが N キーを1回押します。</sub></p>

## 📥 ダウンロードと対応環境

インストーラーとリリースノートは [KuroFufu v1.8.3](https://github.com/hls333555/kurofufu/releases/tag/v1.8.3) に掲載されます。下記の手順でソースからビルドすることもできます。

| プラットフォーム | 現行リリースワークフローの成果物 |
| --- | --- |
| Windows x64 | [Windows インストーラー](https://github.com/hls333555/kurofufu/releases/download/v1.8.3/KuroFufu-1.8.3-x64-setup.exe) |
| macOS Apple シリコン（macOS 11 以降） | [Apple シリコン用 DMG](https://github.com/hls333555/kurofufu/releases/download/v1.8.3/KuroFufu-v1.8.3-macos-arm64.dmg) · [アプリアーカイブ](https://github.com/hls333555/kurofufu/releases/download/v1.8.3/KuroFufu-v1.8.3-macos-arm64.app.tar.gz) |
| Linux x86_64／ARM64 | [x86_64 .deb](https://github.com/hls333555/kurofufu/releases/download/v1.8.3/KuroFufu-v1.8.3-linux-amd64.deb) · [ARM64 .deb](https://github.com/hls333555/kurofufu/releases/download/v1.8.3/KuroFufu-v1.8.3-linux-arm64.deb)。利用可能な AppImage はリリースページに掲載されます。グローバル入力は X11 が優先され、evdev の利用には入力デバイスの読み取り権限が必要です。 |

macOS でキーボードとマウスに反応させるには「システム設定 → プライバシーとセキュリティ」で「アクセシビリティ」と「入力監視」を許可してください。アドホック署名のテスト版を上書きすると、再度許可を求められることがあります。[デスクトップ版のリリースワークフロー](.github/workflows/release.yml)

## ✨ 主な機能

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/fufu-keyboard.webp" alt="65% コンパクトキーボードの Fufu 向きと視聴者向き" />
      <br/><sub>65% コンパクトキーボードの 2 つの向き</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/fufu-mouse.webp" alt="マウスを持つ Fufu と左右ボタンそれぞれのハイライト" />
      <br/><sub>左クリックと右クリックの個別表示</sub>
    </td>
  </tr>
</table>

- **キーボードとマウス**。Fufu が手を伸ばしてキーに触れると、そのキーが光ります。マウスを持ちながら入力できます。左右ボタン、中ボタン、ホイールにそれぞれ反応し、キーの吹き出し表示も切り替えられます。
- **ツインテールで打鍵**。左右それぞれがキーボードの半分を担当します。「システム設定」でスマート、外側、カスタム、オフを切り替えられます。カスタムではキーキャップを直接選べます。打鍵時にはしずくと波紋が出ます。髪が手やマウスに重なる部分は短時間だけ半透明になり、キーに触れると不透明に戻ります。
- **表情と待機モーション**。カーソルや直前のキー・マウス操作を目で追います。待機中は呼吸、まばたき、髪の揺れがあります。入力を続けると照れ顔から笑顔に変わり、頭の上でカーソルを繰り返し往復させると、手を上げて目を閉じ、ハートやしずくが浮かびます。デスクトップ版では、すばやく往復するカーソルをしばらく目で追うと、目を回した表情になります。操作中のフレームレート上限は 60／30 FPS、2D の通常待機時は 20 FPS が目安です。
- **星目と居眠り**。連携中の AI セッションが完了すると、電球が光り、Fufu が星目になります。約28秒（ブラウザ体験版では約18秒）操作しないとうたた寝し、2D の熟睡時は 15 FPS を目安に描画します。キー入力、クリック、スクロールで起こしたり、起きているときにキーを連打したりすると、頬を膨らませてツインテールを振ります。
- **キーボードの向き**。既定は Fufu に向けた 65% コンパクト配列で、視聴者向きにも切り替えられます。既存の 108 キー設定は読み込めます。現在、画面の 108 キー切り替えボタンは無効です。
- **デスクトップ操作**。透明部分はクリックを透過します。クリック透過をロックし、Alt または Option で一時解除できます。メニューやトレイから最前面表示、自動起動、20%–150% の拡縮を設定できます。Windows と macOS ではディスプレイを選択でき、macOS のメニューバーには背景透過の Fufu アイコンが表示されます。
- **ダブルクリックでアプリを起動**。Windows、macOS、Linux で、設定からアプリを選び、Fufu の頭をダブルクリックすると起動します。アプリのアイコンが頭上に浮かんで消えます。Windows では `.exe` または `.lnk` ファイル、Linux ではインストール済みのデスクトップアプリを選べます。
- **パスワード保護**。Windows と macOS でパスワード欄を検出するとキーの転送を抑制し、Fufu が目を覆ってキーボードをマスクします。ブラウザ体験版ではボタンまたはテスト用のパスワード欄で確認できます。
- **OBS 透過ソース**。設定から有効にして URL をコピーします。既定の `http://127.0.0.1:27421/obs` を OBS の「ブラウザ」ソースに追加すると、キー操作、マウス操作、パスワード保護の状態が反映されます。「OBS のみ表示」でデスクトップ上のウィンドウを隠せます。
- **更新と言語**。このフォークの GitHub Releases を確認できます。アプリ内でダウンロードできる更新がある場合は、更新ボタンか垂れ下がったコネクターをクリックしてください。Fufu がケーブルを引っ張り、ヘアクリップに進捗を表示します。Windows インストーラー版と macOS 版はアプリ内更新に対応します。Linux は対応するパッケージをアプリ内でダウンロードし、手動でインストールできます。デスクトップ版は日本語、英語、簡体字中国語、繁体字中国語、韓国語、システム言語に対応します。

現在利用できる外観は **初音ミク Fufu の 2D 表示**です。大肥魚（BigFish）は動作の参照用としてソースに含まれています。スキン切り替えと 3D は一時停止中です。

## 🛠️ ソースからビルド

各プラットフォーム向けの Tauri ビルド環境、Rust stable、Node.js が必要です。リリースワークフローは Node.js 22 を使用します。

```bash
git clone https://github.com/hls333555/kurofufu.git
cd kurofufu
npm ci
npm run tauri:dev
npm run tauri:build
```

ローカルビルドでは、使われていないキャッシュを自動で削除します。使用量は `npm run cache:status` で確認できます。詳しくは[ビルドキャッシュの管理（中国語）](docs/local-build-cache.md)をご覧ください。

設定の保存先は Windows では `%APPDATA%\kuro-fufu-pet`、macOS では `~/Library/Application Support/kuro-fufu-pet`、Linux では `~/.config/kuro-fufu-pet` です。旧設定の `tailKeyMode` と `tailKeyIds` も読み込めます。保存時はツインテール用の新しい項目名になります。

<a name="playground"></a>

### ローカルのブラウザ体験版

ブラウザ体験版をローカルで起動するには次を実行します。

```bash
npm run dev -- --config vite.web.config.ts
```

端末に表示された `/kurofufu/` の URL を開きます。`npm run build:web` で静的サイトを `dist-web/` に生成できます。Android の WebView 用素材は `npm run build:android-web` で生成できます。ネイティブ APK の起動に必要なクラスは整備中です。

<details>
  <summary>ブラウザ体験版の画面を見る</summary>

  <p align="center"><img src="docs/fufu-playground-v1.8.webp" width="580" alt="KuroFufu 1.8.1 のローカルブラウザ体験版" /></p>

</details>

### デスクトップ版の公開

署名証明書がある Mac で GitHub CLI にログインします。バージョンの変更と `.github/release-notes/vX.Y.Z.md` をコミットしてプッシュし、そのコミットから実際のバージョンを指定してスクリプトを実行します。

```bash
scripts/release.sh vX.Y.Z
```

ターミナルに各プラットフォームのビルドジョブと実行中のステップ、手元の Mac での署名と公開の進捗が表示されます。無人で実行する場合は `--background` を追加すると、ログのパスが表示されます。署名に使う Mac はログイン状態とネット接続を維持してください。ビルド ID の発行後は、出力に表示された `--run-id` 引数を追加して再開できます。

GitHub が 3 プラットフォームをビルドし、Windows と Linux のパッケージをリリースの下書きに追加します。スクリプトは macOS の `.app` をダウンロードし、リポジトリの隣にある `.kurofufu-signing` 内の既存証明書で署名します。DMG と `.app.tar.gz` を検証してアップロードし、必須ファイルとチェックサムを確認してから公開します。証明書が別の場所にある場合は `KUROFUFU_SIGNING_DIR` を設定します。 [ローカル署名スクリプト](scripts/macos-codesign.sh) · [リリースワークフロー](.github/workflows/release.yml)

## 📈 リリースと開発状況

現在のソースバージョンは **1.8.3** です。[Releases](https://github.com/hls333555/kurofufu/releases) と[コミット履歴](https://github.com/hls333555/kurofufu/commits/main/)から変更を確認できます。

## ☕ フィードバックと応援

改善は [Pull Requests](https://github.com/hls333555/kurofufu/pulls) で受け付けています。不具合の修正には OS、再現手順、スクリーンショットを添えてください。気に入ったら [GitHub](https://github.com/hls333555/kurofufu) のスターでも応援できます。

## 📄 ライセンスと謝辞

デスクトップペットのアニメーション、キーボードやマウスとの連動、マルチプラットフォーム対応の基盤を築いてくださった KuroCat の原作者 qianyiai さんと、すべてのコントリビューターに感謝します。[原作者の GitHub プロフィール](https://github.com/qianyiai)

ソフトウェアのコードは [MIT License](LICENSE) です。デスクトップ版には上流の MIT ライセンス全文と第三者ライセンス情報が同梱されます。

初音ミク Fufu は非公式の二次創作です。初音ミクと大肥魚のクレジット、素材の出典、利用条件は[第三者ライセンス情報](THIRD-PARTY-NOTICES.md)をご覧ください。
