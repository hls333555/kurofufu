import { FUFU_ID } from '../../src/fufuMotion';
import { version } from '../../package.json';
import {
  DEFAULT_TWIN_TAIL_KEY_IDS,
  KuroFufuEngine,
  TWIN_TAIL_KEY_PRESETS,
  type KeyboardOrientation,
  type TwinTailKeyMode,
} from '../../src/fufuEngine';
import { fufuAudio } from '../../src/audio';
import { resolveKeyByVk, type KeyboardLayoutId } from '../../src/keyboardLayout';
import { FUFU_SKIN, supports3D } from '../../src/fufuSkins';
import {
  KUROFUFU_I18N,
  applyStaticI18n,
  detectInitialLocale,
  persistLocale,
  type Locale,
} from './i18n';
import { keyboardEventToVk } from './webKeyMap';
import type { CollarColorId, KuroFufuEngine3D } from '../../src/fufuEngine3d';

const CURRENT_VERSION = `v${version}`;
const RELEASES_URL = 'https://github.com/hls333555/kurofufu/releases/latest';

let currentLocale: Locale = detectInitialLocale();
let i18n = KUROFUFU_I18N[currentLocale];
const localeListeners: Array<() => void> = [];
let activeReleaseTag = CURRENT_VERSION;
let activeReleaseAssets: ReleaseAssetMap | null = null;

function setLocale(next: Locale, shouldPersist: boolean): void {
  currentLocale = next;
  i18n = applyStaticI18n(next);
  if (shouldPersist) persistLocale(next);
  if (activeReleaseAssets) {
    applyReleaseUI(activeReleaseTag, activeReleaseAssets);
  }
  localeListeners.forEach((fn) => fn());
}

interface ReleaseAssetMap {
  win65: { name: string; primaryUrl: string; ghUrl: string; sizeText: string };
  macos: { name: string; primaryUrl: string; ghUrl: string; sizeText: string };
}

function buildDefaultAssets(): ReleaseAssetMap {
  return {
    win65: { name: '', primaryUrl: RELEASES_URL, ghUrl: RELEASES_URL, sizeText: '' },
    macos: { name: '', primaryUrl: RELEASES_URL, ghUrl: RELEASES_URL, sizeText: '' },
  };
}

function formatBytesMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function applyReleaseUI(tag: string, assets: ReleaseAssetMap): void {
  activeReleaseTag = tag;
  activeReleaseAssets = assets;

  const navPill = document.getElementById('nav-ver-pill');
  if (navPill) navPill.textContent = tag;

  const heroVer = document.getElementById('hero-release-label');
  if (heroVer) heroVer.textContent = i18n.fmt.latestVersion(tag);

  const isMac = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
  const heroBtn = document.getElementById('hero-primary-dl') as HTMLAnchorElement | null;
  const heroLabel = document.getElementById('hero-primary-dl-label');
  if (heroBtn && heroLabel) {
    if (isMac) {
      heroBtn.href = assets.macos.primaryUrl;
      heroLabel.textContent = assets.macos.name ? i18n.fmt.heroDownloadMac(assets.macos.sizeText) : 'GitHub Releases';
    } else {
      heroBtn.href = assets.win65.primaryUrl;
      heroLabel.textContent = assets.win65.name ? i18n.fmt.heroDownloadWin(assets.win65.sizeText) : 'GitHub Releases';
    }
  }

  (Object.keys(assets) as Array<keyof ReleaseAssetMap>).forEach((key) => {
    const item = assets[key];
    const nameEl = document.querySelector(`[data-asset-name="${key}"]`);
    const sizeEl = document.querySelector(`[data-asset-size="${key}"]`);
    const primaryEl = document.querySelector(`[data-dl-primary="${key}"]`) as HTMLAnchorElement | null;
    const ghEl = document.querySelector(`[data-dl-gh="${key}"]`) as HTMLAnchorElement | null;
    if (nameEl) nameEl.textContent = item.name;
    if (sizeEl) sizeEl.textContent = item.sizeText;
    if (primaryEl) primaryEl.href = item.primaryUrl;
    if (ghEl) {
      ghEl.href = item.ghUrl;
      ghEl.dataset.filename = item.name;
      ghEl.dataset.version = tag;
    }
  });
}

interface LiveStatsPayload {
  total_downloads?: number;
  qianyi_downloads?: number;
  today_downloads?: number;
  github_downloads?: number;
  combined_downloads?: number;
  updated_at_cst?: string;
}

function formatCount(n: number): string {
  return Math.max(0, Math.floor(n)).toLocaleString('en-US');
}

function refreshLiveDownloadStats(): void {
  void fetch('/kurofufu/api/stats', { cache: 'no-cache' })
    .then((r) => (r.ok ? (r.json() as Promise<LiveStatsPayload>) : null))
    .then((data) => {
      if (!data) return;
      const qianyiDl =
        typeof data.qianyi_downloads === 'number'
          ? data.qianyi_downloads
          : typeof data.total_downloads === 'number'
            ? data.total_downloads
            : 0;
      const githubDl = typeof data.github_downloads === 'number' ? data.github_downloads : 0;
      const combinedDl =
        typeof data.combined_downloads === 'number' ? data.combined_downloads : qianyiDl + githubDl;
      const todayDl = typeof data.today_downloads === 'number' ? data.today_downloads : 0;

      if (combinedDl > 0) {
        const sep = document.getElementById('site-dl-sep');
        const txt = document.getElementById('site-dl-text');
        if (sep && txt) {
          sep.style.display = '';
          txt.style.display = '';
          txt.textContent = i18n.fmt.totalDownloads(formatCount(combinedDl));
        }
      }

      const totalEl = document.getElementById('live-dl-total');
      const ghEl = document.getElementById('live-dl-github');
      const qyEl = document.getElementById('live-dl-qianyi');
      const todayEl = document.getElementById('live-dl-today');
      const updatedEl = document.getElementById('live-stats-updated');

      if (totalEl) totalEl.textContent = `${formatCount(combinedDl)}`;
      if (ghEl) ghEl.textContent = `${formatCount(githubDl)}`;
      if (qyEl) qyEl.textContent = `${formatCount(qianyiDl)}`;
      if (todayEl) todayEl.textContent = formatCount(todayDl);
      if (updatedEl) {
        const timePart =
          typeof data.updated_at_cst === 'string' && data.updated_at_cst.length >= 19
            ? data.updated_at_cst.slice(11, 19)
            : new Date().toTimeString().slice(0, 8);
        updatedEl.textContent = i18n.fmt.statsUpdated(timePart);
      }
    })
    .catch(() => {});
}

