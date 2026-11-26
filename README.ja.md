# 🎵 KuroFufu — 初音ミク Fufu デスクトップペット

<p align="center">
  <a href="./README.md">🇨🇳 简体中文</a> &nbsp;|&nbsp;
  <a href="./README.en.md">🇺🇸 English</a> &nbsp;|&nbsp;
  <strong>🇯🇵 日本語</strong>
</p>

<p align="center">
  <a href="https://github.com/hls333555/kurofufu/releases"><img src="https://img.shields.io/badge/GitHub-Releases-59c6c1?style=flat-square&amp;logo=github" alt="KuroFufu Releases" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/Code-MIT-22c55e?style=flat-square" alt="ソフトウェアの MIT ライセンス" /></a>
  <img src="https://img.shields.io/badge/Build-Windows%20%7C%20macOS%20%7C%20Linux-818cf8?style=flat-square" alt="デスクトップのビルド対象。Windows、macOS、Linux" />
</p>

KuroFufu は、初音ミク Fufu が登場する背景透過のデスクトップペットです。最前面に表示でき、カーソルを目で追ったり、マウスやキーボードを操作したり、ツインテールでキーをたたいたりします。デスクトップ版は Tauri v2、Rust、Canvas 2D で作られています。

[ダウンロード](https://github.com/hls333555/kurofufu/releases) · [ブラウザ体験版をローカルで起動](#playground)

## 🎬 アニメーションデモ

<p align="center">
  <a href="docs/fufu-demo.webp"><img src="docs/fufu-demo.webp" width="560" alt="初音ミク Fufu の待機、視線追従、マウスを持ちながらのタイピング、ツインテールでの打鍵、プライバシーモードの目隠し" /></a>
</p>

<p align="center"><sub>v1.0.0 の 2D 版で収録。片側と両側のツインテール打鍵、マウス操作、プライバシーモードを確認できます。</sub></p>

## 📥 ダウンロードと対応環境

インストーラーとリリースノートは [KuroFufu Releases](https://github.com/hls333555/kurofufu/releases) に掲載されます。下記の手順でソースからビルドすることもできます。

| プラットフォーム | 現行リリースワークフローの成果物 |
| --- | --- |
| Windows x64 | NSIS インストーラー `KuroFufu-*-x64-setup.exe` |
| macOS Apple シリコン／Intel | Universal 版の `.dmg` と `.app.tar.gz`。手元で検証したビルドは Apple シリコン版です。 |
| Linux x86_64／ARM64 | `.deb` と、ビルドできた場合の `.AppImage`。グローバル入力は X11 を優先し、evdev への切り替えには入力デバイスの読み取り権限が必要です。 |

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
- **ツインテールで打鍵**。左右それぞれがキーボードの半分を担当します。「キーボード · OBS · システム」でスマート、外側、カスタム、オフを切り替えられます。カスタムではキーキャップを直接選べます。打鍵時にはしずくと波紋が出ます。髪が手やマウスに重なる部分は短時間だけ半透明になり、キーに触れると不透明に戻ります。
- **表情と待機モーション**。カーソルや直前のキー・マウス操作を目で追います。待機中は呼吸、まばたき、髪の揺れがあります。入力を続けると照れ顔から笑顔に変わり、頭をなでると手を上げて目を閉じ、ハートやしずくが浮かびます。操作中のフレームレート上限は 60／30 FPS、通常の待機時は 30 FPS が目安です。
- **キーボードの向き**。既定は Fufu に向けた 65% コンパクト配列で、視聴者向きにも切り替えられます。既存の 108 キー設定は読み込めます。現在、画面の 108 キー切り替えボタンは無効です。
- **デスクトップ操作**。透明部分はクリックを透過します。クリック透過をロックし、Alt または Option で一時解除できます。メニューやトレイから最前面表示、自動起動、20%–150% の拡縮を設定できます。Windows と macOS ではディスプレイを選択でき、macOS のメニューバーには背景透過の Fufu アイコンが表示されます。
- **パスワード保護**。Windows と macOS でパスワード欄を検出するとキーの転送を抑制し、Fufu が目を覆ってキーボードをマスクします。ブラウザ体験版ではボタンまたはテスト用のパスワード欄で確認できます。
- **OBS 透過ソース**。設定から有効にして URL をコピーします。既定の `http://127.0.0.1:27421/obs` を OBS の「ブラウザ」ソースに追加すると、キー操作、マウス操作、パスワード保護の状態が反映されます。「OBS のみ表示」でデスクトップ上のウィンドウを隠せます。
- **更新と言語**。このフォークの GitHub Releases を確認できます。Windows インストーラー版と macOS 版はアプリ内更新に対応し、Linux ではブラウザでダウンロード先を開きます。デスクトップ版は日本語、英語、簡体字中国語、繁体字中国語、韓国語、システム言語に対応します。

現在利用できる外観は **初音ミク Fufu の 2D 表示**です。大肥魚（BigFish）は動作の参照用としてソースに含まれています。スキン切り替えと 3D は一時停止中です。

## 🤖 MCP 連携ガイド

MCP の設定ボタンは非表示です。既存のクライアントは Stdio で接続できます。デスクトップ版を起動して MCP が有効な場合は、ローカル HTTP も利用できます。サーバー名は `kurofufu` です。ローカル HTTP は既定で有効です。Stdio だけを使う場合は `settings.json` の `mcpEnabled` を `false` に設定できます。

### 方法 A · Stdio

macOS で「アプリケーション」にインストールした場合の例です。Windows では実際の `KuroFufu.exe` のパスを指定してください。

```json
{
  "mcpServers": {
    "kurofufu": {
      "command": "/Applications/KuroFufu.app/Contents/MacOS/KuroFufu",
      "args": ["--mcp"]
    }
  }
}
```

### 方法 B · ローカル HTTP

```json
{
  "mcpServers": {
    "kurofufu": {
      "url": "http://127.0.0.1:27420/mcp"
    }
  }
}
```

| ツール | 現在できること |
| --- | --- |
| `get_settings` / `update_settings` | 拡縮、吹き出し、最前面、クリック透過、キーボードの向き、`twinTailKeyMode`、`twinTailKeyIds` の読み取りと保存。 |
| `list_fufus` / `get_fufu_schema` | 内蔵・カスタムの外観データと既存の外観設定形式の確認。 |
| `upsert_fufu` / `delete_fufu` | カスタム外観データの保存と削除。現在のデスクトップ表示は Fufu 2D に固定されています。 |

設定の保存先は Windows では `%APPDATA%\kuro-fufu-pet`、macOS では `~/Library/Application Support/kuro-fufu-pet`、Linux では `~/.config/kuro-fufu-pet` です。旧設定の `tailKeyMode` と `tailKeyIds` も読み込めます。保存時はツインテール用の新しい項目名になります。

## 🛠️ ソースからビルド

各プラットフォーム向けの Tauri ビルド環境、Rust stable、Node.js が必要です。リリースワークフローは Node.js 22 を使用します。

```bash
git clone https://github.com/hls333555/kurofufu.git
cd kurofufu
npm ci
npm run tauri:dev
npm run tauri:build
```

<a name="playground"></a>

### ローカルのブラウザ体験版

ブラウザ体験版をローカルで起動するには次を実行します。

```bash
npm run dev -- --config vite.web.config.ts
```

端末に表示された `/kurofufu/` の URL を開きます。`npm run build:web` で静的サイトを `dist-web/` に生成できます。Android の WebView 用素材は `npm run build:android-web` で生成できます。ネイティブ APK の起動に必要なクラスは整備中です。

<details>
  <summary>ブラウザ体験版の画面を見る</summary>

  <p align="center"><img src="docs/fufu-playground.webp" width="580" alt="KuroFufu 1.0.0 のローカルブラウザ体験版" /></p>

</details>

### macOS リリース署名

ワークフローは Universal 版をビルドし、DMG と `.app.tar.gz` 内の署名を検証します。メンテナーは [macOS 署名スクリプト](scripts/macos-codesign.sh) でリポジトリ外に証明書を生成し、P12 の Base64 データとパスワードをそれぞれ `MACOS_SIGNING_CERT_P12_BASE64`、`MACOS_SIGNING_CERT_PASSWORD` に登録できます。未設定の場合はアドホック署名を使用します。Apple の公証は別途必要です。

```bash
scripts/macos-codesign.sh create-cert /path/outside/repo/kurofufu-signing
gh secret set MACOS_SIGNING_CERT_P12_BASE64 < /path/outside/repo/kurofufu-signing/kurofufu-signing.p12.base64
gh secret set MACOS_SIGNING_CERT_PASSWORD < /path/outside/repo/kurofufu-signing/kurofufu-signing.password
```

## 📈 リリースと開発状況

現在のソースバージョンは **1.0.0** です。[Releases](https://github.com/hls333555/kurofufu/releases) と[コミット履歴](https://github.com/hls333555/kurofufu/commits/main/)から変更を確認できます。

## ☕ フィードバックと応援

改善は [Pull Requests](https://github.com/hls333555/kurofufu/pulls) で受け付けています。不具合の修正には OS、再現手順、スクリーンショットを添えてください。気に入ったら [GitHub](https://github.com/hls333555/kurofufu) のスターでも応援できます。

## 📄 ライセンスと謝辞

上流プロジェクト · [KuroCat](https://github.com/qianyiai/kurocat)

ソフトウェアのコードは [MIT License](LICENSE) です。デスクトップ版には上流の MIT ライセンス全文と第三者ライセンス情報が同梱されます。

初音ミク Fufu は非公式の二次創作です。初音ミクと大肥魚のクレジット、素材の出典、利用条件は[第三者ライセンス情報](THIRD-PARTY-NOTICES.md)をご覧ください。
