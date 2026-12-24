# 🎵 KuroFufu — 初音未来 Fufu 桌宠

<p align="center">
  <strong>🇨🇳 简体中文</strong> &nbsp;|&nbsp;
  <a href="./README.en.md">🇺🇸 English</a> &nbsp;|&nbsp;
  <a href="./README.ja.md">🇯🇵 日本語</a>
</p>

<p align="center">
  <a href="https://github.com/hls333555/kurofufu/releases/latest"><img src="https://img.shields.io/badge/GitHub-Releases-59c6c1?style=flat-square&amp;logo=github" alt="KuroFufu Releases" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/Code-MIT-22c55e?style=flat-square" alt="MIT 代码许可" /></a>
  <img src="https://img.shields.io/badge/Build-Windows%20%7C%20macOS%20%7C%20Linux-818cf8?style=flat-square" alt="Windows、macOS、Linux 桌面构建目标" />
</p>

KuroFufu 是一款透明、可置顶的初音未来 Fufu 桌宠。它会跟随光标、打字、握鼠标，也会用两侧马尾帮忙拍键。桌面端使用 Tauri v2、Rust 和 Canvas 2D。

KuroFufu 是基于 KuroCat 持续开发的独立 fork。[KuroCat 原仓库](https://github.com/qianyiai/KuroCat)

[下载安装](https://github.com/hls333555/kurofufu/releases/latest) · [本地网页试玩](#playground)

## v1.8.3 重点更新

Codex 额度查询中断或受限时，Fufu 会保留上次查到的剩余额度。把鼠标移到变暗的额度条上，就能看到上次成功查询的时间。本版也修复了额度恢复动画漏播、会话完成提示误触发，以及 macOS 更新时桌宠跳闪的问题。

## AI 联动

**会话模式显示（仅 Codex）**。在「AI 联动模式」下开启「显示 AI 会话列表」，就能从置顶卡片和展开列表中区分 Ultra 和 Persistent。运行中的 Persistent 会话显示 ∞，同时开启 Fast 时变为蓝紫渐变。其他会话用蓝色闪电表示 Fast。已接入 Codex 的用户无需重新配置 Hook。

**AI 联动模式（测试版）**。在桌面设置中开启后，用「发给 AI 自动配置」接入 Codex，并在 Codex 中信任 Hook。Fufu 可显示多个会话的运行、完成和出错状态，单击可跳转到对应会话。任务进展会带动桌宠动作，可同步到 OBS，也可单独开启提示音。本版仅验证 Codex，其他 Agent 尚未测试。

**Codex 订阅额度**。接入 Codex 后，在 Fufu 头顶或「系统设置 → AI 联动模式 → 显示剩余额度」中点「允许查询」。Fufu 会显示订阅提供的 5 小时或每周剩余额度，悬停可查看重置倒计时。即使没有会话或关闭会话列表，额度条也能独立显示。额度不足和恢复时，Fufu 会给出相应反馈。

**查询与授权**。允许后，Fufu 通常每分钟将本机 Codex 的访问令牌和账号 ID 通过 HTTPS 发往 `chatgpt.com` 查询额度。授权在重启和切换账号后仍有效。关闭「显示剩余额度」即可撤销，若保存失败，请在重启前点「重试保存」。查询中断时，只要本机仍能确认是同一账号，Fufu 就会显示各周期上次查到的额度，直到查询恢复或对应周期重置。缓存只保留在内存中。API Key 模式下暂停查询，切回 ChatGPT 登录后按已有授权自动恢复。

[AI 联动接入说明](docs/ai-integration.md) · [v1.8.3 更新说明](.github/release-notes/v1.8.3.md)

<p align="center">
  <a href="docs/fufu-ai-integration-v1.8.webp"><img src="docs/fufu-ai-integration-v1.8.webp" width="420" alt="示例 Codex 会话驱动 Fufu 阅读、打字、运行命令和完成反馈" /></a>
</p>

<p align="center"><sub>用示例会话录制的 AI 联动演示。</sub></p>

## 🎬 动作演示

<p align="center">
  <a href="docs/fufu-demo-single-ponytail.webp"><img src="docs/fufu-demo-single-ponytail.webp" width="560" alt="初音未来 Fufu 待机、追踪光标、握鼠标打字、单侧马尾拍键、隐私捂眼和摸头反馈的实机动画" /></a>
</p>

<p align="center"><sub>v1.8.1 的 2D 动作演示，画面左侧的马尾按一次 N 键。</sub></p>

## 📥 下载与平台

安装包和版本说明见 [KuroFufu v1.8.3](https://github.com/hls333555/kurofufu/releases/tag/v1.8.3)。也可以按下文步骤从源码构建。

| 平台 | 当前发布工作流的产物 |
| --- | --- |
| Windows x64 | [Windows 安装程序](https://github.com/hls333555/kurofufu/releases/download/v1.8.3/KuroFufu-1.8.3-x64-setup.exe) |
| macOS Apple 芯片（macOS 11 及以上） | [Apple 芯片 DMG](https://github.com/hls333555/kurofufu/releases/download/v1.8.3/KuroFufu-v1.8.3-macos-arm64.dmg) · [应用归档](https://github.com/hls333555/kurofufu/releases/download/v1.8.3/KuroFufu-v1.8.3-macos-arm64.app.tar.gz) |
| Linux x86_64 与 ARM64 | [x86_64 .deb](https://github.com/hls333555/kurofufu/releases/download/v1.8.3/KuroFufu-v1.8.3-linux-amd64.deb) · [ARM64 .deb](https://github.com/hls333555/kurofufu/releases/download/v1.8.3/KuroFufu-v1.8.3-linux-arm64.deb)；可用的 AppImage 也列在版本页。全局监听优先走 X11，evdev 回退取决于设备读取权限。 |

macOS 全局键鼠联动需要在「系统设置 → 隐私与安全性」授予「辅助功能」和「输入监控」。覆盖安装临时签名的测试包后，macOS 可能要求重新授权。[桌面发布工作流](.github/workflows/release.yml)

## ✨ 核心特性

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/fufu-keyboard.webp" alt="65% 紧凑键盘面向 Fufu 与面向观众对照" />
      <br/><sub>65% 紧凑键盘的两种朝向</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/fufu-mouse.webp" alt="Fufu 握鼠标时左键与右键各自高亮" />
      <br/><sub>鼠标左键与右键的独立反馈</sub>
    </td>
  </tr>
</table>

- **键鼠联动**。双手随按键伸出和收回，触到键帽后高亮。按住鼠标时仍可打字，左右键、中键和滚轮各自反馈。可关闭键盘上方的悬浮气泡。
- **双马尾拍键**。两侧各负责半边键盘。支持智能、边缘、自定义和关闭。通过「系统设置 → 双马尾拍键模式」设置，也可以直接点选键帽；拍键有水滴和涟漪。马尾与手或鼠标重叠时会短暂淡变，触键时恢复不透明。
- **表情与待机**。跟随实际光标或最近操作的键鼠位置，待机时呼吸、眨眼和摆发。连续打字会由害羞转为开心，在头部连续来回移动光标会让 Fufu 抬手、闭眼笑并浮出粒子。在桌面端，视线跟着光标快速来回摆动一阵会触发眩晕表情。活动帧率上限有 60／30 FPS 两档，2D 清醒待机目标为 20 FPS。
- **星星眼与睡眠反馈**。已接入的 AI 会话完成时，Fufu 亮起灯泡并露出星星眼。无操作约 28 秒（网页版约 18 秒）后 Fufu 会打瞌睡，2D 深睡目标为 15 FPS。被敲键、点击或滚动吵醒，以及清醒时短时间内密集敲键，都会触发鼓腮和双马尾快甩。
- **键盘朝向**。默认是 65% 紧凑布局、面向 Fufu，也可切为面向观众。108 键渲染与旧配置兼容，界面里的 108 键切换按钮暂时禁用。
- **桌面控制**。透明区域点击穿透，可锁定穿透并用 Alt／Option 临时解锁。右键菜单或托盘提供置顶、开机自启和 20%–150% 缩放，Windows 和 macOS 可选择显示器。macOS 使用透明底的 Fufu 菜单栏图标。
- **双击启动应用**。在 Windows、macOS 和 Linux 的设置里绑定一个应用，双击 Fufu 的头部即可打开，应用图标会同时从头顶上浮并淡出。Windows 可以选择 `.exe` 或 `.lnk`，Linux 可以从已安装的桌面应用中选择。
- **密码隐私**。Windows 和 macOS 在检测到密码输入框时抑制按键转发，Fufu 双手遮眼，键盘显示遮罩并隐藏气泡。网页试玩可用隐私按钮或测试密码框体验。
- **OBS 透明直播源**。在设置里开启并复制地址，默认是 `http://127.0.0.1:27421/obs`。把地址加到 OBS 的「浏览器」来源即可，画面会同步键鼠和隐私状态。也可开启「仅 OBS 显示」来隐藏桌宠窗口。
- **更新与语言**。可从应用内检查当前 fork 的 GitHub Releases。发现可在应用内下载的新版时，点击「立即更新」或悬挂的接头，Fufu 会拉动数据线，用发夹显示进度。Windows 安装版和 macOS 支持应用内更新。Linux 可在应用内下载匹配的安装包，再手动安装。桌面界面有简体中文、繁體中文、英语、日语、韩语及跟随系统。

当前开放的外观是**初音未来 Fufu 2D**。大肥鱼保留在源码中作为动作基准，换肤与 3D 入口暂时关闭。

## 🛠️ 本地源码构建

桌面端需要相应平台的 Tauri 构建环境、Rust stable 和 Node.js。发布工作流使用 Node.js 22。

```bash
git clone https://github.com/hls333555/kurofufu.git
cd kurofufu
npm ci
npm run tauri:dev
npm run tauri:build
```

本地构建会自动回收闲置的编译缓存。用 `npm run cache:status` 查看占用，详见[本地构建缓存](docs/local-build-cache.md)。

配置目录为 Windows 的 `%APPDATA%\kuro-fufu-pet`、macOS 的 `~/Library/Application Support/kuro-fufu-pet`、Linux 的 `~/.config/kuro-fufu-pet`。兼容读取旧配置的 `tailKeyMode`、`tailKeyIds`，保存时使用新的双马尾字段。

<a name="playground"></a>

### 本地网页试玩

以下命令启动本地网页试玩。

```bash
npm run dev -- --config vite.web.config.ts
```

打开终端输出的 `/kurofufu/` 地址。静态站点用 `npm run build:web` 生成到 `dist-web/`。Android 目录目前可用 `npm run build:android-web` 构建 WebView 资源，原生 APK 入口仍待补齐。

<details>
  <summary>查看试玩界面</summary>

  <p align="center"><img src="docs/fufu-playground-v1.8.webp" width="580" alt="KuroFufu 1.8.1 本地网页试玩界面" /></p>

</details>

### 发布桌面版

在持有签名证书的 Mac 上登录 GitHub CLI。将版本号和 `.github/release-notes/vX.Y.Z.md` 提交到 GitHub 后，从对应提交运行发布脚本。将示例版本替换为要发布的版本。

```bash
scripts/release.sh vX.Y.Z
```

终端会显示各平台的构建任务、当前步骤和本机签名发布进度。无人值守时可加 `--background`，命令会打印日志路径，签名 Mac 需保持登录和联网。若已经取得 GitHub 构建编号，可附加输出中的 `--run-id` 参数续跑。

GitHub 构建三端并把 Windows、Linux 包加入 Release 草稿。脚本只下载 macOS `.app`，使用仓库旁的 `.kurofufu-signing` 目录中已有的证书签名，核对 DMG 和 `.app.tar.gz` 后上传。附件及校验和齐全才公开 Release。证书在其他位置时设置 `KUROFUFU_SIGNING_DIR`。 [本机签名脚本](scripts/macos-codesign.sh) · [发布工作流](.github/workflows/release.yml)

## 📈 版本与项目进展

当前源码版本为 **1.8.3**。版本发布和功能变动见 [Releases](https://github.com/hls333555/kurofufu/releases) 与 [提交历史](https://github.com/hls333555/kurofufu/commits/main/)。

## ☕ 反馈与支持

欢迎通过 [Pull Requests](https://github.com/hls333555/kurofufu/pulls) 提交改进。修复问题时请附上复现步骤、系统版本和截图。喜欢这个项目也可以在 [GitHub](https://github.com/hls333555/kurofufu) 点一颗 Star。

## 📄 开源协议与致谢

感谢 KuroCat 原作者 qianyiai 和所有贡献者，为桌宠动画、键鼠联动和跨平台支持打下基础。[原作者主页](https://github.com/qianyiai)

程序代码以 [MIT License](LICENSE) 开源。桌面安装包内附原版 MIT 正文和第三方声明。

初音未来 Fufu 为非官方二创。角色及大肥鱼素材的署名、来源与各自许可见[第三方声明](THIRD-PARTY-NOTICES.md)。