function initDownloadTracking(): void {
  document.querySelectorAll<HTMLAnchorElement>('[data-dl-gh]').forEach((link) => {
    link.addEventListener('click', () => {
      const filename = link.dataset.filename || '';
      const version = link.dataset.version || CURRENT_VERSION;
      if (!filename) return;
      const body = JSON.stringify({ filename, version });
      try {
        if (navigator.sendBeacon) {
          navigator.sendBeacon('/kurofufu/api/track-outbound', new Blob([body], { type: 'application/json' }));
        } else {
          void fetch('/kurofufu/api/track-outbound', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body,
            keepalive: true,
          });
        }
      } catch {
        // Never block outbound navigation
      }
    });
  });
}

async function syncGithubMetadata(): Promise<void> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 4500);
  try {
    const [repoRes, relRes] = await Promise.all([
      fetch('https://api.github.com/repos/hls333555/kurofufu', { signal: controller.signal }),
      fetch('https://api.github.com/repos/hls333555/kurofufu/releases/latest', { signal: controller.signal }),
    ]);

    if (repoRes.ok) {
      const repo = await repoRes.json();
      if (typeof repo.stargazers_count === 'number') {
        const sep = document.getElementById('github-stats-sep');
        const txt = document.getElementById('github-stats-text');
        if (sep && txt) {
          sep.style.display = '';
          txt.style.display = '';
          txt.textContent = `★ ${repo.stargazers_count} Stars`;
        }
      }
    }

    if (relRes.ok) {
      const rel = await relRes.json();
      const tag: string | undefined = rel.tag_name;
      const ghAssets: Array<{ name: string; browser_download_url: string; size: number }> = Array.isArray(rel.assets)
        ? rel.assets
        : [];
      if (tag && ghAssets.length > 0) {
        const defaults = buildDefaultAssets();
        const find = (pred: (n: string) => boolean) => ghAssets.find((a) => pred(a.name));
        const a65 = find((n) => n.endsWith('-x64-setup.exe') && !n.includes('108key'));
        const aMac = find((n) => n.endsWith('-macos-arm64.dmg'));

        const updated: ReleaseAssetMap = {
          win65: a65
            ? { name: a65.name, primaryUrl: a65.browser_download_url, ghUrl: a65.browser_download_url, sizeText: formatBytesMB(a65.size) }
            : defaults.win65,
          macos: aMac
            ? { name: aMac.name, primaryUrl: aMac.browser_download_url, ghUrl: aMac.browser_download_url, sizeText: formatBytesMB(aMac.size) }
            : defaults.macos,
        };
        applyReleaseUI(tag, updated);
      }
    }
  } catch {
    // Keep the releases page available when the GitHub API cannot be reached.
  } finally {
    window.clearTimeout(timer);
  }
}

