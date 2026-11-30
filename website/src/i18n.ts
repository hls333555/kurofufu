import type { TwinTailKeyMode } from '../../src/fufuEngine';
import { mcp as mcpAvailable } from '../../src/features.json';

export type Locale = 'zh' | 'en' | 'ja';

export const LANG_STORAGE_KEY = 'qianyi_lang';

export function normalizeLocale(raw: string | null | undefined): Locale | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (v === 'zh' || v.startsWith('zh-')) return 'zh';
  if (v === 'en' || v.startsWith('en-')) return 'en';
  if (v === 'ja' || v === 'jp' || v.startsWith('ja-')) return 'ja';
  return null;
}

export function detectInitialLocale(): Locale {
  try {
    const param = new URLSearchParams(window.location.search).get('lang');
    const fromQuery = normalizeLocale(param);
    if (fromQuery) {
      localStorage.setItem(LANG_STORAGE_KEY, fromQuery);
      return fromQuery;
    }
    const saved = normalizeLocale(localStorage.getItem(LANG_STORAGE_KEY));
    if (saved) return saved;
  } catch {
    // Ignore storage/URL access errors in restricted contexts
  }
  const nav = normalizeLocale(navigator.language);
  return nav ?? 'en';
}

export function persistLocale(locale: Locale): void {
  try {
    localStorage.setItem(LANG_STORAGE_KEY, locale);
    const url = new URL(window.location.href);
    if (url.searchParams.has('lang')) {
      url.searchParams.set('lang', locale);
      window.history.replaceState(null, '', url.toString());
    }
  } catch {
    // Ignore restricted history/storage environments
  }
}

export interface KuroFufuI18nBundle {
  htmlLang: string;
  docTitle: string;
  metaDesc: string;
  text: Record<string, string>;
  html: Record<string, string>;
  placeholders: Record<string, string>;
  titles: Record<string, string>;
  ariaLabels: Record<string, string>;
  alts: Record<string, string>;
  downloads: Record<string, string>;
  prompts: Record<string, string>;
  skins: Record<string, string>;
  twinTailModeShort: Record<TwinTailKeyMode, string>;
  mcpSnippets?: Record<'win' | 'mac' | 'http', { raw: string; html: string }>;
  fmt: {
    latestVersion: (tag: string) => string;
    heroDownloadWin: (size: string) => string;
    heroDownloadMac: (size: string) => string;
    layout: (id: '65' | '108') => string;
    orient: (o: 'fufu' | 'viewer') => string;
    twinTailPickerBtn: (open: boolean, count: number) => string;
    twinTailPickerTitleDefault: (count: number) => string;
    twinTailKeyAdded: (key: string, count: number) => string;
    twinTailKeyRemoved: (key: string, count: number) => string;
    twinTailPresetApplied: (preset: 'office' | 'rightFn' | 'edgeMods', count: number) => string;
    twinTailCleared: () => string;
    autoDemoBtn: (running: boolean) => string;
    privacyBtn: (active: boolean) => string;
    copied: () => string;
    copyConfig: () => string;
    copyCmd: () => string;
    copyShort: () => string;
    totalDownloads: (count: string) => string;
    statsUpdated: (timePart: string) => string;
  };
}