function initPlayground(): void {
  const canvas = document.getElementById('kurofufu-canvas') as HTMLCanvasElement | null;
  const canvas3d = document.getElementById('kurofufu-canvas-3d') as HTMLCanvasElement | null;
  const viewport = document.getElementById('canvas-viewport') as HTMLDivElement | null;
  if (!canvas || !viewport) return;

  const engine = new KuroFufuEngine(canvas, { embedded: true });
  let engine3d: KuroFufuEngine3D | null = null;
  let loading3d: Promise<void> | null = null;
  let webgl3dBlocked = false;
  let active3d = false;
  let currentCollar: CollarColorId = 'none';
  let headphonesOn = false;
  let orbitMode = false;
  let orbitDragging = false;
  let lastOrbitX = 0;
  let lastOrbitY = 0;

  let currentLayout: KeyboardLayoutId = '65';
  let currentOrient: KeyboardOrientation = 'fufu';
  const currentSkinId = FUFU_SKIN.id;
  let currentTwinTailMode: TwinTailKeyMode = 'smart';
  let currentTwinTailKeyIds: string[] = [...DEFAULT_TWIN_TAIL_KEY_IDS];
  let twinTailPickerOpen = false;
  let twinTailPickerHintOverride: (() => string) | null = null;
  let autoDemoRunning = true;
  let autoDemoTimer: number | null = null;

  const statusPill = document.getElementById('stage-status-pill');
  const stageHint = document.getElementById('stage-hint');
  const webTwinTailPickerBar = document.getElementById('web-twin-tail-picker-bar');
  const webTwinTailPickerTitle = document.getElementById('web-twin-tail-picker-title');
  const btnWebTwinTailPicker = document.getElementById('btn-web-twin-tail-picker');
  const btnWebTwinTailDone = document.getElementById('btn-web-twin-tail-done');
  const webCollarRow = document.getElementById('web-collar-row');
  const btnWebHeadphones = document.getElementById('btn-web-headphones');
  const btnWebOrbit = document.getElementById('btn-web-orbit');

  const wants3D = () =>
    Boolean(canvas3d) &&
    supports3D(currentSkinId) &&
    !twinTailPickerOpen &&
    !webgl3dBlocked;

  const sync3DState = () => {
    if (!engine3d) return;
    engine3d.showKeyBubbles = engine.showKeyBubbles;
    engine3d.setRenderStyle('3d');
    engine3d.setFufuSkin(FUFU_SKIN);
    engine3d.setCollar(currentCollar);
    engine3d.setHeadphones(headphonesOn && currentSkinId !== 'dafeiyu' && currentSkinId !== FUFU_ID);
    engine3d.setKeyboardConfig(currentLayout, currentOrient);
    engine3d.setTwinTailKeyConfig(currentTwinTailMode, currentTwinTailKeyIds);
    engine3d.setPrivacyMode(engine.privacyMode);
  };

  const syncRenderEngine = () => {
    const use3d = wants3D();
    webCollarRow?.classList.toggle('hidden', !use3d || currentSkinId === FUFU_ID);
    btnWebOrbit?.classList.toggle('hidden', !use3d);
    btnWebHeadphones?.classList.toggle('hidden', currentSkinId === 'dafeiyu' || currentSkinId === FUFU_ID);
    if (!use3d) {
      orbitMode = false;
      orbitDragging = false;
      btnWebOrbit?.classList.remove('active');
      viewport.classList.remove('orbit-active', 'orbit-dragging');
      if (active3d) {
        engine3d?.stop();
        canvas3d?.classList.add('hidden');
        canvas.classList.remove('hidden');
        engine.resize();
        engine.start();
        active3d = false;
      }
      return;
    }

    if (engine3d && canvas3d) {
      sync3DState();
      if (!active3d) {
        engine.stop();
        canvas.classList.add('hidden');
        canvas3d.classList.remove('hidden');
        engine3d.resize();
        engine3d.start();
        active3d = true;
      }
      return;
    }

    if (canvas3d && !loading3d) {
      loading3d = import('../../src/fufuEngine3d')
        .then(({ KuroFufuEngine3D }) => {
          engine3d = new KuroFufuEngine3D(canvas3d, { embedded: true });
          sync3DState();
          syncRenderEngine();
        })
        .catch(() => {
          webgl3dBlocked = true;
          syncRenderEngine();
        })
        .finally(() => {
          loading3d = null;
        });
    }
  };

  const updateStatusPill = () => {
    if (!statusPill) return;
    const layoutText = i18n.fmt.layout(currentLayout);
    const orientText = i18n.fmt.orient(currentOrient);
    const modeTag = wants3D() ? '3D' : '2D';
    statusPill.textContent = `${modeTag} · ${layoutText} · ${orientText} · ${i18n.twinTailModeShort[currentTwinTailMode]}`;
  };

  const syncTwinTailUI = () => {
    engine.setTwinTailKeyConfig(currentTwinTailMode, currentTwinTailKeyIds);
    engine3d?.setTwinTailKeyConfig(currentTwinTailMode, currentTwinTailKeyIds);
    document.querySelectorAll<HTMLButtonElement>('[data-web-twin-tail-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.webTwinTailMode === currentTwinTailMode);
    });
    if (btnWebTwinTailPicker) {
      btnWebTwinTailPicker.classList.toggle('active', twinTailPickerOpen);
      btnWebTwinTailPicker.textContent = i18n.fmt.twinTailPickerBtn(twinTailPickerOpen, currentTwinTailKeyIds.length);
    }
    if (webTwinTailPickerBar) {
      webTwinTailPickerBar.classList.toggle('hidden', !twinTailPickerOpen);
    }
    if (stageHint) {
      stageHint.style.display = twinTailPickerOpen ? 'none' : '';
    }
    if (webTwinTailPickerTitle) {
      webTwinTailPickerTitle.textContent = twinTailPickerHintOverride
        ? twinTailPickerHintOverride()
        : i18n.fmt.twinTailPickerTitleDefault(currentTwinTailKeyIds.length);
    }
    updateStatusPill();
  };

  const setTwinTailPickerOpen = (open: boolean) => {
    twinTailPickerOpen = open;
    twinTailPickerHintOverride = null;
    if (open) {
      if (autoDemoRunning) stopAutoDemo();
      currentTwinTailMode = 'custom';
    } else {
      viewport.classList.remove('twin-tail-key-hover');
    }
    engine.setTwinTailPickerActive(open);
    syncRenderEngine();
    syncTwinTailUI();
  };

  const toggleWebTwinTailKey = (specId: string, label?: string) => {
    const idx = currentTwinTailKeyIds.indexOf(specId);
    let added = false;
    if (idx >= 0) {
      currentTwinTailKeyIds.splice(idx, 1);
    } else {
      currentTwinTailKeyIds.push(specId);
      added = true;
    }
    currentTwinTailMode = 'custom';
    const keyText = label || specId.toUpperCase();
    const count = currentTwinTailKeyIds.length;
    twinTailPickerHintOverride = () =>
      added ? i18n.fmt.twinTailKeyAdded(keyText, count) : i18n.fmt.twinTailKeyRemoved(keyText, count);
    syncTwinTailUI();
    if (added) {
      engine.previewTwinTailTap(specId);
    }
  };

  engine.setFufuAppearance(currentSkinId, FUFU_SKIN);
  engine.setKeyboardConfig(currentLayout, currentOrient);
  engine.start();
  syncTwinTailUI();
  syncRenderEngine();

  const ro = new ResizeObserver(() => {
    engine.resize();
    engine3d?.resize();
  });
  ro.observe(viewport);

  // Gaming headset toggle (works in both 3D & 2D!)
  btnWebHeadphones?.addEventListener('click', () => {
    headphonesOn = !headphonesOn;
    btnWebHeadphones.classList.toggle('active', headphonesOn);
    engine.setHeadphones(headphonesOn && currentSkinId !== 'dafeiyu' && currentSkinId !== FUFU_ID);
    engine3d?.setHeadphones(headphonesOn && currentSkinId !== 'dafeiyu' && currentSkinId !== FUFU_ID);
  });

  // 3D collar switcher
  document.querySelectorAll<HTMLButtonElement>('[data-web-collar]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const raw = btn.dataset.webCollar;
      const c: CollarColorId =
        raw === 'red' || raw === 'blue' || raw === 'pink' || raw === 'green' ? raw : 'none';
      currentCollar = c;
      engine3d?.setCollar(c);
      document.querySelectorAll<HTMLButtonElement>('[data-web-collar]').forEach((b) => {
        b.classList.toggle('active', b.dataset.webCollar === c);
      });
    });
  });

  // 360° 3D Orbit toggle
  btnWebOrbit?.addEventListener('click', () => {
    if (!active3d) return;
    orbitMode = !orbitMode;
    btnWebOrbit.classList.toggle('active', orbitMode);
    viewport.classList.toggle('orbit-active', orbitMode);
    if (!orbitMode) {
      orbitDragging = false;
      viewport.classList.remove('orbit-dragging');
      engine3d?.resetOrbit();
    }
  });

  // Layout & Orientation buttons
  const setLayout = (layout: KeyboardLayoutId) => {
    currentLayout = layout;
    engine.setKeyboardConfig(currentLayout, currentOrient);
    engine3d?.setKeyboardConfig(currentLayout, currentOrient);
    document.querySelectorAll('[data-layout]').forEach((el) => {
      el.classList.toggle('active', (el as HTMLElement).dataset.layout === layout);
    });
    updateStatusPill();
  };

  const setOrient = (orient: KeyboardOrientation) => {
    currentOrient = orient;
    engine.setKeyboardConfig(currentLayout, currentOrient);
    engine3d?.setKeyboardConfig(currentLayout, currentOrient);
    document.querySelectorAll('[data-orient]').forEach((el) => {
      el.classList.toggle('active', (el as HTMLElement).dataset.orient === orient);
    });
    updateStatusPill();
  };

  document.querySelectorAll<HTMLButtonElement>('[data-layout]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      const val = btn.dataset.layout === '108' ? '108' : '65';
      setLayout(val);
    });
  });

  document.querySelectorAll('[data-orient]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = (btn as HTMLElement).dataset.orient === 'viewer' ? 'viewer' : 'fufu';
      setOrient(val);
    });
  });

  // Tail key mode pills & visual keycap picker controls
  document.querySelectorAll<HTMLButtonElement>('[data-web-twin-tail-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.webTwinTailMode;
      if (val === 'smart' || val === 'custom' || val === 'edge' || val === 'off') {
        currentTwinTailMode = val;
        if (val !== 'custom' && twinTailPickerOpen) {
          setTwinTailPickerOpen(false);
        } else {
          syncTwinTailUI();
        }
      }
    });
  });

  btnWebTwinTailPicker?.addEventListener('click', () => {
    setTwinTailPickerOpen(!twinTailPickerOpen);
  });

  btnWebTwinTailDone?.addEventListener('click', (e) => {
    e.stopPropagation();
    setTwinTailPickerOpen(false);
  });

  webTwinTailPickerBar?.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
  });

  webTwinTailPickerBar?.addEventListener('click', (e) => {
    const presetBtn = (e.target as HTMLElement).closest<HTMLElement>('[data-web-twin-tail-preset]');
    if (!presetBtn) return;
    e.stopPropagation();
    const preset = presetBtn.dataset.webTwinTailPreset;
    if (preset === 'office') {
      currentTwinTailKeyIds = [...TWIN_TAIL_KEY_PRESETS.office.ids];
      const count = currentTwinTailKeyIds.length;
      twinTailPickerHintOverride = () => i18n.fmt.twinTailPresetApplied('office', count);
    } else if (preset === 'rightFn') {
      currentTwinTailKeyIds = [...TWIN_TAIL_KEY_PRESETS.rightFn.ids];
      const count = currentTwinTailKeyIds.length;
      twinTailPickerHintOverride = () => i18n.fmt.twinTailPresetApplied('rightFn', count);
    } else if (preset === 'edgeMods') {
      currentTwinTailKeyIds = [...TWIN_TAIL_KEY_PRESETS.edgeMods.ids];
      const count = currentTwinTailKeyIds.length;
      twinTailPickerHintOverride = () => i18n.fmt.twinTailPresetApplied('edgeMods', count);
    } else if (preset === 'clear') {
      currentTwinTailKeyIds = [];
      twinTailPickerHintOverride = () => i18n.fmt.twinTailCleared();
    }
    currentTwinTailMode = 'custom';
    syncTwinTailUI();
    if (currentTwinTailKeyIds.length > 0) {
      engine.previewTwinTailTap(currentTwinTailKeyIds[0]);
    }
  });

  // Backdrop switcher (Dark / Light desktop wallpaper preview)
  document.querySelectorAll('[data-backdrop]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = (btn as HTMLElement).dataset.backdrop === 'light' ? 'light' : 'dark';
      viewport.classList.toggle('backdrop-light', mode === 'light');
      viewport.classList.toggle('backdrop-dark', mode === 'dark');
      document.querySelectorAll('[data-backdrop]').forEach((b) => {
        b.classList.toggle('active', (b as HTMLElement).dataset.backdrop === mode);
      });
    });
  });

  // Bubbles & Purr toggles
  const btnBubbles = document.getElementById('btn-bubbles');
  if (btnBubbles) {
    btnBubbles.addEventListener('click', () => {
      engine.showKeyBubbles = !engine.showKeyBubbles;
      if (engine3d) engine3d.showKeyBubbles = engine.showKeyBubbles;
      btnBubbles.classList.toggle('active', engine.showKeyBubbles);
    });
  }

  let purrEnabled = true;
  const btnPurr = document.getElementById('btn-purr');
  if (btnPurr) {
    btnPurr.addEventListener('click', () => {
      purrEnabled = !purrEnabled;
      fufuAudio.setEnabled(purrEnabled);
      btnPurr.classList.toggle('active', purrEnabled);
    });
  }

  // Password privacy interactive demo (manual toggle OR focusing the real <input type="password">)
  const btnPrivacy = document.getElementById('btn-privacy-demo');
  const pwdInput = document.getElementById('web-pwd-test') as HTMLInputElement | null;
  let manualPrivacyPinned = false;
  let pwdInputFocused = false;
  const syncPrivacyState = () => {
    const active = manualPrivacyPinned || pwdInputFocused;
    engine.setPrivacyMode(active);
    engine3d?.setPrivacyMode(active);
    if (btnPrivacy) {
      btnPrivacy.classList.toggle('active', active);
      btnPrivacy.textContent = i18n.fmt.privacyBtn(active);
    }
  };
  if (btnPrivacy) {
    btnPrivacy.addEventListener('click', () => {
      manualPrivacyPinned = !manualPrivacyPinned;
      if (manualPrivacyPinned && autoDemoRunning) stopAutoDemo();
      syncPrivacyState();
    });
  }
  if (pwdInput) {
    pwdInput.addEventListener('focus', () => {
      pwdInputFocused = true;
      if (autoDemoRunning) stopAutoDemo();
      syncPrivacyState();
    });
    pwdInput.addEventListener('blur', () => {
      pwdInputFocused = false;
      syncPrivacyState();
    });
    pwdInput.addEventListener('keydown', () => {
      engine.onPrivacyTyping();
      engine3d?.onPrivacyTyping();
    });
  }

  // Preview expressions in the regular playground mode.
  const prepareEmotionDemo = () => {
    if (autoDemoRunning) stopAutoDemo();
    if (twinTailPickerOpen) setTwinTailPickerOpen(false);
    if (manualPrivacyPinned) {
      manualPrivacyPinned = false;
      syncPrivacyState();
    }
  };
  document.getElementById('btn-curious-demo')?.addEventListener('click', () => {
    prepareEmotionDemo();
    engine.triggerCuriousDemo(3600);
    engine3d?.triggerCuriousDemo(3.6);
  });
  document.getElementById('btn-cross-demo')?.addEventListener('click', () => {
    prepareEmotionDemo();
    engine.triggerCrossDemo();
    engine3d?.triggerCrossDemo();
  });
  document.getElementById('btn-sleep-demo')?.addEventListener('click', () => {
    prepareEmotionDemo();
    engine.triggerSleepDemo();
    engine3d?.triggerSleepDemo();
  });

  // Scale slider (20% - 150%)
  const scaleSlider = document.getElementById('web-scale-slider') as HTMLInputElement | null;
  const scaleValBtn = document.getElementById('web-scale-val');
  const applyScalePct = (pct: number) => {
    const clamped = Math.max(20, Math.min(150, Math.round(pct)));
    engine.setRenderScale(clamped / 100);
    engine3d?.setRenderScale(clamped / 100);
    if (scaleSlider) scaleSlider.value = String(clamped);
    if (scaleValBtn) scaleValBtn.textContent = `${clamped}%`;
  };
  if (scaleSlider) {
    scaleSlider.addEventListener('input', () => applyScalePct(Number(scaleSlider.value)));
  }
  if (scaleValBtn) {
    scaleValBtn.addEventListener('click', () => applyScalePct(100));
  }

  // Auto-demo choreography (stops immediately when user starts typing/clicking)
  const btnAutoDemo = document.getElementById('btn-auto-demo');
  const DEMO_SCRIPT: Array<{ type: 'key'; vk: number; hold: number; gap: number } | { type: 'mouse'; btn: 'left' | 'right'; hold: number; gap: number }> = [
    { type: 'key', vk: 0x4b, hold: 90, gap: 165 }, // K
    { type: 'key', vk: 0x55, hold: 85, gap: 155 }, // U
    { type: 'key', vk: 0x52, hold: 90, gap: 160 }, // R
    { type: 'key', vk: 0x4f, hold: 85, gap: 170 }, // O
    { type: 'key', vk: 0x46, hold: 90, gap: 160 }, // F
    { type: 'key', vk: 0x55, hold: 85, gap: 155 }, // U
    { type: 'key', vk: 0x46, hold: 90, gap: 160 }, // F
    { type: 'key', vk: 0x55, hold: 95, gap: 220 }, // U
    { type: 'key', vk: 0x20, hold: 90, gap: 260 }, // Space
    { type: 'mouse', btn: 'left', hold: 240, gap: 360 },
    { type: 'mouse', btn: 'right', hold: 240, gap: 420 },
    { type: 'key', vk: 0x48, hold: 80, gap: 150 }, // H
    { type: 'key', vk: 0x49, hold: 85, gap: 180 }, // I
    { type: 'key', vk: 0x0d, hold: 110, gap: 680 }, // Enter
  ];
  let demoStep = 0;

  const stopAutoDemo = () => {
    autoDemoRunning = false;
    if (autoDemoTimer !== null) {
      window.clearTimeout(autoDemoTimer);
      autoDemoTimer = null;
    }
    if (btnAutoDemo) {
      btnAutoDemo.classList.remove('active');
      btnAutoDemo.textContent = i18n.fmt.autoDemoBtn(false);
    }
  };

  const runDemoTick = () => {
    if (!autoDemoRunning) return;
    const item = DEMO_SCRIPT[demoStep % DEMO_SCRIPT.length];
    demoStep += 1;
    if (item.type === 'key') {
      engine.onKeyDown(item.vk, false);
      engine3d?.onKeyDown(item.vk, false);
      window.setTimeout(() => {
        engine.onKeyUp(item.vk);
        engine3d?.onKeyUp(item.vk);
      }, item.hold);
    } else {
      engine.onMouseDown(item.btn);
      engine3d?.onMouseDown(item.btn);
      window.setTimeout(() => {
        engine.onMouseUp(item.btn);
        engine3d?.onMouseUp(item.btn);
      }, item.hold);
    }
    autoDemoTimer = window.setTimeout(runDemoTick, item.gap);
  };

  const startAutoDemo = () => {
    if (autoDemoTimer !== null) window.clearTimeout(autoDemoTimer);
    autoDemoRunning = true;
    if (btnAutoDemo) {
      btnAutoDemo.classList.add('active');
      btnAutoDemo.textContent = i18n.fmt.autoDemoBtn(true);
    }
    autoDemoTimer = window.setTimeout(runDemoTick, 240);
  };

  localeListeners.push(() => {
    syncTwinTailUI();
    syncPrivacyState();
    if (btnAutoDemo) {
      btnAutoDemo.textContent = i18n.fmt.autoDemoBtn(autoDemoRunning);
    }
  });

  if (btnAutoDemo) {
    btnAutoDemo.addEventListener('click', () => {
      if (autoDemoRunning) stopAutoDemo();
      else startAutoDemo();
    });
  }

  // Dedicated L/R Mouse Demo button (great for mobile visitors!)
  const btnMouseDemo = document.getElementById('btn-mouse-demo');
  if (btnMouseDemo) {
    btnMouseDemo.addEventListener('click', () => {
      stopAutoDemo();
      engine.onMouseDown('left');
      engine3d?.onMouseDown('left');
      window.setTimeout(() => {
        engine.onMouseUp('left');
        engine3d?.onMouseUp('left');
        window.setTimeout(() => {
          engine.onMouseDown('right');
          engine3d?.onMouseDown('right');
          window.setTimeout(() => {
            engine.onMouseUp('right');
            engine3d?.onMouseUp('right');
          }, 320);
        }, 120);
      }, 320);
    });
  }

  // Real physical keyboard interaction
  window.addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (engine.privacyMode) {
      if (autoDemoRunning) stopAutoDemo();
      engine.onPrivacyTyping();
      engine3d?.onPrivacyTyping();
      return;
    }
    const vk = keyboardEventToVk(e);
    if (vk !== null) {
      if (autoDemoRunning) stopAutoDemo();
      if (twinTailPickerOpen) {
        if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
          e.preventDefault();
        }
        if (!e.repeat) {
          const spec = resolveKeyByVk(vk, currentLayout);
          if (spec) {
            toggleWebTwinTailKey(spec.id, spec.bubble || spec.label);
          }
        }
        return;
      }
      engine.onKeyDown(vk, e.repeat);
      engine3d?.onKeyDown(vk, e.repeat);
    }
  });

  window.addEventListener('keyup', (e) => {
    if (twinTailPickerOpen) return;
    const vk = keyboardEventToVk(e);
    if (vk !== null) {
      engine.onKeyUp(vk);
      engine3d?.onKeyUp(vk);
    }
  });

  // Full-window silky eye tracking + stage-scoped mouse move & petting (zero snap-back at canvas border!)
  window.addEventListener('pointermove', (e) => {
    if (active3d && orbitMode && orbitDragging) {
      const dx = e.clientX - lastOrbitX;
      const dy = e.clientY - lastOrbitY;
      lastOrbitX = e.clientX;
      lastOrbitY = e.clientY;
      engine3d?.addOrbitDelta(-dx * 0.45, dy * 0.30);
      return;
    }

    const rect = viewport.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return;
    const insideViewport =
      e.clientX >= rect.left &&
      e.clientX <= rect.right &&
      e.clientY >= rect.top &&
      e.clientY <= rect.bottom;

    if (active3d && engine3d) {
      const overHead = engine3d.onPointerMove(e.clientX, e.clientY, insideViewport, !orbitMode);
      viewport.classList.toggle('petting', overHead && !orbitMode);
      return;
    }

    if (twinTailPickerOpen) {
      if (insideViewport) {
        const hit = engine.hitTestKeyAtClientPoint(e.clientX, e.clientY);
        engine.setTwinTailPickerHover(hit ? hit.id : null);
        viewport.classList.toggle('twin-tail-key-hover', Boolean(hit));
      } else {
        engine.setTwinTailPickerHover(null);
        viewport.classList.remove('twin-tail-key-hover');
      }
      viewport.classList.remove('petting');
      return;
    }

    const point = engine.clientPointToLogical(e.clientX, e.clientY);
    if (!point) return;
    const { w: lw, h: lh } = engine.getLogicalSize();
    const relX = point.x / lw;
    const relY = point.y / lh;

    // Fufu head/body zone for intentional head petting (only inside the canvas stage)
    const overHead =
      insideViewport && relX >= 0.30 && relX <= 0.72 && relY >= 0.14 && relY <= 0.52;
    viewport.classList.toggle('petting', overHead);
    engine.onWindowCursor(relX, relY, overHead);
    // Feed consistent CSS-pixel/1440 speed across the ENTIRE browser window so laser-pointer Curious mode works anywhere (~1325 px/s)
    engine.onPointerSpeedSample(e.clientX / 1440, e.clientY / 1440);

    if (insideViewport) {
      const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
      const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
      engine.onGlobalMouseMove(nx, ny);
    }
  });

  viewport.addEventListener('pointerleave', () => {
    viewport.classList.remove('petting');
    viewport.classList.remove('twin-tail-key-hover');
    engine.setTwinTailPickerHover(null);
  });

  viewport.addEventListener('pointerdown', (e) => {
    if (active3d && orbitMode) {
      orbitDragging = true;
      lastOrbitX = e.clientX;
      lastOrbitY = e.clientY;
      viewport.classList.add('orbit-dragging');
      viewport.setPointerCapture(e.pointerId);
      return;
    }
    if (autoDemoRunning) stopAutoDemo();
    if (twinTailPickerOpen && e.button === 0) {
      const hit = engine.hitTestKeyAtClientPoint(e.clientX, e.clientY);
      if (hit) {
        e.preventDefault();
        toggleWebTwinTailKey(hit.id, hit.bubble || hit.label);
        return;
      }
    }
    const btnName = e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left';
    engine.onMouseDown(btnName);
    engine3d?.onMouseDown(btnName);
  });

  window.addEventListener('pointerup', (e) => {
    if (orbitDragging) {
      orbitDragging = false;
      viewport.classList.remove('orbit-dragging');
      return;
    }
    const btnName = e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left';
    engine.onMouseUp(btnName);
    engine3d?.onMouseUp(btnName);
  });

  viewport.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });

  viewport.addEventListener('wheel', () => {
    engine.onMouseWheel();
    engine3d?.onMouseWheel();
  }, { passive: true });

  // Kick off gentle live demo on load!
  startAutoDemo();
}

function initPolish(): void {
  // Pointer specular highlight on stage cards
  document.querySelectorAll('.stage-card').forEach((card) => {
    card.addEventListener('pointermove', (e) => {
      const ev = e as PointerEvent;
      const rect = card.getBoundingClientRect();
      (card as HTMLElement).style.setProperty('--mx', `${ev.clientX - rect.left}px`);
      (card as HTMLElement).style.setProperty('--my', `${ev.clientY - rect.top}px`);
    });
  });

  // Scroll reveal (low threshold so tall sections on mobile & hash jumps never stay hidden)
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) entry.target.classList.add('visible');
      });
    },
    { threshold: 0.01 }
  );
  document.querySelectorAll('.reveal').forEach((el) => observer.observe(el));

  if (window.location.hash) {
    const target = document.querySelector(window.location.hash);
    if (target) {
      target.classList.add('visible');
      target.closest('.reveal')?.classList.add('visible');
    }
  }
}

function initLanguageSwitcher(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lang = btn.dataset.lang;
      if (lang === 'zh' || lang === 'en' || lang === 'ja') {
        setLocale(lang, true);
      }
    });
  });
}

interface GrowthPoint {
  ts: number;
  label: string;
  short: string;
  downloads: number;
  cdn_downloads?: number;
  stars: number;
}