export const KUROFUFU_I18N: Record<Locale, KuroFufuI18nBundle> = {
  zh: {
    htmlLang: 'zh-CN',
    docTitle: mcpAvailable
      ? 'KuroFufu · 免费开源初音未来 Fufu 桌宠（Win/Mac/Linux/Android · OBS · AI 定制皮肤）— 谦一'
      : 'KuroFufu · 免费开源初音未来 Fufu 桌宠（Win/Mac/Linux/Android · OBS）— 谦一',
    metaDesc:
      'KuroFufu 是一款免费开源、轻量透明置顶的桌面打字宠物（Desktop Typing Fufu / Bongo Cat 开源替代），支持 Windows 11/10/7、macOS、Linux 与 Android。内置初音未来 Fufu 2D，支持自定义双马尾拍键、OBS 原生透明直播源、输密码自动闭眼防偷窥。',
    text: {
      'nav.back': '← 谦一',
      'nav.playground': '在线试玩',
      'nav.demo': 'Fufu 实录',
      'feat.demoTitle': '初音未来 Fufu 动作实录',
      'feat.demoBody': '看看 Fufu 如何追踪光标、同时用鼠标和键盘、用一侧马尾按一次键，在密码状态遮眼，以及被摸头时的笑脸。',
      'feat.demoAlt': '初音未来 Fufu 的 2D 动作实录',
      'feat.kbTitle': '65% 紧凑键盘，两种朝向',
      'feat.kbDescription': '让键盘面向 Fufu，或切成面向观众的正向键帽。鼠标按键也会随朝向翻转。',
      'feat.mouseTitle': '左右键独立反馈',
      'feat.mouseDescription': '左键亮初音青，右键亮珊瑚橙。手部随按键平滑移动，中键和滚轮也各有反馈。',
      'feat.kbImgAlt': 'Fufu 的 65% 键盘朝向对照',
      'feat.mouseImgAlt': 'Fufu 握鼠标时的左键与右键高亮',
      'nav.download': '立即下载',
      'nav.features': '核心特性',
      ...(mcpAvailable ? { 'nav.mcp': 'AI 定制皮肤' } : {}),
      'hero.eyebrow': 'Windows · macOS · Linux · Open Source',
      'hero.allPlatforms': '全部平台与版本',
      'hero.ghSource': 'GitHub 源码 ›',
      'hero.spec1Lbl': '原生桌面应用',
      ...(mcpAvailable ? { 'hero.spec2Val': '7 款 + MCP' } : {}),
      'hero.spec2Lbl': '初音未来 Fufu 2D',
      'hero.spec3Val': 'Win / Mac / Linux',
      'hero.spec3Lbl': 'Windows · macOS · Linux',
      'pg.title': '实时网页引擎 · 直接敲键盘或摸 Fufu 的头',
      'pg.mode3d': '✨ 3D 立体',
      'pg.mode2d': '🎨 2D 经典',
      'pg.bgDark': '深色桌布',
      'pg.bgLight': '浅色桌布',
      'pg.hintKey': '⌨️ 敲键盘',
      'pg.hintMouse': '🖱️ 点左/右键',
      'pg.hintPet': '🤚 来回摸 Fufu 的头',
      'pg.done': '完成',
      'pg.presetOffice': '回车空格',
      'pg.presetRightFn': '方向/小键盘',
      'pg.presetEdgeMods': '外侧功能键',
      'pg.presetClear': '清空',
      'pg.lblSkin': '切换皮肤',
      'pg.layout65': '65% 紧凑',
      'pg.layout108': '108 全尺寸',
      'pg.orientFufu': '面向 Fufu',
      'pg.orientViewer': '面向观众',
      'pg.btnMouse': '🖱️ 左右键',
      'pg.btnCurious': '🤩 星星眼',
      'pg.btnCross': '💢 生气演示',
      'pg.btnSleep': '💤 打瞌睡',
      'pg.btnBubbles': '💬 气泡',
      'pg.btnHeadphones': '🎧 电竞耳机',
      'pg.btnOrbit': '🔄 360° 旋转',
      'pg.lblCollar': '3D 项圈',
      'pg.collarNone': '无',
      'pg.collarRed': '🔴 红',
      'pg.collarBlue': '🔵 蓝',
      'pg.collarPink': '🩷 粉',
      'pg.collarGreen': '🟢 绿',
      'pg.lblTwinTail': '双马尾拍键',
      'pg.twinTailSmart': '智能第三只手',
      'pg.twinTailCustom': '自定义',
      'pg.twinTailEdge': '两侧边缘',
      'pg.twinTailOff': '仅摆动',
      'pg.lblPwd': '密码测试',
      'pg.lblScale': '无级缩放',
      'dl.eyebrow': 'GitHub Releases',
      'dl.title': '免费下载，3 秒住进你的桌面',
      'dl.winName': 'Windows 65% 经典安装版',
      'dl.winSub': 'Windows 10 / 11 (x64)',
      'dl.winTag': '推荐',
      'dl.primaryBtn': '高速直链下载',
      'dl.ghBtn': 'GitHub 官方源 ›',
      'dl.macName': 'macOS Apple 芯片版',
      'dl.macSub': 'macOS 11 及以上 · ARM64 DMG',
      'dl.tipWinTitle': '🛡️ Windows 浏览器提示「通常不会下载 .exe / 保护你的电脑」怎么办？',
      'dl.tipMacTitle': '🍎 macOS 首次打开说明（仅需一次 · 无需开着终端）',
      'dl.copyCmd': '复制命令',
      'dl.tipWv2Title': '🪟 Windows 提示「Could not find the WebView2 Runtime」怎么办？',
      'dl.tipWv2Btn': '下载微软 WebView2 运行环境 ›',
      'dl.linuxTitle': '🐧 Linux / Ubuntu 22.04+ / 银河麒麟 V11+ / 优麒麟（x86_64 & ARM64）',
      'dl.linuxX64Deb': 'x86_64 .deb',
      'dl.linuxArmDeb': 'ARM64 .deb',
      'dl.linuxX64AppImage': 'x86_64 AppImage',
      'dl.linuxArmAppImage': 'ARM64 AppImage',
      'dl.tipGameTitle': '🎮 游戏全屏 / OBS 直播怎么显示 Fufu？（含反作弊安全提示）',
      'feat.title': '把桌宠，做到强迫症级别的丝滑',
      'bento.1Title': '双标签免滚动菜单 & 记忆穿透',
      'bento.1Body': '右键浮窗拆分为「外观与互动 / 键盘·OBS·系统」双标签一屏看完，20%–150% 无级缩放不裁切；重启自动记住鼠标穿透锁定并带启动一键解锁防误锁。',
      'bento.2Title': '摸头互动',
      'bento.2Body': '在 Fufu 头上来回移动鼠标，它会抬手、闭眼笑，头边还会浮出爱心。',
      'bento.3Title': '输密码自动闭眼防偷窥',
      'bento.3Body': '系统级自动识别 Windows / macOS 密码输入框：底层钩子拦截不外传按键，Fufu 自动捂眼并遮蔽键帽与气泡。',
      'bento.4Title': '帧率设置与待机',
      'bento.4Body': '操作时可选 60 或 30 FPS，普通待机目标为 30 FPS。',
      ...(mcpAvailable ? {
        'mcp.p1Text': '💬 “帮我用 KuroFufu MCP 捏一只英短蓝猫并保存皮肤”',
        'mcp.p2Text': '📸 “按这张我家猫的照片，给我定制一只专属桌宠！”',
        'mcp.p3Text': '⚙️ “把桌宠缩放到 85%，切到 108 键面向观众”',
        'mcp.copyShort': '复制',
        'mcp.tabHttp': '本机 HTTP',
        'mcp.footerMeta': '支持 7 个内置工具 · 0.4s 热重载',
        'mcp.copyCfg': '复制配置',
      } : {}),
      'growth.eyebrow': 'Live Growth · Real-Time Telemetry',
      'growth.title': '实时增长曲线',
      'growth.sub': '实时追踪全渠道累计下载量与 GitHub Stars 增长轨迹，移动鼠标查看各时段精确数据。',
      'growth.dlLbl': '累计下载量',
      'growth.starLbl': 'GitHub Stars',
      'growth.modeBoth': '双曲线',
      'growth.modeDl': '仅下载',
      'growth.modeStars': '仅 Stars',
      'growth.loading': '正在同步实时增长数据…',
      'growth.starCta': '⭐ 去 GitHub 点颗星支持开源 ›',
      'footer.releases': '所有版本 (Releases)',
    },
    html: {
      'hero.title': 'KuroFufu · 敲键盘的初音未来 Fufu<br /><span>住进你的桌面</span>',
      'hero.sub':
        '当前版本使用 <strong>初音未来 fufu 2D</strong>，支持键鼠互动、OBS 透明直播源和密码防偷窥。',
      'dl.sub':
        '桌面版支持 <strong>20%–150% 无级缩放</strong>、<strong>65% 键盘两种朝向</strong>和<strong>自定义双马尾按键</strong>。<br />安装包由 GitHub Releases 提供，Windows 和 macOS 可在应用内更新。',
      'dl.winDesc':
        'Windows x64 安装包，带开始菜单和系统卸载入口。右键菜单可切换 <strong>65% 键盘朝向</strong>、自定义双马尾按键和检查更新。',
      'dl.macDesc':
        '适用于运行 macOS 11 或更新版本的 Apple 芯片 Mac。打开 <code>.dmg</code> 后，将 KuroFufu 拖入「应用程序」。',
      'dl.tipWinBody':
        '由于本项目为免费开源软件、未购买商业 EV 代码签名证书，Edge 浏览器在下载新版本 <code>.exe</code> 时可能会弹出「通常不会下载」提示（全部源码已在 GitHub 公开，可放心使用）：<br /><strong>① Edge 浏览器保留步骤</strong>：鼠标移到下载记录上 → 点右侧<strong>三个点 <code>···</code></strong> → 点<strong>「保留」</strong> → 弹窗显示「删除」按钮时，点击旁边的<strong>下箭头 <code>▾</code>（显示更多）</strong> → 选择<strong>「仍然保留」</strong>即可下载完成（Chrome 请按 <code>Ctrl + J</code> 打开下载页 → 点「保留危险文件」→「仍然保留」）。<br /><strong>② 双击安装若弹出蓝框「Windows 已保护你的电脑」</strong>：点击<strong>「更多信息」</strong> → 点击<strong>「仍要运行」</strong>即可完成安装。',
      'dl.tipMacBody':
        '由于本项目为免费开源未公证应用，首次拖入「应用程序」后若提示「无法验证开发者」或「已损坏」，<strong>请勿进入包内容用终端运行</strong>，只需打开一次终端粘贴执行右侧命令即可彻底解除隔离（跑完可关闭终端，后续直接双击图标打开）。全局键鼠响应请在<strong>「系统设置 → 隐私与安全性」</strong>中同时勾选<strong>「辅助功能」与「输入监控」</strong>里的 <code>KuroFufu</code>，即开即生效（兼容 Karabiner-Elements）。',
      'dl.tipWv2Body':
        '较老的 Windows 10 或 LTSC 安装可能缺少 WebView2。可使用上方安装包，或从 Microsoft 下载 WebView2 引导程序。',
      'dl.linuxBody':
        '原生支持 X11 全局键鼠监听（免 root）与 Wayland <code>evdev</code> 降级、透明无边框置顶、鼠标穿透（按住 <code>Alt</code> 临时拖动）及开机自启。需要 <strong><code>glibc &gt;= 2.34</code></strong>（基于 Ubuntu 22.04+ / Debian 12+ / 银河麒麟 V11+，暂不支持基于 Ubuntu 20.04 / <code>glibc 2.31</code> 的银河麒麟 V10 SP1）。优先推荐下载轻量 <strong>.deb 安装包</strong>（需 <code>libwebkit2gtk-4.1-0</code>，双击或 <code>sudo apt install ./KuroFufu-*.deb</code>）；无管理员权限可直接运行 <strong>.AppImage 绿色版</strong>（<code>chmod +x</code> 后双击）。',
      'dl.tipGameBody':
        '<strong>① 单机与常规游戏</strong>：在 Win10/11 全屏优化（FSO）或「无边框窗口化」下内置持续 Z 序置顶守卫且绝不抢焦点；建议开启「锁定鼠标穿透」（按住 <code>Alt</code> 键随时临时拖动或右键解锁）。若游戏以管理员权限运行导致无法捕获键鼠，右键系统托盘点<strong>「以管理员身份重启（捕获游戏键鼠）」</strong>即可。<br /><strong>② OBS 直播 / 录屏（原生免抠像）</strong>：右键 Fufu或系统托盘点<strong>「复制 OBS 透明源地址」</strong>（自动开启本机 <code>http://127.0.0.1:27421/obs</code>，默认关闭零开销），在 OBS 添加「浏览器」来源即可直接获得原生 Alpha 透明通道（无需绿幕抠像，支持「仅 OBS 显示」隐藏桌宠，密码防偷窥同步生效）。<br /><strong>③ 强内核反作弊网游</strong>（无畏契约、三角洲行动等）：建议游玩前右键系统托盘点一下<strong>「暂停监听并隐藏（游戏反作弊护航）」</strong>，彻底卸载钩子保护账号安全。',
      ...(mcpAvailable ? {
        'mcp.headline': '发张自家猫的照片<br />让 AI 0.4 秒捏进你的桌面',
        'mcp.body':
          'KuroFufu 原生内置 <strong>Stdio</strong> 与 <strong>本机 Streamable HTTP（<code>127.0.0.1:27420</code>）</strong> 双模式 MCP 服务端，无需安装 Node.js 或 Python。右键 Fufu点「复制 MCP 配置」粘贴进 <strong>Claude Desktop / Cursor / Antigravity / Windsurf</strong>，即可用自然语言捏出任何毛色、虎斑、三花、胎记斑块与主题高亮，保存皮肤配置供以后使用。',
      } : {}),
      'footer.credit': 'KuroFufu · 改编自 <a href="https://github.com/qianyiai/kurocat">KuroCat</a> · <a href="https://github.com/hls333555/kurofufu/blob/main/THIRD-PARTY-NOTICES.md">第三方声明</a>',
    },
    placeholders: {
      'pg.pwdPlaceholder': '点此输入密码：Fufu 自动捂眼并隐藏按键…',
    },
    titles: {
      'pg.autoDemoTitle': '自动演示打字与鼠标点击',
      'pg.mouseTitle': '演示独立左/右键点击',
      'pg.curiousTitle': '预览 Fufu 的星星眼，也可以快速来回甩动鼠标触发',
      'pg.crossTitle': '看看 Fufu 闭眼鼓腮的样子，短时间内密集敲键也能触发',
      'pg.sleepTitle': '让 Fufu 闭眼打瞌睡，敲键或移动鼠标会唤醒',
      'pg.bubblesTitle': '开关悬浮按键气泡',
      'pg.headphonesTitle': '开关电竞耳机（桌面端支持检测到游戏自动戴上）',
      'pg.orbitTitle': '开启后在画布上拖动可 360° 旋转查看 3D 立体模型',
      'pg.twinTailSmartTitle': '平时双手打字，两手忙不过来或打完回车时双马尾自动接手',
      'pg.twinTailCustomTitle': '只拍你亲手勾选的按键',
      'pg.twinTailEdgeTitle': '键盘两侧边缘区（不拆 WASD）',
      'pg.twinTailOffTitle': '双马尾只自然摆动，不拍键',
      'pg.twinTailPickerTitle': '直接在上方键盘点击键帽或敲实体键盘自定义双马尾按键',
      'pg.privacyTitle': '手动切换密码防偷窥演示',
      'pg.scaleResetTitle': '点击重置为 100%',
    },
    ariaLabels: {
      'nav.backAria': '返回谦一主页',
      'nav.mainAria': '主导航',
      'pg.modeAria': '3D / 2D 模式切换',
      'pg.backdropAria': '预览桌布背景',
      'pg.canvas2dAria': 'KuroFufu 2D 实时交互试玩画布',
      'pg.canvas3dAria': 'KuroFufu 3D 实时交互试玩画布',
      'pg.twinTailPickerAria': '自定义双马尾按键',
      'pg.skinGroupAria': '选择桌宠皮肤',
      'pg.layoutAria': '键盘配列',
      'pg.orientAria': '键盘视角',
      'pg.collarAria': '3D 项圈铃铛颜色',
      'pg.twinTailModeAria': '双马尾拍键模式',
      'pg.pwdAria': '密码防偷窥演示输入框',
      'pg.scaleAria': '缩放比例 20% 到 150%',
    },
    alts: {
      'hero.iconAlt': 'KuroFufu 图标',
    },
    downloads: {
    },
    prompts: mcpAvailable ? {
      'mcp.p1': '帮我用 KuroFufu MCP 新增一只英短蓝猫，琥珀色大眼睛、浅灰蓝键盘高亮，并保存皮肤',
      'mcp.p2': '看这张我家猫的照片，用 KuroFufu MCP 按它的花色、耳尖和斑块位置给我定制一只专属桌宠！',
      'mcp.p3': '把 KuroFufu 缩放到 85%，切换为 108 键全尺寸键盘和面向观众视角',
    } : {},
    skins: {
      black: '小黑猫',
      ragdoll: '布偶猫',
      'orange-tabby': '大橘猫',
      calico: '三花猫',
      tuxedo: '奶牛猫',
      siamese: '暹罗猫',
      dafeiyu: '大肥鱼',
      'miku-fufu': '初音未来 fufu',
    },
    twinTailModeShort: {
      smart: '双马尾：智能',
      custom: '双马尾：自定义',
      edge: '双马尾：边缘',
      off: '双马尾：仅摆动',
    },
    mcpSnippets: mcpAvailable ? {
      win: {
        raw: `{\n  "mcpServers": {\n    "kurofufu": {\n      "command": "C:\\\\Users\\\\<你的用户名>\\\\AppData\\\\Local\\\\KuroFufu\\\\KuroFufu.exe",\n      "args": ["--mcp"]\n    }\n  }\n}`,
        html: `<span class="c-dim">// Windows Stdio 模式（Claude / Cursor / Antigravity 通用）</span>\n{\n  <span class="c-key">"mcpServers"</span>: {\n    <span class="c-key">"kurofufu"</span>: {\n      <span class="c-key">"command"</span>: <span class="c-str">"C:\\\\Users\\\\&lt;你的用户名&gt;\\\\AppData\\\\Local\\\\KuroFufu\\\\KuroFufu.exe"</span>,\n      <span class="c-key">"args"</span>: [<span class="c-str">"--mcp"</span>]\n    }\n  }\n}`,
      },
      mac: {
        raw: `{\n  "mcpServers": {\n    "kurofufu": {\n      "command": "/Applications/KuroFufu.app/Contents/MacOS/KuroFufu",\n      "args": ["--mcp"]\n    }\n  }\n}`,
        html: `<span class="c-dim">// macOS Stdio 模式（零依赖直连 App 内置二进制）</span>\n{\n  <span class="c-key">"mcpServers"</span>: {\n    <span class="c-key">"kurofufu"</span>: {\n      <span class="c-key">"command"</span>: <span class="c-str">"/Applications/KuroFufu.app/Contents/MacOS/KuroFufu"</span>,\n      <span class="c-key">"args"</span>: [<span class="c-str">"--mcp"</span>]\n    }\n  }\n}`,
      },
      http: {
        raw: `{\n  "mcpServers": {\n    "kurofufu": {\n      "url": "http://127.0.0.1:27420/mcp"\n    }\n  }\n}`,
        html: `<span class="c-dim">// 本机 Streamable HTTP 模式（桌宠运行时直接连接）</span>\n{\n  <span class="c-key">"mcpServers"</span>: {\n    <span class="c-key">"kurofufu"</span>: {\n      <span class="c-key">"url"</span>: <span class="c-str">"http://127.0.0.1:27420/mcp"</span>\n    }\n  }\n}`,
      },
    } : undefined,
    fmt: {
      latestVersion: (tag) => `最新版本 ${tag}`,
      heroDownloadWin: (size) => `免费下载 Windows 版（${size}）`,
      heroDownloadMac: (size) => `免费下载 macOS Apple 芯片版（${size}）`,
      layout: (id) => (id === '108' ? '108 全尺寸' : '65% 紧凑'),
      orient: (o) => (o === 'viewer' ? '面向观众' : '面向 Fufu'),
      twinTailPickerBtn: (open, count) =>
        open ? `✓ 正在点选（已选 ${count} 键）` : `🐾 点选双马尾按键（${count}）`,
      twinTailPickerTitleDefault: (count) => `🐾 直接点击下方键帽或敲实体键盘开关（已选 ${count} 键）`,
      twinTailKeyAdded: (key, count) => `🐾 已加「${key}」· 共 ${count} 键（点完成开始打字测试）`,
      twinTailKeyRemoved: (key, count) => `🐾 已取消「${key}」· 共 ${count} 键`,
      twinTailPresetApplied: (preset, count) => {
        const names = { office: '回车空格', rightFn: '方向/小键盘', edgeMods: '外侧功能键' };
        return `🐾 已套用「${names[preset]}」（${count} 键）`;
      },
      twinTailCleared: () => '🐾 已清空全部双马尾按键（点键帽或敲键添加）',
      autoDemoBtn: (running) => (running ? '⏸ 停止演示' : '▶ 自动演示'),
      privacyBtn: (active) => (active ? '🙈 密码防偷窥中' : '🔒 密码防偷窥'),
      copied: () => '已复制 ✓',
      copyConfig: () => '复制配置',
      copyCmd: () => '复制命令',
      copyShort: () => '复制',
      totalDownloads: (count) => `累计下载 ${count} 次`,
      statsUpdated: (timePart) => `更新于 ${timePart} (UTC+8) · 每 30 秒自动刷新`,
    },
  },

  en: {
    htmlLang: 'en',
    docTitle: 'KuroFufu — Free Open-Source Desktop Typing Fufu Pet (Bongo Cat Alternative for Win/Mac/Linux/OBS)',
    metaDesc:
      'KuroFufu is a free open-source, lightweight transparent always-on-top desktop typing & mouse fufu companion (Bongo Cat alternative) for Windows, macOS, Linux & Android: Hatsune Miku fufu in 2D, password privacy guard, customizable twin ponytail keys, native OBS transparent source, 65%/108-key layouts' +
      (mcpAvailable ? ' & built-in MCP AI skin studio.' : '.'),
    text: {
      'nav.back': '← Qianyi',
      'nav.playground': 'Playground',
      'nav.demo': 'Fufu Demo',
      'feat.demoTitle': 'Hatsune Miku Fufu in motion',
      'feat.demoBody': 'Watch Fufu track the cursor, type while holding the mouse, tap a key once with one ponytail, cover her eyes for passwords, and smile when petted.',
      'feat.demoAlt': 'Animation captured from Hatsune Miku Fufu in 2D',
      'feat.kbTitle': 'A compact 65% keyboard with two orientations',
      'feat.kbDescription': 'Face the keyboard toward Fufu or turn the key legends toward the viewer. The mouse follows the selected orientation.',
      'feat.mouseTitle': 'Separate feedback for left and right clicks',
      'feat.mouseDescription': 'Left clicks glow turquoise and right clicks glow coral. Her hand moves smoothly between buttons, and middle clicks and scrolling have their own feedback.',
      'feat.kbImgAlt': 'The 65% keyboard facing Fufu and facing the viewer',
      'feat.mouseImgAlt': 'Fufu holding the mouse with left and right button highlights',
      'nav.download': 'Download',
      'nav.features': 'Features',
      ...(mcpAvailable ? { 'nav.mcp': 'AI MCP' } : {}),
      'hero.eyebrow': 'Windows · macOS · Linux · Open Source',
      'hero.allPlatforms': 'All Platforms',
      'hero.ghSource': 'GitHub Source ›',
      'hero.spec1Lbl': 'Native desktop app',
      ...(mcpAvailable ? { 'hero.spec2Val': '7 Skins + MCP' } : {}),
      'hero.spec2Lbl': mcpAvailable ? 'Fufus & Whale-Girl · AI Studio' : 'Hatsune Miku Fufu 2D',
      'hero.spec3Val': 'Win / Mac / Linux',
      'hero.spec3Lbl': 'Windows · macOS · Linux',
      'pg.title': 'Live Web Engine · Type or Pet the Fufu',
      'pg.mode3d': '✨ 3D Mode',
      'pg.mode2d': '🎨 2D Classic',
      'pg.bgDark': 'Dark Desk',
      'pg.bgLight': 'Light Desk',
      'pg.hintKey': '⌨️ Type',
      'pg.hintMouse': '🖱️ L/R Click',
      'pg.hintPet': '🤚 Pet Head',
      'pg.done': 'Done',
      'pg.presetOffice': 'Enter & Space',
      'pg.presetRightFn': 'Arrows & Numpad',
      'pg.presetEdgeMods': 'Outer Modifiers',
      'pg.presetClear': 'Clear',
      'pg.lblSkin': 'Skin',
      'pg.layout65': '65% Compact',
      'pg.layout108': '108 Full-Size',
      'pg.orientFufu': 'Fufu View',
      'pg.orientViewer': 'Viewer View',
      'pg.btnMouse': '🖱️ L/R Click',
      'pg.btnCurious': '🤩 Starry Eyes',
      'pg.btnCross': '💢 Grumpy',
      'pg.btnSleep': '💤 Sleep',
      'pg.btnBubbles': '💬 Bubbles',
      'pg.btnHeadphones': '🎧 Headset',
      'pg.btnOrbit': '🔄 360° Orbit',
      'pg.lblCollar': '3D Collar',
      'pg.collarNone': 'None',
      'pg.collarRed': '🔴 Red',
      'pg.collarBlue': '🔵 Blue',
      'pg.collarPink': '🩷 Pink',
      'pg.collarGreen': '🟢 Green',
      'pg.lblTwinTail': 'Twin Ponytail Keys',
      'pg.twinTailSmart': 'Smart 3rd Hand',
      'pg.twinTailCustom': 'Custom',
      'pg.twinTailEdge': 'Edge Only',
      'pg.twinTailOff': 'Wag Only',
      'pg.lblPwd': 'Password',
      'pg.lblScale': 'Scale',
      'dl.eyebrow': 'GitHub Releases',
      'dl.title': 'Free Download — On Your Desk in 3 Seconds',
      'dl.winName': 'Windows 65% Classic Installer',
      'dl.winSub': 'Windows 10 / 11 (x64)',
      'dl.winTag': 'Recommended',
      'dl.primaryBtn': 'Fast Direct Download',
      'dl.ghBtn': 'GitHub Official Mirror ›',
      'dl.macName': 'macOS (Apple silicon)',
      'dl.macSub': 'macOS 11 or later · ARM64 DMG',
      'dl.tipWinTitle': '🛡️ Browser says "isn\'t commonly downloaded" or Windows SmartScreen pops up?',
      'dl.tipMacTitle': '🍎 macOS First-Launch Guide (One-Time Setup)',
      'dl.copyCmd': 'Copy Command',
      'dl.tipWv2Title': '🪟 Seeing "Could not find the WebView2 Runtime" on Windows?',
      'dl.tipWv2Btn': 'Download Microsoft WebView2 Runtime ›',
      'dl.linuxTitle': '🐧 Linux / Ubuntu 22.04+ / Debian 12+ / KylinOS V11+ (x86_64 & ARM64)',
      'dl.linuxX64Deb': 'x86_64 .deb',
      'dl.linuxArmDeb': 'ARM64 .deb',
      'dl.linuxX64AppImage': 'x86_64 AppImage',
      'dl.linuxArmAppImage': 'ARM64 AppImage',
      'dl.tipGameTitle': '🎮 Fullscreen Games, OBS Streaming & Anti-Cheat Guide',
      'feat.title': 'Desktop Pet Engineering, Polished to Every Pixel',
      'bento.1Title': '2-Tab Zero-Scroll Menu & Persistent Lock',
      'bento.1Body': 'Split into Appearance and Keyboard/OBS/System tabs so everything fits on one screen—plus 20%–150% scaling and persistent click-through lock with a one-click startup Unlock pill.',
      'bento.2Title': 'Head Petting',
      'bento.2Body': 'Move the mouse back and forth over Fufu’s head. She raises her hands, smiles with her eyes closed, and sends up little hearts.',
      'bento.3Title': 'Auto Password Privacy Guard',
      'bento.3Body': 'Detects Windows & macOS password fields at the OS level—intercepting keystrokes in Rust while fufus close their eyes and BigFish covers hers.',
      'bento.4Title': 'Frame rate and idle mode',
      'bento.4Body': 'Choose a 60 or 30 FPS cap during activity. Idle animation targets 30 FPS.',
      ...(mcpAvailable ? {
        'mcp.p1Text': '💬 "Create a British Shorthair blue fufu via KuroFufu MCP and switch to it"',
        'mcp.p2Text': '📸 "Look at this photo of my fufu and design a matching KuroFufu skin!"',
        'mcp.p3Text': '⚙️ "Scale KuroFufu to 85% and switch to 108-key viewer perspective"',
        'mcp.copyShort': 'Copy',
        'mcp.tabHttp': 'Local HTTP',
        'mcp.footerMeta': '7 Built-in Tools · 0.4s Live Hot-Reload',
        'mcp.copyCfg': 'Copy Config',
      } : {}),
      'growth.eyebrow': 'Live Growth · Real-Time Telemetry',
      'growth.title': 'Live Growth Curve',
      'growth.sub': 'Real-time trajectory of cumulative downloads across all mirrors and GitHub Stars—hover to inspect any timestamp.',
      'growth.dlLbl': 'Total Downloads',
      'growth.starLbl': 'GitHub Stars',
      'growth.modeBoth': 'Both',
      'growth.modeDl': 'Downloads',
      'growth.modeStars': 'Stars',
      'growth.loading': 'Syncing live growth telemetry…',
      'growth.starCta': '⭐ Star KuroFufu on GitHub ›',
      'footer.releases': 'All Releases',
    },
    html: {
      'hero.title': 'KuroFufu — A Typing Black Fufu<br /><span>Living on Your Desktop</span>',
      'hero.sub':
        'This version features <strong>Hatsune Miku fufu in 2D</strong>, with keyboard and mouse reactions, a transparent OBS source, and password privacy protection.',
      'dl.sub':
        'KuroFufu supports <strong>20%–150% scaling</strong>, <strong>two orientations for the compact keyboard</strong>, and <strong>custom twin ponytail keys</strong>.<br />Packages are available on GitHub Releases. Windows and macOS support in-app updates.',
      'dl.winDesc':
        'Windows x64 installer with Start Menu and uninstall entries. Use the context menu to change the <strong>compact keyboard orientation</strong>, assign ponytail keys, and check for updates.',
      'dl.macDesc':
        'ARM64 DMG for Apple silicon Macs running macOS 11 or later. Open the <code>.dmg</code> and drag KuroFufu into Applications.',
      'dl.tipWinBody':
        'Because KuroFufu is free open-source software without a commercial EV code-signing certificate, Edge/Chrome may show a download warning (100% source code is public on GitHub):<br /><strong>① Edge</strong>: Hover the download → click <strong><code>···</code></strong> → <strong>Keep</strong> → click the down arrow <strong><code>▾</code> (Show more)</strong> → <strong>Keep anyway</strong> (Chrome: press <code>Ctrl + J</code> → Keep dangerous file → Keep anyway).<br /><strong>② Windows SmartScreen</strong>: Click <strong>More info</strong> → <strong>Run anyway</strong>.',
      'dl.tipMacBody':
        'Because this open-source app is not Apple-notarized, if macOS says "cannot be verified" or "damaged" on first launch, run the command on the right once in Terminal to remove the quarantine attribute. Then enable <code>KuroFufu</code> in <strong>System Settings → Privacy &amp; Security → Accessibility &amp; Input Monitoring</strong> (Karabiner-Elements compatible).',
      'dl.tipWv2Body':
        'Some older Windows 10 or LTSC installations lack WebView2. Use the installer above or download the WebView2 bootstrapper from Microsoft.',
      'dl.linuxBody':
        'Native rootless X11 <code>XRecord</code> global hooks with Wayland <code>evdev</code> fallback, borderless transparency, click-through (hold <code>Alt</code> to drag) & autostart. Requires <strong><code>glibc &gt;= 2.34</code></strong> (Ubuntu 22.04+ / Debian 12+ / KylinOS V11+; not compatible with Ubuntu 20.04 / <code>glibc 2.31</code>). Use lightweight <strong>.deb</strong> (requires <code>libwebkit2gtk-4.1-0</code>) or portable <strong>.AppImage</strong>.',
      'dl.tipGameBody':
        '<strong>① Fullscreen &amp; Borderless Games</strong>: Built-in non-focus-stealing topmost guard for FSO &amp; borderless windows; enable Click-Through Lock (hold <code>Alt</code> anytime to move). For admin games, use tray → <strong>Restart as Administrator</strong>.<br /><strong>② OBS Streaming (Zero Chroma-Key)</strong>: Right-click pet or tray → <strong>Copy OBS Transparent Source URL</strong> (starts local <code>http://127.0.0.1:27421/obs</code>, off by default with zero overhead) and add as an OBS Browser Source for native Alpha transparency + OBS-Only mode + synced password guard.<br /><strong>③ Kernel Anti-Cheat Games</strong> (Valorant, etc.): Use tray → <strong>Pause Hook &amp; Hide (Anti-Cheat Safe Mode)</strong> before launching to fully unload global hooks.',
      ...(mcpAvailable ? {
        'mcp.headline': 'Share a Photo of Your Fufu<br />AI Sculpts It in 0.4 Seconds',
        'mcp.body':
          'KuroFufu ships with both <strong>Stdio</strong> and <strong>Local Streamable HTTP (<code>127.0.0.1:27420</code>)</strong> MCP servers inside the single binary—no Node.js or Python needed. Click "Copy MCP Config" and paste into <strong>Claude Desktop / Cursor / Antigravity / Windsurf</strong> to design any coat, tabby stripes, calico patches, or eye colors with instant hot-reload.',
      } : {}),
      'footer.credit': 'KuroFufu · Forked from <a href="https://github.com/qianyiai/kurocat">KuroCat</a> · <a href="https://github.com/hls333555/kurofufu/blob/main/THIRD-PARTY-NOTICES.md">Third-party notices</a>',
    },
    placeholders: {
      'pg.pwdPlaceholder': 'Type a password here: fufu closes eyes / BigFish covers eyes & hides keys…',
    },
    titles: {
      'pg.autoDemoTitle': 'Toggle automatic typing & mouse demo',
      'pg.mouseTitle': 'Demo independent L/R mouse clicks',
      'pg.curiousTitle': 'Preview Fufu’s starry eyes or trigger them by quickly moving the mouse back and forth',
      'pg.crossTitle': 'See Fufu pout. A very rapid burst of keystrokes also triggers it.',
      'pg.sleepTitle': 'Let Fufu doze off. Type or move the mouse to wake her.',
      'pg.bubblesTitle': 'Toggle floating keycap bubbles',
      'pg.headphonesTitle': 'Toggle gaming headset (desktop app auto-equips when a game is detected)',
      'pg.orbitTitle': 'Enable to drag on the canvas and rotate the 3D model 360°',
      'pg.twinTailSmartTitle': 'Paws type normally; ponytails help as a 3rd hand when busy or on fast Enter',
      'pg.twinTailCustomTitle': 'Twin ponytails tap only the keys you select',
      'pg.twinTailEdgeTitle': 'Outer twin-tail-side edge keys only (protects WASD)',
      'pg.twinTailOffTitle': 'Twin ponytails sway naturally without pressing keys',
      'pg.twinTailPickerTitle': 'Click keycaps on the keyboard above or press physical keys to toggle',
      'pg.privacyTitle': 'Toggle password privacy guard demo',
      'pg.scaleResetTitle': 'Click to reset to 100%',
    },
    ariaLabels: {
      'nav.backAria': 'Back to Qianyi home',
      'nav.mainAria': 'Main navigation',
      'pg.modeAria': '3D / 2D render mode',
      'pg.backdropAria': 'Preview desk backdrop',
      'pg.canvas2dAria': 'KuroFufu 2D live interactive playground canvas',
      'pg.canvas3dAria': 'KuroFufu 3D live interactive playground canvas',
      'pg.twinTailPickerAria': 'Customize twin ponytail keys',
      'pg.skinGroupAria': 'Choose pet skin',
      'pg.layoutAria': 'Keyboard layout',
      'pg.orientAria': 'Keyboard perspective',
      'pg.collarAria': '3D collar and bell color',
      'pg.twinTailModeAria': 'Tail key-patting mode',
      'pg.pwdAria': 'Password privacy guard demo input',
      'pg.scaleAria': 'Scale from 20% to 150%',
    },
    alts: {
      'hero.iconAlt': 'KuroFufu app icon',
    },
    downloads: {
    },
    prompts: mcpAvailable ? {
      'mcp.p1': 'Use KuroFufu MCP to create a British Shorthair blue fufu with amber eyes and ice-blue keycaps, and switch to it now',
      'mcp.p2': 'Look at this photo of my fufu and design a custom KuroFufu desktop pet matching its fur pattern and markings!',
      'mcp.p3': 'Scale KuroFufu to 85% and switch to the 108-key full-size viewer-facing keyboard',
    } : {},
    skins: {
      black: 'Black Fufu',
      ragdoll: 'Ragdoll',
      'orange-tabby': 'Orange Tabby',
      calico: 'Calico',
      tuxedo: 'Tuxedo',
      siamese: 'Siamese',
      dafeiyu: 'BigFish',
      'miku-fufu': 'Hatsune Miku fufu',
    },
    twinTailModeShort: {
      smart: 'Twin Ponytails: Smart',
      custom: 'Twin Ponytails: Custom',
      edge: 'Twin Ponytails: Edge',
      off: 'Twin Ponytails: Wag Only',
    },
    mcpSnippets: mcpAvailable ? {
      win: {
        raw: `{\n  "mcpServers": {\n    "kurofufu": {\n      "command": "C:\\\\Users\\\\<YourUsername>\\\\AppData\\\\Local\\\\KuroFufu\\\\KuroFufu.exe",\n      "args": ["--mcp"]\n    }\n  }\n}`,
        html: `<span class="c-dim">// Windows Stdio Mode (Claude / Cursor / Antigravity)</span>\n{\n  <span class="c-key">"mcpServers"</span>: {\n    <span class="c-key">"kurofufu"</span>: {\n      <span class="c-key">"command"</span>: <span class="c-str">"C:\\\\Users\\\\&lt;YourUsername&gt;\\\\AppData\\\\Local\\\\KuroFufu\\\\KuroFufu.exe"</span>,\n      <span class="c-key">"args"</span>: [<span class="c-str">"--mcp"</span>]\n    }\n  }\n}`,
      },
      mac: {
        raw: `{\n  "mcpServers": {\n    "kurofufu": {\n      "command": "/Applications/KuroFufu.app/Contents/MacOS/KuroFufu",\n      "args": ["--mcp"]\n    }\n  }\n}`,
        html: `<span class="c-dim">// macOS Stdio Mode (zero dependencies, built into app binary)</span>\n{\n  <span class="c-key">"mcpServers"</span>: {\n    <span class="c-key">"kurofufu"</span>: {\n      <span class="c-key">"command"</span>: <span class="c-str">"/Applications/KuroFufu.app/Contents/MacOS/KuroFufu"</span>,\n      <span class="c-key">"args"</span>: [<span class="c-str">"--mcp"</span>]\n    }\n  }\n}`,
      },
      http: {
        raw: `{\n  "mcpServers": {\n    "kurofufu": {\n      "url": "http://127.0.0.1:27420/mcp"\n    }\n  }\n}`,
        html: `<span class="c-dim">// Local Streamable HTTP Mode (connect while KuroFufu is running)</span>\n{\n  <span class="c-key">"mcpServers"</span>: {\n    <span class="c-key">"kurofufu"</span>: {\n      <span class="c-key">"url"</span>: <span class="c-str">"http://127.0.0.1:27420/mcp"</span>\n    }\n  }\n}`,
      },
    } : undefined,
    fmt: {
      latestVersion: (tag) => `Latest ${tag}`,
      heroDownloadWin: (size) => `Download for Windows (${size})`,
      heroDownloadMac: (size) => `Download for macOS Apple silicon (${size})`,
      layout: (id) => (id === '108' ? '108 Full-Size' : '65% Compact'),
      orient: (o) => (o === 'viewer' ? 'Viewer View' : 'Fufu View'),
      twinTailPickerBtn: (open, count) =>
        open ? `✓ Picking (${count} selected)` : `🐾 Pick Twin Ponytail Keys (${count})`,
      twinTailPickerTitleDefault: (count) => `🐾 Click keycaps below or press physical keys (${count} selected)`,
      twinTailKeyAdded: (key, count) => `🐾 Added "${key}" · ${count} keys (click Done to test)`,
      twinTailKeyRemoved: (key, count) => `🐾 Removed "${key}" · ${count} keys`,
      twinTailPresetApplied: (preset, count) => {
        const names = { office: 'Enter & Space', rightFn: 'Arrows & Numpad', edgeMods: 'Outer Modifiers' };
        return `🐾 Applied "${names[preset]}" (${count} keys)`;
      },
      twinTailCleared: () => '🐾 Cleared all twin ponytail keys (click keycaps or press keys to add)',
      autoDemoBtn: (running) => (running ? '⏸ Stop Demo' : '▶ Auto Demo'),
      privacyBtn: (active) => (active ? '🙈 Privacy Active' : '🔒 Privacy Guard'),
      copied: () => 'Copied ✓',
      copyConfig: () => 'Copy Config',
      copyCmd: () => 'Copy Command',
      copyShort: () => 'Copy',
      totalDownloads: (count) => `${count} total downloads`,
      statsUpdated: (timePart) => `Updated ${timePart} (UTC+8) · auto-refreshes every 30s`,
    },
  },

  ja: {
    htmlLang: 'ja',
    docTitle: 'KuroFufu · 無料オープンソースのデスクトップタイピングペット Fufu（Win/Mac/Linux/OBS対応）',
    metaDesc:
      'KuroFufu は Windows / macOS / Linux / Android 対応の無料オープンソース透過デスクトップタイピングペット Fufu（Bongo Cat 代替）。初音ミク fufu の 2D 表示、パスワード自動目隠し保護、ツインテールキー指定、OBS 透過ソース、65%/108 キー切替' +
      (mcpAvailable ? '、内蔵 MCP AI スキン生成に対応。' : 'に対応。'),
    text: {
      'nav.back': '← 謙一',
      'nav.playground': '体験版',
      'nav.demo': 'Fufu 動作デモ',
      'feat.demoTitle': '初音ミク Fufu の動作デモ',
      'feat.demoBody': 'カーソルを目で追い、マウスとキーボードを同時に使います。片側のツインテールでの打鍵1回、パスワード入力時の目隠し、なでたときの笑顔を収録しています。',
      'feat.demoAlt': '初音ミク Fufu の 2D 動作デモ',
      'feat.kbTitle': '65% コンパクトキーボードの 2 つの向き',
      'feat.kbDescription': 'Fufu 向きと視聴者向きを選べます。マウスも選択した向きに合わせて反転します。',
      'feat.mouseTitle': '左右クリックの個別表示',
      'feat.mouseDescription': '左クリックはターコイズ、右クリックはコーラルに光ります。手はボタンの間をなめらかに動き、中ボタンとホイールにも反応します。',
      'feat.kbImgAlt': 'Fufu 向きと視聴者向きの 65% キーボード',
      'feat.mouseImgAlt': 'Fufu が持つマウスの左右ボタンのハイライト',
      'nav.download': 'ダウンロード',
      'nav.features': '主な機能',
      ...(mcpAvailable ? { 'nav.mcp': 'AI カスタム' } : {}),
      'hero.eyebrow': 'Windows · macOS · Linux · Open Source',
      'hero.allPlatforms': '全プラットフォーム',
      'hero.ghSource': 'GitHub ソース ›',
      'hero.spec1Lbl': 'ネイティブデスクトップアプリ',
      ...(mcpAvailable ? { 'hero.spec2Val': '7 種 + MCP' } : {}),
      'hero.spec2Lbl': '初音ミク fufu 2D',
      'hero.spec3Val': 'Win / Mac / Linux',
      'hero.spec3Lbl': 'Windows · macOS · Linux',
      'pg.title': 'リアルタイム体験版 · 打鍵やなでなでに対応',
      'pg.mode3d': '✨ 3D モード',
      'pg.mode2d': '🎨 2D クラシック',
      'pg.bgDark': 'ダーク壁紙',
      'pg.bgLight': 'ライト壁紙',
      'pg.hintKey': '⌨️ キー入力',
      'pg.hintMouse': '🖱️ 左右クリック',
      'pg.hintPet': '🤚 頭をなでる',
      'pg.done': '完了',
      'pg.presetOffice': 'Enter・Space',
      'pg.presetRightFn': '方向・テンキー',
      'pg.presetEdgeMods': '外側修飾キー',
      'pg.presetClear': 'クリア',
      'pg.lblSkin': 'スキン',
      'pg.layout65': '65% コンパクト',
      'pg.layout108': '108 フルサイズ',
      'pg.orientFufu': 'Fufu 側',
      'pg.orientViewer': '視聴者目線',
      'pg.btnMouse': '🖱️ 左右クリック',
      'pg.btnCurious': '🤩 星目',
      'pg.btnCross': '💢 不機嫌',
      'pg.btnSleep': '💤 うたた寝',
      'pg.btnBubbles': '💬 バブル',
      'pg.btnHeadphones': '🎧 ヘッドセット',
      'pg.btnOrbit': '🔄 360° 回転',
      'pg.lblCollar': '3D 首輪',
      'pg.collarNone': 'なし',
      'pg.collarRed': '🔴 赤',
      'pg.collarBlue': '🔵 青',
      'pg.collarPink': '🩷 ピンク',
      'pg.collarGreen': '🟢 緑',
      'pg.lblTwinTail': 'ツインテール打鍵',
      'pg.twinTailSmart': 'スマート第3の手',
      'pg.twinTailCustom': 'カスタム',
      'pg.twinTailEdge': '端エリア',
      'pg.twinTailOff': '揺らすだけ',
      'pg.lblPwd': 'パスワード',
      'pg.lblScale': '拡大縮小',
      'dl.eyebrow': 'GitHub Releases',
      'dl.title': '無料ダウンロード、3 秒でデスクにお迎え',
      'dl.winName': 'Windows 65% インストーラー版',
      'dl.winSub': 'Windows 10 / 11 (x64)',
      'dl.winTag': 'おすすめ',
      'dl.primaryBtn': '高速ダイレクトDL',
      'dl.ghBtn': 'GitHub 公式ミラー ›',
      'dl.macName': 'macOS Apple シリコン版',
      'dl.macSub': 'macOS 11 以降 · ARM64 DMG',
      'dl.tipWinTitle': '🛡️ ブラウザのダウンロード警告や SmartScreen が表示されたら？',
      'dl.tipMacTitle': '🍎 macOS 初回起動ガイド（初回のみ・常時ターミナル不要）',
      'dl.copyCmd': 'コマンドをコピー',
      'dl.tipWv2Title': '🪟 Windows で「Could not find the WebView2 Runtime」が出たら？',
      'dl.tipWv2Btn': 'Microsoft WebView2 をダウンロード ›',
      'dl.linuxTitle': '🐧 Linux / Ubuntu 22.04+ / Debian 12+ / KylinOS V11+（x86_64 & ARM64）',
      'dl.linuxX64Deb': 'x86_64 .deb',
      'dl.linuxArmDeb': 'ARM64 .deb',
      'dl.linuxX64AppImage': 'x86_64 AppImage',
      'dl.linuxArmAppImage': 'ARM64 AppImage',
      'dl.tipGameTitle': '🎮 フルスクリーンゲーム・OBS 配信・アンチチート案内',
      'feat.title': '1 ピクセルまでこだわり抜いた滑らかさ',
      'bento.1Title': '2 タブ式スクロール不要メニュー & 透過ロック記憶',
      'bento.1Body': '「外観と操作 / キーボード・OBS・システム」の 2 タブで 1 画面完結。20%–150% ズーム対応＆再起動後もクリック透過を維持し、起動時ワンクリック解除バー付き。',
      'bento.2Title': '頭をなでる',
      'bento.2Body': 'Fufu の頭の上でマウスを往復させると、手を上げて目を閉じて笑い、小さなハートが浮かびます。',
      'bento.3Title': 'パスワード自動目隠し保護',
      'bento.3Body': 'Windows / macOS のパスワード欄を自動検知し Rust 層で打鍵を遮断。猫は目を閉じ、クジラ娘は両手で目を覆います。',
      'bento.4Title': 'フレームレートと待機',
      'bento.4Body': '操作中の上限を 60 または 30 FPS から選べます。待機アニメーションの目標は 30 FPS です。',
      ...(mcpAvailable ? {
        'mcp.p1Text': '💬 「KuroFufu MCP でブリティッシュショートヘアを作って切り替えて」',
        'mcp.p2Text': '📸 「うちの猫の写真に合わせて専用ペットを作って！」',
        'mcp.p3Text': '⚙️ 「85% に縮小して 108 キー・視聴者目線に切り替えて」',
        'mcp.copyShort': 'コピー',
        'mcp.tabHttp': 'ローカル HTTP',
        'mcp.footerMeta': '内蔵 7 ツール対応 · 0.4 秒ホットリロード',
        'mcp.copyCfg': '設定をコピー',
      } : {}),
      'growth.eyebrow': 'Live Growth · Real-Time Telemetry',
      'growth.title': 'リアルタイム成長グラフ',
      'growth.sub': '全チャネル累計ダウンロード数と GitHub Stars の推移をリアルタイム表示。グラフ上でカーソルを動かすと詳細を確認できます。',
      'growth.dlLbl': '累計ダウンロード',
      'growth.starLbl': 'GitHub Stars',
      'growth.modeBoth': '2 軸表示',
      'growth.modeDl': 'DL のみ',
      'growth.modeStars': 'Stars のみ',
      'growth.loading': 'リアルタイム統計を読み込み中…',
      'growth.starCta': '⭐ GitHub でスターを付ける ›',
      'footer.releases': '全リリース (Releases)',
    },
    html: {
      'hero.title': 'KuroFufu · キーボードを叩く Fufuが<br /><span>あなたのデスクトップに</span>',
      'hero.sub':
        '現在のバージョンでは <strong>初音ミク fufu の 2D 表示</strong>で、キーボード・マウスへの反応、OBS 透過ソース、パスワード入力時のプライバシー保護に対応しています。',
      'dl.sub':
        'デスクトップ版は <strong>20%–150% のズーム</strong>、<strong>65% キーボードの向き切替</strong>、<strong>ツインテールのキー指定</strong>に対応。<br />配布元は GitHub Releases です。Windows と macOS はアプリ内で更新できます。',
      'dl.winDesc':
        'スタートメニューとアンインストールに対応する Windows x64 インストーラー。右クリックから <strong>65% キーボードの向き</strong>、ツインテールキー、アップデートを設定できます。',
      'dl.macDesc':
        'Apple シリコン搭載 Mac（macOS 11 以降）向けの ARM64 DMG。<code>.dmg</code> を開いて KuroFufu を「アプリケーション」へドラッグしてください。',
      'dl.tipWinBody':
        '無料オープンソースで商用コード署名がないため、ダウンロード時に警告が表示される場合があります（全ソースコードは GitHub で公開済み）：<br /><strong>① Edge</strong>：履歴にカーソルを合わせ <strong><code>···</code></strong> → <strong>保存</strong> → <strong><code>▾</code>（詳細表示）</strong> → <strong>保持する</strong>（Chrome は <code>Ctrl + J</code> → 危険なファイルを保存 → 保持）。<br /><strong>② SmartScreen の青い画面</strong>：<strong>詳細情報</strong> → <strong>実行</strong> をクリックしてください。',
      'dl.tipMacBody':
        '未公証アプリのため初回起動時に「開発元を確認できない」等と出た場合は、ターミナルで右のコマンドを一度だけ実行して隔離属性を解除してください。その後、<strong>システム設定 → プライバシーとセキュリティ</strong> で <strong>アクセシビリティ</strong> と <strong>入力監視</strong> の両方に <code>KuroFufu</code> を許可すれば即時動作します（Karabiner-Elements 併用可）。',
      'dl.tipWv2Body':
        '古い Windows 10 や LTSC では WebView2 が必要な場合があります。上のインストーラーか、Microsoft の WebView2 ブートストラッパーをご利用ください。',
      'dl.linuxBody':
        'root 不要の X11 <code>XRecord</code> 監視と Wayland <code>evdev</code> フォールバック、透過最前面・クリック透過（<code>Alt</code> ドラッグ）・自動起動に対応。<strong><code>glibc &gt;= 2.34</code></strong>（Ubuntu 22.04+ / Debian 12+ / KylinOS V11+）が必要です。軽量な <strong>.deb</strong>（要 <code>libwebkit2gtk-4.1-0</code>）または <strong>.AppImage</strong> をお選びください。',
      'dl.tipGameBody':
        '<strong>① フルスクリーン＆ボーダレスゲーム</strong>：フォーカスを奪わない最前面ガードを内蔵（マウス透過ロック＋<code>Alt</code> 一時解除推奨）。管理者権限ゲームではトレイから <strong>管理者として再起動</strong> できます。<br /><strong>② OBS 透過配信（クロマキー不要）</strong>：右クリックまたはトレイから <strong>OBS 透過ソース URL をコピー</strong>（<code>http://127.0.0.1:27421/obs</code>、初期 OFF で負荷ゼロ）。OBS のブラウザソースに追加するだけで透過表示＆「OBS のみ表示」＆パスワード保護連動に対応します。<br /><strong>③ カーネル型アンチチート搭載ゲーム</strong>（VALORANT 等）：プレイ前にトレイの <strong>監視を一時停止して非表示</strong> をオンにすると安全にフックを解除できます。',
      ...(mcpAvailable ? {
        'mcp.headline': '愛猫の写真から<br />AI が 0.4 秒でデスクトップへ再現',
        'mcp.body':
          'Node.js も Python も不要。単体アプリに <strong>Stdio</strong> と <strong>ローカル Streamable HTTP（<code>127.0.0.1:27420</code>）</strong> MCP サーバーを内蔵しています。右クリック「MCP 設定をコピー」を <strong>Claude Desktop / Cursor / Antigravity / Windsurf</strong> に貼るだけで、毛色や柄・瞳の色を自然言語で自由作成できます。',
      } : {}),
      'footer.credit': 'KuroFufu · <a href="https://github.com/qianyiai/kurocat">KuroCat</a> のフォーク · <a href="https://github.com/hls333555/kurofufu/blob/main/THIRD-PARTY-NOTICES.md">サードパーティーの表示</a>',
    },
    placeholders: {
      'pg.pwdPlaceholder': 'ここにパスワードを入力：猫は目閉じ / クジラ娘は両手で目隠し…',
    },
    titles: {
      'pg.autoDemoTitle': '自動タイピング＆クリックデモの切替',
      'pg.mouseTitle': '左右独立クリックのデモ',
      'pg.curiousTitle': 'フフの星目をプレビューできます。マウスを素早く往復させても発動します。',
      'pg.crossTitle': 'フフが目を閉じてほっぺを膨らませます。短時間にキーを連打しても見られます。',
      'pg.sleepTitle': 'Fufu がうたた寝します。キー入力やマウス操作で目を覚まします。',
      'pg.bubblesTitle': 'キーバブル表示のオン/オフ',
      'pg.headphonesTitle': 'ゲーミングヘッドセットのオン/オフ（デスクトップ版はゲーム起動時に自動装着）',
      'pg.orbitTitle': 'オンにするとキャンバス上をドラッグして 3D モデルを 360° 回転できます',
      'pg.twinTailSmartTitle': '通常は両前足で打ち、忙しい時や高速 Enter でツインテールが自動補佐',
      'pg.twinTailCustomTitle': '自分で選んだキーだけツインテールで叩く',
      'pg.twinTailEdgeTitle': '両側の端キーのみ（WASD 保護）',
      'pg.twinTailOffTitle': 'ツインテールは自然に揺らすだけ（キーは叩かない）',
      'pg.twinTailPickerTitle': '上のキーボードをクリック、または実キーボードを押してツインテールキーを選択',
      'pg.privacyTitle': 'パスワード自動目隠しデモを切替',
      'pg.scaleResetTitle': 'クリックで 100% にリセット',
    },
    ariaLabels: {
      'nav.backAria': '謙一ホームへ戻る',
      'nav.mainAria': 'メインナビゲーション',
      'pg.modeAria': '3D / 2D 表示モード切替',
      'pg.backdropAria': 'プレビュー背景切替',
      'pg.canvas2dAria': 'KuroFufu 2D リアルタイム体験キャンバス',
      'pg.canvas3dAria': 'KuroFufu 3D リアルタイム体験キャンバス',
      'pg.twinTailPickerAria': 'ツインテールキーのカスタム設定',
      'pg.skinGroupAria': 'ペットスキンを選択',
      'pg.layoutAria': 'キーボード配列',
      'pg.orientAria': 'キーボード視点',
      'pg.collarAria': '3D 首輪と鈴のカラー',
      'pg.twinTailModeAria': 'ツインテール打鍵モード',
      'pg.pwdAria': 'パスワード自動保護デモ入力欄',
      'pg.scaleAria': '拡大縮小 20%〜150%',
    },
    alts: {
      'hero.iconAlt': 'KuroFufu アプリアイコン',
    },
    downloads: {
    },
    prompts: mcpAvailable ? {
      'mcp.p1': 'KuroFufu MCP を使って、琥珀色の瞳とアイスブルーのキーハイライトを持つブリティッシュショートヘアを作ってすぐ切り替えて',
      'mcp.p2': 'このうちの猫の写真を見て、KuroFufu MCP で毛色と模様を再現した専用デスクトップペットを作って！',
      'mcp.p3': 'KuroFufu を 85% に縮小して、108 キー・視聴者目線に切り替えて',
    } : {},
    skins: {
      black: '黒猫',
      ragdoll: 'ラグドール',
      'orange-tabby': '茶トラ',
      calico: '三毛猫',
      tuxedo: 'ハチワレ',
      siamese: 'シャム猫',
      dafeiyu: 'クジラ娘',
      'miku-fufu': '初音ミク fufu',
    },
    twinTailModeShort: {
      smart: 'ツインテール：スマート',
      custom: 'ツインテール：カスタム',
      edge: 'ツインテール：端のみ',
      off: 'ツインテール：揺れのみ',
    },
    mcpSnippets: mcpAvailable ? {
      win: {
        raw: `{\n  "mcpServers": {\n    "kurofufu": {\n      "command": "C:\\\\Users\\\\<ユーザー名>\\\\AppData\\\\Local\\\\KuroFufu\\\\KuroFufu.exe",\n      "args": ["--mcp"]\n    }\n  }\n}`,
        html: `<span class="c-dim">// Windows Stdio モード（Claude / Cursor / Antigravity 共通）</span>\n{\n  <span class="c-key">"mcpServers"</span>: {\n    <span class="c-key">"kurofufu"</span>: {\n      <span class="c-key">"command"</span>: <span class="c-str">"C:\\\\Users\\\\&lt;ユーザー名&gt;\\\\AppData\\\\Local\\\\KuroFufu\\\\KuroFufu.exe"</span>,\n      <span class="c-key">"args"</span>: [<span class="c-str">"--mcp"</span>]\n    }\n  }\n}`,
      },
      mac: {
        raw: `{\n  "mcpServers": {\n    "kurofufu": {\n      "command": "/Applications/KuroFufu.app/Contents/MacOS/KuroFufu",\n      "args": ["--mcp"]\n    }\n  }\n}`,
        html: `<span class="c-dim">// macOS Stdio モード（外部依存なし・アプリ内蔵バイナリ直結）</span>\n{\n  <span class="c-key">"mcpServers"</span>: {\n    <span class="c-key">"kurofufu"</span>: {\n      <span class="c-key">"command"</span>: <span class="c-str">"/Applications/KuroFufu.app/Contents/MacOS/KuroFufu"</span>,\n      <span class="c-key">"args"</span>: [<span class="c-str">"--mcp"</span>]\n    }\n  }\n}`,
      },
      http: {
        raw: `{\n  "mcpServers": {\n    "kurofufu": {\n      "url": "http://127.0.0.1:27420/mcp"\n    }\n  }\n}`,
        html: `<span class="c-dim">// ローカル Streamable HTTP モード（KuroFufu 起動中に直接接続）</span>\n{\n  <span class="c-key">"mcpServers"</span>: {\n    <span class="c-key">"kurofufu"</span>: {\n      <span class="c-key">"url"</span>: <span class="c-str">"http://127.0.0.1:27420/mcp"</span>\n    }\n  }\n}`,
      },
    } : undefined,
    fmt: {
      latestVersion: (tag) => `最新版 ${tag}`,
      heroDownloadWin: (size) => `Windows 版を無料ダウンロード（${size}）`,
      heroDownloadMac: (size) => `macOS Apple シリコン版を無料ダウンロード（${size}）`,
      layout: (id) => (id === '108' ? '108 フルサイズ' : '65% コンパクト'),
      orient: (o) => (o === 'viewer' ? '視聴者目線' : 'Fufu 側'),
      twinTailPickerBtn: (open, count) =>
        open ? `✓ 選択中（${count} キー）` : `🐾 ツインテールキー選択（${count}）`,
      twinTailPickerTitleDefault: (count) => `🐾 下のキーをクリック、または実キーボードで切替（${count} キー選択中）`,
      twinTailKeyAdded: (key, count) => `🐾 「${key}」を追加・計 ${count} キー（完了でテスト）`,
      twinTailKeyRemoved: (key, count) => `🐾 「${key}」を解除・計 ${count} キー`,
      twinTailPresetApplied: (preset, count) => {
        const names = { office: 'Enter・Space', rightFn: '方向・テンキー', edgeMods: '外側修飾キー' };
        return `🐾 「${names[preset]}」を適用（${count} キー）`;
      },
      twinTailCleared: () => '🐾 ツインテールキーをすべてクリアしました（キーを押して追加）',
      autoDemoBtn: (running) => (running ? '⏸ デモ停止' : '▶ 自動デモ'),
      privacyBtn: (active) => (active ? '🙈 目隠し保護中' : '🔒 パスワード保護'),
      copied: () => 'コピー済み ✓',
      copyConfig: () => '設定をコピー',
      copyCmd: () => 'コマンドをコピー',
      copyShort: () => 'コピー',
      totalDownloads: (count) => `累計 ${count} ダウンロード`,
      statsUpdated: (timePart) => `${timePart} (UTC+8) 更新 · 30 秒ごとに自動更新`,
    },
  },
};