interface GrowthSeries {
  total_downloads: number;
  cdn_downloads: number;
  github_downloads: number;
  today_downloads: number;
  stars: number;
  forks: number;
  step_hours: number;
  updated_at_cst: string;
  points: GrowthPoint[];
}

function niceAxisMax(v: number): number {
  if (v <= 10) return Math.max(4, Math.ceil(v / 2) * 2);
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const norm = v / exp;
  const step =
    norm <= 1.2 ? 1.2
    : norm <= 1.5 ? 1.5
    : norm <= 2 ? 2
    : norm <= 2.5 ? 2.5
    : norm <= 3 ? 3
    : norm <= 4 ? 4
    : norm <= 5 ? 5
    : norm <= 6 ? 6
    : norm <= 8 ? 8
    : 10;
  return Math.max(v, Math.ceil(step * exp));
}

function fmtCompactNum(v: number): string {
  if (v >= 10000) return `${(v / 1000).toFixed(1)}k`;
  if (v >= 1000) return v % 100 === 0 ? `${Math.round(v / 1000)}k` : `${(v / 1000).toFixed(2)}k`;
  return String(v);
}

function buildSmoothCurvePath(coords: Array<[number, number]>): string {
  if (coords.length === 0) return '';
  if (coords.length === 1) return `M ${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)}`;
  const parts = [`M ${coords[0][0].toFixed(1)} ${coords[0][1].toFixed(1)}`];
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[Math.max(0, i - 1)];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[Math.min(coords.length - 1, i + 2)];
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const loY = Math.min(p1[1], p2[1]);
    const hiY = Math.max(p1[1], p2[1]);
    const c1y = Math.max(loY, Math.min(hiY, p1[1] + (p2[1] - p0[1]) / 6));
    const c2y = Math.max(loY, Math.min(hiY, p2[1] - (p3[1] - p1[1]) / 6));
    parts.push(`C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`);
  }
  return parts.join(' ');
}