export function applyStaticI18n(locale: Locale): KuroFufuI18nBundle {
  const bundle = KUROFUFU_I18N[locale];
  document.documentElement.lang = bundle.htmlLang;
  document.title = bundle.docTitle;
  const descEl = document.querySelector<HTMLMetaElement>('meta[name="description"]');
  if (descEl) descEl.content = bundle.metaDesc;

  document.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n;
    if (key && key in bundle.text) {
      el.textContent = bundle.text[key];
    }
  });

  document.querySelectorAll<HTMLElement>('[data-i18n-html]').forEach((el) => {
    const key = el.dataset.i18nHtml;
    if (key && key in bundle.html) {
      el.innerHTML = bundle.html[key];
    }
  });

  document.querySelectorAll<HTMLInputElement>('[data-i18n-placeholder]').forEach((el) => {
    const key = el.dataset.i18nPlaceholder;
    if (key && key in bundle.placeholders) {
      el.placeholder = bundle.placeholders[key];
    }
  });

  document.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => {
    const key = el.dataset.i18nTitle;
    if (key && key in bundle.titles) {
      el.title = bundle.titles[key];
    }
  });

  document.querySelectorAll<HTMLElement>('[data-i18n-aria]').forEach((el) => {
    const key = el.dataset.i18nAria;
    if (key && key in bundle.ariaLabels) {
      el.setAttribute('aria-label', bundle.ariaLabels[key]);
    }
  });

  document.querySelectorAll<HTMLImageElement>('[data-i18n-alt]').forEach((el) => {
    const key = el.dataset.i18nAlt;
    if (key && key in bundle.alts) {
      el.alt = bundle.alts[key];
    }
  });

  document.querySelectorAll<HTMLAnchorElement>('[data-i18n-download]').forEach((el) => {
    const key = el.dataset.i18nDownload;
    if (key && key in bundle.downloads) {
      el.setAttribute('download', bundle.downloads[key]);
    }
  });

  document.querySelectorAll<HTMLElement>('[data-i18n-prompt]').forEach((el) => {
    const key = el.dataset.i18nPrompt;
    if (key && key in bundle.prompts) {
      el.dataset.prompt = bundle.prompts[key];
    }
  });

  document.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lang === locale);
  });

  return bundle;
}