function initGrowthChart(): void {
  const svg = document.getElementById('growth-chart-svg') as SVGSVGElement | null;
  const stage = document.getElementById('growth-chart-stage');
  const tooltip = document.getElementById('growth-tooltip');
  const ttTime = document.getElementById('growth-tt-time');
  const ttDl = document.getElementById('growth-tt-dl');
  const ttStars = document.getElementById('growth-tt-stars');
  const kpiDl = document.getElementById('growth-kpi-dl');
  const kpiStars = document.getElementById('growth-kpi-stars');
  const updatedEl = document.getElementById('growth-updated');
  if (!svg || !stage) return;

  let cachedSeries: GrowthSeries | null = null;
  let mode: 'both' | 'downloads' | 'stars' = 'both';
  let dlCoords: Array<[number, number]> = [];
  let starCoords: Array<[number, number]> = [];

  const W = 920;
  const H = 330;
  const padL = 66;
  const padR = 62;
  const padT = 26;
  const padB = 42;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const baseY = padT + plotH;

  const renderUpdatedText = () => {
    if (!updatedEl || !cachedSeries) return;
    const timePart = (cachedSeries.updated_at_cst || '').slice(5, 16) || cachedSeries.updated_at_cst;
    updatedEl.textContent = i18n.fmt.statsUpdated(timePart);
  };

  const renderChart = () => {
    if (!cachedSeries || !cachedSeries.points || cachedSeries.points.length === 0) return;
    const pts = cachedSeries.points;
    if (kpiDl) kpiDl.textContent = cachedSeries.total_downloads.toLocaleString();
    if (kpiStars) kpiStars.textContent = `★ ${cachedSeries.stars.toLocaleString()}`;
    renderUpdatedText();

    const dlMax = niceAxisMax(Math.max(10, cachedSeries.total_downloads, ...pts.map((p) => p.downloads)));
    const stMax = niceAxisMax(Math.max(10, cachedSeries.stars, ...pts.map((p) => p.stars)));

    const showDl = mode === 'both' || mode === 'downloads';
    const showSt = mode === 'both' || mode === 'stars';

    const n = pts.length;
    dlCoords = pts.map((p, idx) => {
      const x = n > 1 ? padL + (plotW * idx) / (n - 1) : padL + plotW / 2;
      const y = padT + plotH * (1 - p.downloads / dlMax);
      return [x, y];
    });
    starCoords = pts.map((p, idx) => {
      const x = n > 1 ? padL + (plotW * idx) / (n - 1) : padL + plotW / 2;
      const y = padT + plotH * (1 - p.stars / stMax);
      return [x, y];
    });

    const dlPath = buildSmoothCurvePath(dlCoords);
    const stPath = buildSmoothCurvePath(starCoords);
    const dlArea = `${dlPath} L ${dlCoords[n - 1][0].toFixed(1)} ${baseY.toFixed(1)} L ${dlCoords[0][0].toFixed(1)} ${baseY.toFixed(1)} Z`;
    const stArea = `${stPath} L ${starCoords[n - 1][0].toFixed(1)} ${baseY.toFixed(1)} L ${starCoords[0][0].toFixed(1)} ${baseY.toFixed(1)} Z`;

    const gridParts: string[] = [];
    for (let i = 0; i <= 4; i++) {
      const frac = i / 4;
      const y = padT + plotH * (1 - frac);
      const dash = i === 0 ? '' : ' stroke-dasharray="4 4"';
      gridParts.push(
        `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="rgba(255,255,255,0.08)" stroke-width="1"${dash}/>`
      );
      if (showDl) {
        gridParts.push(
          `<text x="${padL - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#c8f538" font-size="11.5" font-weight="600">${fmtCompactNum(Math.round(dlMax * frac))}</text>`
        );
      }
      if (showSt) {
        gridParts.push(
          `<text x="${W - padR + 10}" y="${(y + 4).toFixed(1)}" text-anchor="start" fill="#fbbf24" font-size="11.5" font-weight="600">${fmtCompactNum(Math.round(stMax * frac))}</text>`
        );
      }
    }

    const xLabels: string[] = [];
    const labelCount = Math.min(6, n);
    const seen = new Set<number>();
    for (let k = 0; k < labelCount; k++) {
      const idx = Math.round((k * (n - 1)) / Math.max(1, labelCount - 1));
      if (seen.has(idx)) continue;
      seen.add(idx);
      const x = dlCoords[idx][0];
      xLabels.push(
        `<text x="${x.toFixed(1)}" y="${(baseY + 24).toFixed(1)}" text-anchor="middle" fill="#94a3b8" font-size="11">${pts[idx].short || pts[idx].label}</text>`
      );
    }

    const lastDl = dlCoords[n - 1];
    const lastSt = starCoords[n - 1];

    svg.innerHTML = `
      <defs>
        <linearGradient id="gDlGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#c8f538" stop-opacity="0.30"/>
          <stop offset="100%" stop-color="#c8f538" stop-opacity="0.01"/>
        </linearGradient>
        <linearGradient id="gStGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#fbbf24" stop-opacity="0.24"/>
          <stop offset="100%" stop-color="#fbbf24" stop-opacity="0.01"/>
        </linearGradient>
      </defs>
      ${gridParts.join('')}
      ${showSt ? `<path d="${stArea}" fill="url(#gStGrad)"/>` : ''}
      ${showDl ? `<path d="${dlArea}" fill="url(#gDlGrad)"/>` : ''}
      ${showSt ? `<path d="${stPath}" fill="none" stroke="#fbbf24" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
      ${showDl ? `<path d="${dlPath}" fill="none" stroke="#c8f538" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
      ${showDl ? `<circle cx="${lastDl[0].toFixed(1)}" cy="${lastDl[1].toFixed(1)}" r="8" fill="#c8f538" opacity="0.22"/><circle cx="${lastDl[0].toFixed(1)}" cy="${lastDl[1].toFixed(1)}" r="4.2" fill="#c8f538" stroke="#0d111a" stroke-width="2"/>` : ''}
      ${showSt ? `<circle cx="${lastSt[0].toFixed(1)}" cy="${lastSt[1].toFixed(1)}" r="8" fill="#fbbf24" opacity="0.24"/><circle cx="${lastSt[0].toFixed(1)}" cy="${lastSt[1].toFixed(1)}" r="4.2" fill="#fbbf24" stroke="#0d111a" stroke-width="2"/>` : ''}
      <line id="growth-crosshair" x1="0" y1="${padT}" x2="0" y2="${baseY}" stroke="rgba(255,255,255,0.28)" stroke-width="1" stroke-dasharray="3 3" visibility="hidden"/>
      <circle id="growth-hover-dl" cx="0" cy="0" r="5" fill="#c8f538" stroke="#0b0e16" stroke-width="2" visibility="hidden"/>
      <circle id="growth-hover-st" cx="0" cy="0" r="5" fill="#fbbf24" stroke="#0b0e16" stroke-width="2" visibility="hidden"/>
      ${xLabels.join('')}
    `;
  };

  const handlePointer = (clientX: number) => {
    if (!cachedSeries || cachedSeries.points.length === 0 || !tooltip) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((clientX - rect.left) / rect.width) * W;
    const clampedX = Math.max(padL, Math.min(W - padR, svgX));
    const frac = (clampedX - padL) / plotW;
    const idx = Math.max(0, Math.min(cachedSeries.points.length - 1, Math.round(frac * (cachedSeries.points.length - 1))));
    const pt = cachedSeries.points[idx];
    const [dx, dy] = dlCoords[idx];
    const [sx, sy] = starCoords[idx];

    const cross = svg.getElementById('growth-crosshair');
    const hDl = svg.getElementById('growth-hover-dl');
    const hSt = svg.getElementById('growth-hover-st');
    const showDl = mode === 'both' || mode === 'downloads';
    const showSt = mode === 'both' || mode === 'stars';

    if (cross) {
      cross.setAttribute('x1', dx.toFixed(1));
      cross.setAttribute('x2', dx.toFixed(1));
      cross.setAttribute('visibility', 'visible');
    }
    if (hDl) {
      hDl.setAttribute('cx', dx.toFixed(1));
      hDl.setAttribute('cy', dy.toFixed(1));
      hDl.setAttribute('visibility', showDl ? 'visible' : 'hidden');
    }
    if (hSt) {
      hSt.setAttribute('cx', sx.toFixed(1));
      hSt.setAttribute('cy', sy.toFixed(1));
      hSt.setAttribute('visibility', showSt ? 'visible' : 'hidden');
    }

    if (ttTime) ttTime.textContent = `${pt.label} (UTC+8)`;
    if (ttDl) ttDl.textContent = pt.downloads.toLocaleString();
    if (ttStars) ttStars.textContent = `★ ${pt.stars.toLocaleString()}`;
    tooltip.classList.remove('hidden');

    const stageRect = stage.getBoundingClientRect();
    const pxX = ((dx / W) * rect.width) + (rect.left - stageRect.left);
    const ttW = tooltip.offsetWidth || 180;
    const leftPos = pxX + ttW + 24 > stageRect.width ? Math.max(10, pxX - ttW - 16) : Math.min(stageRect.width - ttW - 10, pxX + 16);
    tooltip.style.left = `${leftPos.toFixed(0)}px`;
  };

  const hideHover = () => {
    tooltip?.classList.add('hidden');
    svg.getElementById('growth-crosshair')?.setAttribute('visibility', 'hidden');
    svg.getElementById('growth-hover-dl')?.setAttribute('visibility', 'hidden');
    svg.getElementById('growth-hover-st')?.setAttribute('visibility', 'hidden');
  };

  stage.addEventListener('pointermove', (e) => handlePointer((e as PointerEvent).clientX));
  stage.addEventListener('pointerleave', hideHover);

  document.querySelectorAll<HTMLButtonElement>('[data-growth-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.growthMode;
      if (m === 'both' || m === 'downloads' || m === 'stars') {
        mode = m;
        document.querySelectorAll<HTMLButtonElement>('[data-growth-mode]').forEach((b) => {
          b.classList.toggle('active', b.dataset.growthMode === mode);
        });
        hideHover();
        renderChart();
      }
    });
  });

  const syncHeroGrowthMeta = () => {
    if (!cachedSeries) return;
    if (typeof cachedSeries.stars === 'number' && cachedSeries.stars > 0) {
      const stSep = document.getElementById('github-stats-sep');
      const stTxt = document.getElementById('github-stats-text');
      if (stSep && stTxt) {
        stSep.style.display = '';
        stTxt.style.display = '';
        stTxt.textContent = `★ ${formatCount(cachedSeries.stars)} Stars`;
      }
    }
    if (typeof cachedSeries.total_downloads === 'number' && cachedSeries.total_downloads > 0) {
      const dlSep = document.getElementById('site-dl-sep');
      const dlTxt = document.getElementById('site-dl-text');
      if (dlSep && dlTxt) {
        dlSep.style.display = '';
        dlTxt.style.display = '';
        dlTxt.textContent = i18n.fmt.totalDownloads(formatCount(cachedSeries.total_downloads));
      }
    }
  };

  const refresh = async () => {
    try {
      const res = await fetch('/kurofufu/api/growth', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as GrowthSeries;
      if (data && Array.isArray(data.points) && data.points.length > 0) {
        cachedSeries = data;
        renderChart();
        syncHeroGrowthMeta();
      }
    } catch {
      // Keep last rendered chart on transient network errors
    }
  };

  localeListeners.push(() => {
    renderUpdatedText();
    syncHeroGrowthMeta();
  });

  void refresh();
  window.setInterval(() => {
    void refresh();
  }, 60_000);
}

applyReleaseUI(CURRENT_VERSION, buildDefaultAssets());
initDownloadTracking();
initPlayground();
initLanguageSwitcher();
initGrowthChart();
setLocale(currentLocale, false);
initPolish();
void syncGithubMetadata();
