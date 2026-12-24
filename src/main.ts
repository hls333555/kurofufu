import { preferUpdate, type UpdateInfo } from './updateInfo';
import { FUFU_ID } from './fufuMotion';
import { mcp as mcpAvailable } from './features.json';
import './style.css';
import { windowContentReady } from './windowMotion';
import { setPanelVisible } from './panelFade';
import { AgentCompanion, type CompanionStatus } from './agentCompanion';
import { type CompanionSettings, bindCompanionMenu, saveMenuSettings, syncCompanionMenu, watchCompanionStartError } from './companionMenu';
import { CodexThreadStack } from './codexThreadStack';
import { CODEX_POPUP_TITLE_EVENT, type CodexThread } from './codexThreadRow';
import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  DEFAULT_TWIN_TAIL_KEY_IDS,
  KuroFufuEngine,
  type KeyboardOrientation,
  type TwinTailKeyMode,
} from './fufuEngine';
import { hitsFufuHead, type FufuHeadHitRegion, type HeadAlphaMask } from './fufuHeadHit';
import { FUFU_SKIN, supports3D } from './fufuSkins';
import { bindQuickLaunchMenu, syncQuickLaunchMenu } from './quickLaunchMenu';
import { clearQuickLaunchFeedback, getQuickLaunchFeedback, showQuickLaunchFeedback, syncQuickLaunchIcon } from './quickLaunchFeedback';
import {
  getKeyboardLayout,
  resolveKeyByVk,
  type KeyboardLayoutDef,
  type KeyboardLayoutId,
  type KeySpec,
} from './keyboardLayout';
import type { CollarColorId, KuroFufuEngine3D } from './fufuEngine3d';
import {
  applyDomTranslations,
  isMacPlatform,
  normalizeLanguageSetting,
  setActiveLocale,
  t,
} from './i18n';

type DesktopRenderMode = '2d' | '3d';
type HeadphoneMode = 'auto' | 'on' | 'off';

interface AppSettings extends CompanionSettings {
  x: number | null;
  y: number | null;
  scale: number;
  alwaysOnTop: boolean;
  clickThroughLocked: boolean;
  showKeyBubbles: boolean;
  quickLaunchApp?: string;
  autostart: boolean;
  fufuBreed: string;
  mcpEnabled: boolean;
  mcpPort: number;
  keyboardLayout: KeyboardLayoutId;
  keyboardOrientation: KeyboardOrientation;
  privacyPasswordGuard: boolean;
  twinTailKeyMode: TwinTailKeyMode;
  twinTailKeyIds: string[];
  obsEnabled?: boolean;
  obsPort?: number;
  obsHidePet?: boolean;
  renderMode?: DesktopRenderMode;
  collarColor?: CollarColorId;
  headphoneMode?: HeadphoneMode;
  fpsCap?: number;
  language?: string;
}

type InputEvent =
  | { kind: 'keyDown'; vk: number; scan: number; repeat: boolean }
  | { kind: 'keyUp'; vk: number; scan: number }
  | { kind: 'mouseDown'; button: string }
  | { kind: 'mouseUp'; button: string }
  | { kind: 'mouseWheel'; delta: number }
  | { kind: 'mouseMove'; x: number; y: number; nx: number; ny: number }
  | { kind: 'privacyTyping' };

interface WindowCursorInfo {
  relX: number;
  relY: number;
  insideWindow: boolean;
  overFufu: boolean;
  altOverride?: boolean;
  codexHeaderPoint?: [number, number];
}

interface UpdateProgressEvent {
  fraction?: number;
  stage: string;
  message: string;
  info: UpdateInfo | null;
}

const DISMISSED_UPDATE_STORAGE_KEY = 'kurofufu_dismissed_update_version';

function loadDismissedVersion(): string | null {
  try {
    const saved = window.localStorage.getItem(DISMISSED_UPDATE_STORAGE_KEY)
      ?? window.localStorage.getItem('kurocat_dismissed_update_version');
    return saved && saved.trim() ? saved.trim() : null;
  } catch {
    return null;
  }
}

function saveDismissedVersion(version: string): void {
  try {
    window.localStorage.setItem(DISMISSED_UPDATE_STORAGE_KEY, version);
  } catch {
    // Ignore storage quota/sandbox errors
  }
}

let appVersion = '1.1.0';
let latestUpdateInfo: UpdateInfo | null = null;
let updateBusy = false;
let dismissedVersion: string | null = loadDismissedVersion();
const INSTALL_VERSION_KEY = 'kurofufu_installing_version';
let installing = false;
let pendingOffer: boolean | undefined;
let progressDismissed = false;
let offerMinimized = false;
type UpdateToastKind = 'installed' | 'update' | 'download' | 'transient' | 'companion-error';
let currentToastKind: UpdateToastKind | null = null;
let toastAutoHideTimer: number | null = null;
let sliderDragging = false;
let altOverride = false;
let lastKnownLockState: boolean | null = null;
let syncWin7OverlayFn: ((focusMenu?: boolean) => void) | null = null;
let twinTailPickerOpen = false;
let twinTailPickerLoading = false;
let twinTailPickerSaving = false;
let twinTailPickerSelection = new Set<string>();
let twinTailPickerStatusOverride: string | null = null;
let systemLocale: string | null = null;
const ARROW_KEY_IDS = new Set(['up', 'down', 'left', 'right']);

let settingsRevision = 0;
let settings: AppSettings = {
  x: null,
  y: null,
  scale: 1,
  alwaysOnTop: true,
  clickThroughLocked: false,
  showKeyBubbles: true,
  autostart: false,
  fufuBreed: FUFU_ID,
  mcpEnabled: mcpAvailable,
  mcpPort: 27420,
  keyboardLayout: '65',
  keyboardOrientation: 'fufu',
  privacyPasswordGuard: true,
  twinTailKeyMode: 'smart',
  twinTailKeyIds: [...DEFAULT_TWIN_TAIL_KEY_IDS],
  renderMode: '2d',
  collarColor: 'none',
  headphoneMode: 'off',
  fpsCap: 0,
  language: 'auto',
};


const canvas = document.getElementById('pet-canvas') as HTMLCanvasElement;
const canvas3d = document.getElementById('pet-canvas-3d') as HTMLCanvasElement;
const menuEl = document.getElementById('context-menu') as HTMLDivElement;
const scaleSliderEl = document.getElementById('scale-slider') as HTMLInputElement;
const scaleValueEl = document.getElementById('scale-value') as HTMLButtonElement;
const updateToastEl = document.getElementById('update-toast') as HTMLDivElement;
const updateToastTextEl = document.getElementById('update-toast-text') as HTMLSpanElement;
const btnToastInstallEl = document.getElementById('btn-toast-install') as HTMLButtonElement;
const btnToastUnlockEl = document.getElementById('btn-toast-unlock') as HTMLButtonElement;
const btnToastOpenEl = document.getElementById('btn-toast-open') as HTMLButtonElement;
const btnToastCloseEl = document.getElementById('btn-toast-close') as HTMLButtonElement;
const twinTailPickerBarEl = document.getElementById('twin-tail-picker-bar') as HTMLDivElement;
const twinTailPickerTitleEl = document.getElementById('twin-tail-picker-title') as HTMLSpanElement;
const twinTailPresetButtons = twinTailPickerBarEl.querySelectorAll<HTMLButtonElement>('.twin-tail-picker-presets [data-twin-tail-preset]');
const btnTwinTailDoneEl = document.getElementById('btn-twin-tail-done') as HTMLButtonElement;
const btnTwinTailCancelEl = document.getElementById('btn-twin-tail-cancel') as HTMLButtonElement;
const twinTailModeBadgeEl = document.getElementById('twin-tail-mode-badge') as HTMLSpanElement;
const twinTailKeysCountEl = document.getElementById('twin-tail-keys-count') as HTMLSpanElement;
const engine = new KuroFufuEngine(canvas);
const companion = new AgentCompanion(engine);
const motion = engine.updateMotion;
const plug = document.getElementById('update-plug') as HTMLButtonElement;
engine.isResultProtected = () => companion.isResultInputProtected();
const petProtected = () => motion.exclusive || companion.isResultInputProtected();
const codexStack = new CodexThreadStack(
  document.getElementById('codex-stack')!,
  () => syncWin7OverlayFn?.(false),
  () => showUpdateToast(t('companion.threads_open_error'), { autoHideMs: 3200 }),
  quota => engine.setAgentQuota(quota),
);
engine.cableOrigin = () => codexStack.cableOrigin;
engine.getSessionCardBottom = () => codexStack.bounds()?.bottom;
engine.onDeepSleep = () => {
  void invoke('trim_idle_memory').catch(() => {});
};

// Lazy-loaded Three.js 3D engine (NEVER imported when user stays in 2D mode -> +0 MB overhead!)
let engine3d: KuroFufuEngine3D | null = null;
let loading3dPromise: Promise<void> | null = null;
let dispose3dTimer: number | null = null;
const IDLE_3D_DISPOSE_MS = 8000;
let webgl3dUnavailable = false;
let isWin7Ulw = false;
let active3d = false;
let privacyActive = false;
let codexHookReady = false;
let quotaPromptReady = false;
let gameActive = false;

window.addEventListener('resize', () => engine3d?.resize());

function cancelPending3dDispose(): void {
  if (dispose3dTimer !== null) {
    window.clearTimeout(dispose3dTimer);
    dispose3dTimer = null;
  }
}

function schedule3dDisposeIf2D(): void {
  cancelPending3dDispose();
  if (!engine3d || active3d || twinTailPickerOpen || wants3DNow()) return;
  dispose3dTimer = window.setTimeout(() => {
    dispose3dTimer = null;
    if (engine3d && !active3d && !twinTailPickerOpen && !wants3DNow()) {
      engine3d.dispose();
      engine3d = null;
      void invoke('trim_idle_memory').catch(() => {});
    }
  }, IDLE_3D_DISPOSE_MS);
}

function shouldWearHeadphonesNow(): boolean {
  if (settings.fufuBreed === 'dafeiyu' || settings.fufuBreed === FUFU_ID) return false;
  const hm: HeadphoneMode =
    settings.headphoneMode === 'auto' || settings.headphoneMode === 'on'
      ? settings.headphoneMode
      : 'off';
  if (hm === 'on') return true;
  if (hm === 'off') return false;
  return gameActive;
}

function wants3DNow(): boolean {
  return (
    settings.renderMode !== '2d' &&
    supports3D(FUFU_SKIN.id) &&
    !twinTailPickerOpen &&
    !isWin7Ulw &&
    !webgl3dUnavailable
  );
}

function syncEngine3DState(): void {
  if (!engine3d) return;
  const activeFufu = FUFU_SKIN;
  const kbLayout: KeyboardLayoutId = settings.keyboardLayout === '108' ? '108' : '65';
  const kbOrient: KeyboardOrientation = settings.keyboardOrientation === 'viewer' ? 'viewer' : 'fufu';
  const twinTailMode: TwinTailKeyMode =
    settings.twinTailKeyMode === 'custom' ||
    settings.twinTailKeyMode === 'edge' ||
    settings.twinTailKeyMode === 'off'
      ? settings.twinTailKeyMode
      : 'smart';
  const twinTailIds = Array.isArray(settings.twinTailKeyIds) ? settings.twinTailKeyIds : [...DEFAULT_TWIN_TAIL_KEY_IDS];
  const collar: CollarColorId =
    settings.collarColor === 'red' ||
    settings.collarColor === 'blue' ||
    settings.collarColor === 'pink' ||
    settings.collarColor === 'green'
      ? settings.collarColor
      : 'none';

  engine3d.showKeyBubbles = settings.showKeyBubbles;
  engine3d.setRenderStyle('3d');
  if (activeFufu) {
    engine3d.setFufuSkin(activeFufu);
  }
  engine3d.setCollar(collar);
  engine3d.setHeadphones(shouldWearHeadphonesNow());
  engine3d.setGameActive(gameActive);
  engine3d.setKeyboardConfig(kbLayout, kbOrient);
  engine3d.setTwinTailKeyConfig(twinTailMode, twinTailIds);
  engine3d.setPrivacyMode(privacyActive);
  engine3d.setFpsCap(settings.fpsCap === 30 ? 30 : 0);
  engine3d.resize();
}

function activateRenderEngine(): void {
  const want3d = wants3DNow();
  if (!want3d) {
    if (active3d) {
      engine3d?.stop();
      canvas3d.classList.add('hidden');
      canvas.classList.remove('hidden');
      engine.resize();
      engine.start();
      active3d = false;
    }
    schedule3dDisposeIf2D();
    return;
  }

  cancelPending3dDispose();

  if (engine3d) {
    syncEngine3DState();
    if (!active3d) {
      engine.stop();
      engine.releaseCachedResources();
      canvas.classList.add('hidden');
      canvas3d.classList.remove('hidden');
      engine3d.resize();
      engine3d.start();
      active3d = true;
    }
    return;
  }

  if (!loading3dPromise) {
    loading3dPromise = import('./fufuEngine3d')
      .then(({ KuroFufuEngine3D }) => {
        engine3d = new KuroFufuEngine3D(canvas3d, { embedded: false });
        engine3d.onDeepSleep = () => {
          void invoke('trim_idle_memory').catch(() => {});
        };
        activateRenderEngine();
      })
      .catch((err) => {
        console.warn('3D WebGL unavailable, keeping 2D mode:', err);
        webgl3dUnavailable = true;
        active3d = false;
        canvas3d.classList.add('hidden');
        canvas.classList.remove('hidden');
        engine.start();
      })
      .finally(() => {
        loading3dPromise = null;
      });
  }
}

function updateScaleSliderVisual(scaleVal: number): void {
  const pctNum = Math.round(Math.max(20, Math.min(150, scaleVal * 100)));
  if (scaleSliderEl) {
    scaleSliderEl.value = String(pctNum);
    const fillPct = ((pctNum - 20) / (150 - 20)) * 100;
    scaleSliderEl.style.setProperty('--pct', `${fillPct.toFixed(1)}%`);
  }
  if (scaleValueEl) {
    scaleValueEl.textContent = `${pctNum}%`;
  }
}

function syncAgentSessionVisibility(privacy = privacyActive): void {
  const canPrompt = quotaPromptReady && codexHookReady && !settings.clickThroughLocked
    && !twinTailPickerOpen && !installing && updateToastEl.classList.contains('hidden');
  codexStack.configure(settings, privacy, canPrompt);
}

function receiveCodexThreads(threads: CodexThread[]): void {
  companion.setCodexRunning(threads.some(({ status }) => status === 'running'));
  codexStack.receive(threads);
}

function syncMenuUI(): void {
  setActiveLocale(settings.language, systemLocale);
  applyDomTranslations();

  const setCheck = (id: string, on: boolean) => {
    const el = document.getElementById(id);
    if (el) el.textContent = on ? '✓' : '';
  };
  setCheck('chk-privacy', settings.privacyPasswordGuard !== false);
  setCheck('chk-bubbles', settings.showKeyBubbles);
  syncQuickLaunchMenu(settings.quickLaunchApp);
  // The compact desk is asymmetric. Center the card and notices on the
  // resting avatar, not the keyboard, including before and after an update.
  const centerFromRight = settings.keyboardLayout === '108' ? 270 : 226;
  document.documentElement.style.setProperty('--avatar-right', centerFromRight * settings.scale + 'px');
  syncCompanionMenu(settings);
  companion.configure(Boolean(settings.companionEnabled), Boolean(settings.companionSound));
  syncAgentSessionVisibility();
  syncQuickLaunchIcon(settings.quickLaunchApp);
  setCheck('chk-lock', settings.clickThroughLocked);
  setCheck('chk-top', settings.alwaysOnTop);
  setCheck('chk-autostart', settings.autostart);

  if (!sliderDragging) {
    updateScaleSliderVisual(settings.scale);
  }

  const kbLayout: KeyboardLayoutId = settings.keyboardLayout === '108' ? '108' : '65';
  const kbOrient: KeyboardOrientation = settings.keyboardOrientation === 'viewer' ? 'viewer' : 'fufu';
  const twinTailMode: TwinTailKeyMode =
    settings.twinTailKeyMode === 'custom' ||
    settings.twinTailKeyMode === 'edge' ||
    settings.twinTailKeyMode === 'off'
      ? settings.twinTailKeyMode
      : 'smart';
  const twinTailIds = Array.isArray(settings.twinTailKeyIds) ? settings.twinTailKeyIds : [...DEFAULT_TWIN_TAIL_KEY_IDS];

  document.querySelectorAll<HTMLButtonElement>('[data-kblayout]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.kblayout === kbLayout);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-kborient]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.kborient === kbOrient);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-twin-tail-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.twinTailMode === twinTailMode);
  });
  const fpsCapStr = settings.fpsCap === 30 ? '30' : '0';
  document.querySelectorAll<HTMLButtonElement>('[data-fpscap]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.fpscap === fpsCapStr);
  });
  const langSetting = normalizeLanguageSetting(settings.language);
  document.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lang === langSetting);
  });
  if (twinTailModeBadgeEl) {
    twinTailModeBadgeEl.textContent = t(`menu.twin_tail_badge_${twinTailMode}`);
  }
  if (twinTailKeysCountEl) {
    twinTailKeysCountEl.textContent = t('menu.twin_tail_keys_count', { count: twinTailIds.length });
  }
  const activeFufu = FUFU_SKIN;

  const renderMode: DesktopRenderMode = settings.renderMode === '2d' ? '2d' : '3d';
  const collarColor: CollarColorId =
    settings.collarColor === 'red' ||
    settings.collarColor === 'blue' ||
    settings.collarColor === 'pink' ||
    settings.collarColor === 'green'
      ? settings.collarColor
      : 'none';
  document.querySelectorAll<HTMLButtonElement>('[data-collar]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.collar === collarColor);
  });
  const collarRowEl = document.getElementById('collar-row');
  if (collarRowEl) {
    collarRowEl.classList.toggle('hidden', renderMode === '2d' || settings.fufuBreed === 'dafeiyu' || settings.fufuBreed === FUFU_ID);
  }

  const headphoneMode: HeadphoneMode =
    settings.headphoneMode === 'auto' || settings.headphoneMode === 'on'
      ? settings.headphoneMode
      : 'off';
  document.querySelectorAll<HTMLButtonElement>('[data-headphonemode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.headphonemode === headphoneMode);
  });
  const headphoneRowEl = document.getElementById('headphone-row');
  if (headphoneRowEl) {
    headphoneRowEl.classList.toggle('hidden', settings.fufuBreed === 'dafeiyu' || settings.fufuBreed === FUFU_ID);
  }

  const headerEl = document.getElementById('menu-header');
  if (headerEl && activeFufu) {
    headerEl.style.color = activeFufu.accentColor ?? 'var(--fufu-accent)';
  }

  const updateLabelEl = document.getElementById('update-btn-label');
  if (updateLabelEl) {
    updateLabelEl.textContent = t('menu.check_update', { ver: appVersion }).replace(/\s*v[\d.]+$/i, '');
  }

  const fpsCapNum = settings.fpsCap === 30 ? 30 : 0;
  engine.showKeyBubbles = settings.showKeyBubbles;
  engine.setHeadphones(shouldWearHeadphonesNow());
  engine.setKeyboardConfig(kbLayout, kbOrient);
  engine.setTwinTailKeyConfig(twinTailMode, twinTailIds);
  engine.setFpsCap(fpsCapNum);
  engine3d?.setFpsCap(fpsCapNum);
  if (!sliderDragging) {
    engine.setRenderScale(settings.scale);
    if (!plug.hidden) positionPlug();
  }
  activateRenderEngine();
  if (twinTailPickerOpen) syncTwinTailPickerSelection();
}

function syncWindowInteractiveState(): void {
  const open = !menuEl.classList.contains('hidden');
  void invoke('set_menu_open', { open });
}

function syncTwinTailPickerBounds(): void {
  if (!twinTailPickerOpen) {
    void invoke('set_twin_tail_picker_bounds', { bounds: null });
    return;
  }

  const normalized = (rect: DOMRect) => [
    rect.left / window.innerWidth,
    rect.top / window.innerHeight,
    rect.right / window.innerWidth,
    rect.bottom / window.innerHeight,
  ];
  void invoke('set_twin_tail_picker_bounds', {
    bounds: {
      toolbar: normalized(twinTailPickerBarEl.getBoundingClientRect()),
      keyboard: normalized(engine.getKeyboardClientBounds()),
      closeButton: normalized(btnTwinTailCancelEl.getBoundingClientRect()),
    },
  });
}

function syncTwinTailPickerSelection(): void {
  const layout = getKeyboardLayout(settings.keyboardLayout);
  const visibleCount = layout.keys.filter(({ id }) => twinTailPickerSelection.has(id)).length;
  twinTailPickerTitleEl.textContent =
    twinTailPickerStatusOverride ?? t('toast.twin_tail_picker_hint', { count: visibleCount });
  for (const button of twinTailPresetButtons) {
    const presetKeys = getTwinTailPresetKeys(button.dataset.twinTailPreset ?? '', layout);
    button.setAttribute('aria-pressed', String(isTwinTailPresetSelected(presetKeys)));
  }
  engine.setTwinTailPickerActive(true, twinTailPickerSelection);
  syncTwinTailPickerBounds();
}

function closeContextMenu(): void {
  if (!menuEl.classList.contains('hidden')) {
    setPanelVisible(menuEl, false, { useClass: true, immediate: privacyActive, onHidden: () => {
      syncWindowInteractiveState();
      syncWin7OverlayFn?.(false);
    } });
  }
  void invoke('close_context_menu');
}

function openContextMenu(clientX: number, clientY: number): void {
  // Always pop the dedicated non-overlapping side menu window beside the fufu so it NEVER blocks the pet!
  if (!menuEl.classList.contains('hidden')) {
    setPanelVisible(menuEl, false, { useClass: true, immediate: true });
    syncWindowInteractiveState();
    syncWin7OverlayFn?.(false);
  }
  void invoke('open_context_menu').catch(() => {
    // Defensive fallback to inline menu if side-window creation ever fails on an unsupported WM
    setPanelVisible(menuEl, true, { useClass: true });
    const mw = menuEl.offsetWidth || 236;
    const mh = menuEl.offsetHeight || 360;
    const left = Math.max(8, Math.min(window.innerWidth - mw - 8, clientX));
    const top = Math.max(8, Math.min(window.innerHeight - mh - 8, clientY));
    menuEl.style.left = `${left}px`;
    menuEl.style.top = `${top}px`;
    syncWindowInteractiveState();
    syncWin7OverlayFn?.(true);
  });
}

async function openTwinTailPicker(): Promise<void> {
  if (twinTailPickerOpen || twinTailPickerLoading || installing) return;
  twinTailPickerLoading = true;
  try {
    const revision = ++settingsRevision;
    const loaded = await invoke<AppSettings>('get_settings');
    if (revision === settingsRevision) settings = loaded;
    twinTailPickerSelection = new Set(settings.twinTailKeyIds ?? DEFAULT_TWIN_TAIL_KEY_IDS);
    twinTailPickerStatusOverride = null;
    twinTailPickerOpen = true;
    pauseOffer();
    syncAgentSessionVisibility();
    closeContextMenu();
    setPanelVisible(twinTailPickerBarEl, true, { useClass: true });
    syncMenuUI();
    requestAnimationFrame(() => syncWin7OverlayFn?.(true));
  } catch (error) {
    console.error('加载自定义尾巴按键失败', error);
  } finally {
    twinTailPickerLoading = false;
  }
}

function closeTwinTailPicker(): void {
  if (!twinTailPickerOpen || twinTailPickerSaving) return;
  twinTailPickerOpen = false;
  resumeOffer();
  syncAgentSessionVisibility();
  twinTailPickerStatusOverride = null;
  twinTailPickerSelection.clear();
  setPanelVisible(twinTailPickerBarEl, false, {
    useClass: true, immediate: privacyActive, onHidden: () => syncWin7OverlayFn?.(false),
  });
  canvas.classList.remove('twin-tail-key-hover');
  engine.setTwinTailPickerActive(false);
  syncTwinTailPickerBounds();
  activateRenderEngine();
  syncWin7OverlayFn?.(false);
}

function toggleTwinTailKeyId(specId: string): void {
  if (twinTailPickerSaving) return;
  if (!twinTailPickerSelection.delete(specId)) twinTailPickerSelection.add(specId);
  twinTailPickerStatusOverride = null;
  syncTwinTailPickerSelection();
}

function getTwinTailPresetKeys(presetKey: string, { keys, totalUnits, totalRows }: KeyboardLayoutDef): KeySpec[] {
  return keys.filter((key) => {
    switch (presetKey) {
      case 'office':
        return key.id === 'enter' || key.id === 'space';
      case 'rightFn':
        return ARROW_KEY_IDS.has(key.id) || key.id === 'numlk' || key.id.startsWith('np_');
      case 'edgeMods': {
        const top = key.rowY ?? key.row;
        const bottom = top + (key.rowSpan ?? 1);
        return key.uStart === 0 || key.uStart + key.uWidth >= totalUnits - 0.001 ||
          top === 0 || bottom >= totalRows - 0.001;
      }
      default:
        return false;
    }
  });
}

function isTwinTailPresetSelected(keys: KeySpec[]): boolean {
  return keys.length > 0 && keys.every(({ id }) => twinTailPickerSelection.has(id));
}

function applyTwinTailPreset(presetKey: string): void {
  if (twinTailPickerSaving) return;
  if (presetKey === 'clear') {
    twinTailPickerSelection.clear();
  } else {
    const presetKeys = getTwinTailPresetKeys(presetKey, getKeyboardLayout(settings.keyboardLayout));
    if (isTwinTailPresetSelected(presetKeys)) {
      for (const { id } of presetKeys) twinTailPickerSelection.delete(id);
    } else {
      for (const { id } of presetKeys) twinTailPickerSelection.add(id);
    }
  }
  twinTailPickerStatusOverride = null;
  syncTwinTailPickerSelection();
}

async function confirmTwinTailPicker(): Promise<void> {
  if (!twinTailPickerOpen || twinTailPickerSaving) return;
  twinTailPickerSaving = true;
  btnTwinTailDoneEl.disabled = true;
  btnTwinTailCancelEl.disabled = true;
  try {
    const revision = ++settingsRevision;
    const saved = await invoke<AppSettings>('save_twin_tail_picker_selection', {
      keyIds: [...twinTailPickerSelection],
    });
    if (revision === settingsRevision) settings = saved;
  } catch (error) {
    console.error('保存自定义尾巴按键失败', error);
    twinTailPickerStatusOverride = '保存失败，请重试';
    syncTwinTailPickerSelection();
    return;
  } finally {
    twinTailPickerSaving = false;
    btnTwinTailDoneEl.disabled = false;
    btnTwinTailCancelEl.disabled = false;
  }
  closeTwinTailPicker();
  syncMenuUI();
}

async function applySettingsPatch(patch: Partial<AppSettings>): Promise<void> {
  const revision = ++settingsRevision;
  const next = { ...settings, ...patch };
  if (patch.companionEnabled === undefined) {
    settings = next;
    syncMenuUI();
  }
  const updated = await saveMenuSettings<AppSettings>(next, patch);
  if (revision !== settingsRevision) return;
  settings = updated;
  syncMenuUI();
}

async function createDesktopShortcut(): Promise<void> {
  const hint = document.getElementById('shortcut-hint');
  try {
    await invoke<string>('create_desktop_shortcut');
    if (hint) {
      hint.textContent = t('menu.created_hint');
      hint.classList.add('copied');
      setTimeout(() => {
        hint.textContent = 'KuroFufu';
        hint.classList.remove('copied');
      }, 1800);
    }
  } catch (err) {
    console.error('Failed to create desktop shortcut:', err);
  }
}

function setUpdateHint(text: string, mode: 'default' | 'ready' | 'error' = 'default'): void {
  const hint = document.getElementById('update-hint');
  if (!hint) return;
  hint.textContent = text;
  hint.classList.remove('update-ready', 'update-error');
  if (mode === 'ready') hint.classList.add('update-ready');
  else if (mode === 'error') hint.classList.add('update-error');
}

function formatAvailableUpdateText(ver: string): string {
  return window.innerWidth < 250 ? `v${ver}` : t('toast.available', { ver });
}

function formatLockedToastText(_startup = false): string {
  if (window.innerWidth < 260) {
    return '🔒';
  }
  return isMacPlatform() ? `🔒 ${t('toast.locked_macos')}` : `🔒 ${t('toast.locked_windows')}`;
}

function supportsCable(info: UpdateInfo): boolean {
  return Boolean(info.downloadUrl) && settings.fufuBreed === FUFU_ID && !active3d && !isWin7Ulw
    && info.installKind !== 'windows-win7' && !info.assetName?.toLowerCase().endsWith('.zip')
    && (info.installKind !== 'macos-app' || Boolean(info.assetName?.endsWith('.tar.gz')));
}

function positionPlug(): void {
  const { x, y } = engine.updatePlugPosition();
  const radius = Math.max(10, 20 * settings.scale);
  plug.style.left = x * 100 + '%';
  plug.style.top = y * 100 + '%';
  plug.style.width = plug.style.height = radius * 2 + 'px';
  const dx = radius / innerWidth, dy = radius / innerHeight;
  void invoke('set_update_plug', { bounds: [x - dx, y - dy, x + dx, y + dy] });
}

function showReadyPlug(): void {
  if (!motion.plugReady || privacyActive || twinTailPickerOpen || installing) return;
  plug.hidden = false;
  plug.setAttribute('aria-label', t('toast.btn_install'));
  positionPlug();
}
motion.onPlugReady = showReadyPlug;

function hidePlug(): void {
  if (plug.hidden) return;
  plug.hidden = true;
  void invoke('set_update_plug', { bounds: null });
}

function updateOfferText(): void {
  const version = latestUpdateInfo?.latestVersion;
  if (!version) return;
  const text = formatAvailableUpdateText(version);
  const token = 'v' + version;
  updateToastTextEl.textContent = text;
  if (!text.endsWith(token)) return;
  const highlight = document.createElement('b');
  highlight.textContent = token;
  updateToastTextEl.replaceChildren(text.slice(0, -token.length), highlight);
}

function minimizeOffer(): void {
  if (currentToastKind !== 'update' || !motion.waiting) return;
  if (updateToastEl.matches(':hover, :focus-within') || plug.matches(':hover')) {
    toastAutoHideTimer = window.setTimeout(minimizeOffer, 1400);
    return;
  }
  offerMinimized = true;
  hideUpdateToast();
}

function showPendingUpdateToast(manual = false): boolean {
  pendingOffer = undefined;
  engine.whenAwake = undefined;
  if (updateBusy || !latestUpdateInfo?.hasUpdate ||
      (!manual && (offerMinimized || dismissedVersion === latestUpdateInfo.latestVersion))) return false;
  if (privacyActive || twinTailPickerOpen) {
    pendingOffer = manual;
    if (manual && currentToastKind === 'transient') hideUpdateToast();
    return false;
  }
  if (!manual && engine.sleeping) {
    engine.whenAwake = () => showPendingUpdateToast();
    return false;
  }
  const info = latestUpdateInfo;
  offerMinimized = false;
  if (supportsCable(info)) {
    motion.offer();
    showReadyPlug();
  } else {
    hidePlug();
    motion.dismiss();
  }
  showUpdateToast(formatAvailableUpdateText(info.latestVersion), {
    showInstall: Boolean(info.downloadUrl), showOpen: !info.downloadUrl, kind: 'update',
  });
  updateOfferText();
  if (motion.waiting && !settings.clickThroughLocked) toastAutoHideTimer = window.setTimeout(minimizeOffer, 15000);
  return true;
}

function pauseOffer(): void {
  hidePlug();
  if (currentToastKind === 'update') {
    hideUpdateToast();
    showPendingUpdateToast(true);
  }
}

function resumeOffer(): void {
  if (pendingOffer !== undefined) showPendingUpdateToast(pendingOffer);
  else showReadyPlug();
}

function hideUpdateToast(restorePendingUpdate = false): void {
  if (toastAutoHideTimer !== null) {
    window.clearTimeout(toastAutoHideTimer);
    toastAutoHideTimer = null;
  }
  const prevKind = currentToastKind;
  currentToastKind = null;
  if (restorePendingUpdate && (prevKind === 'transient' || prevKind === 'companion-error') && showPendingUpdateToast()) {
    return;
  }
  setPanelVisible(updateToastEl, false, {
    useClass: true, immediate: privacyActive || twinTailPickerOpen,
    onHidden: () => {
      syncAgentSessionVisibility();
      void invoke('set_update_banner_open', { open: false });
      syncWin7OverlayFn?.(false);
    },
  });
}

function showUpdateToast(
  text: string,
  options: {
    showInstall?: boolean;
    showUnlock?: boolean;
    showOpen?: boolean;
    autoHideMs?: number;
    busy?: boolean;
    kind?: UpdateToastKind;
  } = {},
): void {
  if (toastAutoHideTimer !== null) {
    window.clearTimeout(toastAutoHideTimer);
    toastAutoHideTimer = null;
  }
  currentToastKind = options.kind ?? 'transient';
  updateToastEl.dataset.kind = currentToastKind;
  updateToastTextEl.textContent = text;
  btnToastInstallEl.classList.toggle('hidden', !options.showInstall);
  btnToastInstallEl.disabled = Boolean(options.busy);
  btnToastUnlockEl.classList.toggle('hidden', !options.showUnlock);
  btnToastOpenEl.classList.toggle('hidden', !options.showOpen);
  setPanelVisible(updateToastEl, true, { useClass: true, delay: currentToastKind === 'update' ? 300 : 0 });
  syncAgentSessionVisibility();
  void invoke('set_update_banner_open', { open: true });
  requestAnimationFrame(() => syncWin7OverlayFn?.(false));

  if (options.autoHideMs && options.autoHideMs > 0) {
    toastAutoHideTimer = window.setTimeout(() => {
      hideUpdateToast(true);
    }, options.autoHideMs);
  }
}

function handleUpdateProgressEvent(ev: UpdateProgressEvent, fromManual = false): void {
  if (installing && ['checking', 'available', 'manual_available', 'up_to_date', 'no_release', 'error'].includes(ev.stage)) return;
  if (ev.info) {
    if (ev.info.latestVersion !== latestUpdateInfo?.latestVersion) offerMinimized = false;
    latestUpdateInfo = preferUpdate(latestUpdateInfo, ev.info);
    appVersion = ev.info.currentVersion || appVersion;
  }

  switch (ev.stage) {
    case 'checking':
      updateBusy = true;
      setUpdateHint(t('menu.checking_short'));
      showUpdateToast(t('toast.checking'), { busy: true, kind: 'transient' });
      break;
    case 'manual_available':
    case 'available':
      updateBusy = false;
      if (latestUpdateInfo?.hasUpdate) {
        const ver = latestUpdateInfo.latestVersion;
        setUpdateHint(`⬆ v${ver}`, 'ready');
        showPendingUpdateToast(fromManual || ev.stage === 'manual_available');
      }
      break;
    case 'up_to_date':
      hidePlug();
      motion.dismiss();
      updateBusy = false;
      setUpdateHint(`✓ v${appVersion}`);
      showUpdateToast(`✓ ${t('toast.up_to_date', { ver: appVersion })}`, { autoHideMs: 2600, kind: 'transient' });
      break;
    case 'no_release':
      hidePlug();
      motion.dismiss();
      updateBusy = false;
      setUpdateHint(t('toast.no_release'));
      showUpdateToast(t('toast.no_release'), { showOpen: true, autoHideMs: 5200, kind: 'transient' });
      break;
    case 'browser_download':
    case 'downloaded':
      offerMinimized = true;
      installing = false;
      updateBusy = false;
      setUpdateHint(`⬆ v${latestUpdateInfo?.latestVersion ?? appVersion}`, 'ready');
      showUpdateToast(ev.message, { autoHideMs: 5200, kind: 'transient' });
      break;
    case 'downloading':
      updateBusy = true;
      setUpdateHint(t('menu.updating_short'), 'ready');
      if (installing && motion.active) break;
      showUpdateToast(`⏳ ${ev.message}`, { busy: true, kind: 'download' });
      break;
    case 'download_progress':
      if (typeof ev.fraction === 'number') motion.progress(ev.fraction);
      // GitHub's web fallback may only expose a rounded size. Show the
      // actual downloaded bytes in that case, never an invented percentage.
      if (installing && motion.active && !progressDismissed && !latestUpdateInfo?.assetSize && currentToastKind === null) {
        showUpdateToast(ev.message, { kind: 'download', busy: true });
      }
      if (currentToastKind === 'download') {
        updateToastTextEl.textContent = `⏳ ${ev.message}`;
      }
      break;
    case 'verifying':
      if (installing && motion.active) {
        motion.verify();
        if (currentToastKind === 'download') hideUpdateToast();
        break;
      }
      // Fall through for the plain download UI.
    case 'installing':
      updateBusy = true;
      setUpdateHint(t('menu.updating_short'), 'ready');
      showUpdateToast(`⏳ ${ev.message}`, { busy: true, kind: 'transient' });
      break;
    case 'error':
      updateBusy = false;
      setUpdateHint('⚠', 'error');
      showUpdateToast(`⚠ ${ev.message}`, {
        showOpen: true,
        autoHideMs: 5200,
        kind: 'transient',
      });
      break;
  }
}

async function triggerInstallUpdate(info = latestUpdateInfo): Promise<void> {
  if (updateBusy || !info?.hasUpdate || !info.downloadUrl) return;
  if (twinTailPickerOpen) closeTwinTailPicker();
  info = preferUpdate(latestUpdateInfo, info);
  latestUpdateInfo = info;
  pendingOffer = undefined;
  engine.whenAwake = undefined;
  progressDismissed = false;
  installing = updateBusy = true;
  closeContextMenu();
  hidePlug();
  if (supportsCable(info)) {
    engine.startUpdate();
    hideUpdateToast();
    syncAgentSessionVisibility();
  } else {
    showUpdateToast(t('menu.checking_short'), { busy: true, kind: 'download' });
  }
  setUpdateHint(t('menu.updating_short'), 'ready');
  try {
    await invoke('install_update', { version: info.latestVersion });
  } catch (err) {
    installing = updateBusy = false;
    motion.fail();
    try { localStorage.removeItem(INSTALL_VERSION_KEY); } catch { /* optional receipt */ }
    setUpdateHint(t('menu.update_retry'), 'error');
    showUpdateToast('⚠ ' + String(err), { showOpen: true, autoHideMs: 6500 });
    void emitTo('menu', 'kuro-update-status', { stage: 'install_error' }).catch(() => {});
  }
}

function acknowledgeUpdate(id: number): void {
  if (!installing || !latestUpdateInfo) return;
  if (latestUpdateInfo.installKind && !latestUpdateInfo.installKind.startsWith('linux')) {
    try { localStorage.setItem(INSTALL_VERSION_KEY, latestUpdateInfo.latestVersion); } catch { /* optional receipt */ }
  }
  // Rust holds the verified download until this particular transaction replies.
  void invoke('finish_update_animation', { id }).catch(() => {});
}

async function triggerManualUpdateCheck(): Promise<void> {
  if (updateBusy) return;
  // If we already know an update is ready, clicking the menu item immediately starts installing it!
  if (latestUpdateInfo?.hasUpdate && latestUpdateInfo.downloadUrl) {
    await triggerInstallUpdate();
    return;
  }
  updateBusy = true;
  setUpdateHint(t('menu.checking_short'));
  closeContextMenu();
  showUpdateToast(t('toast.checking'), { busy: true });
  try {
    const info = await invoke<UpdateInfo>('check_for_update');
    handleUpdateProgressEvent(
      {
        stage: !info.latestVersion ? 'no_release' : info.hasUpdate ? 'available' : 'up_to_date',
        message: !info.latestVersion ? t('toast.no_release') : info.hasUpdate
          ? t('toast.available', { ver: info.latestVersion })
          : t('toast.up_to_date', { ver: info.currentVersion }),
        info,
      },
      true,
    );
  } catch (err) {
    const msg = typeof err === 'string' ? err : String(err);
    handleUpdateProgressEvent({ stage: 'error', message: msg, info: null }, true);
  }
}

async function bootstrap(): Promise<void> {
  bindQuickLaunchMenu();
  bindCompanionMenu(provider => void applySettingsPatch({ companionProvider: provider }), () => {
    codexHookReady = true;
    syncAgentSessionVisibility();
  });
  engine.setFufuAppearance(FUFU_SKIN.id, FUFU_SKIN);

  // Hide Windows-only desktop shortcut button on macOS
  if (/Mac/i.test(navigator.platform) || /Macintosh/i.test(navigator.userAgent)) {
    const shortcutBtn = document.getElementById('btn-desktop-shortcut');
    if (shortcutBtn) shortcutBtn.style.display = 'none';
  }

  await listen<AppSettings>('kuro-settings', (ev) => {
    const prevLock = lastKnownLockState;
    settingsRevision++;
    settings = ev.payload;
    lastKnownLockState = settings.clickThroughLocked;
    syncMenuUI();
    if (prevLock !== null && prevLock !== settings.clickThroughLocked) {
      if (settings.clickThroughLocked) {
        showUpdateToast(formatLockedToastText(false), {
          showUnlock: true,
          autoHideMs: 4200,
          kind: 'transient',
        });
      } else {
        showUpdateToast(
          window.innerWidth < 260 ? '🔓' : `🔓 ${t('toast.unlocked')}`,
          { autoHideMs: 2200, kind: 'transient' },
        );
      }
    }
  });

  try {
    const revision = ++settingsRevision;
    const [loadedSettings, loadedVer, resolvedLoc] = await Promise.all([
      invoke<AppSettings>('get_settings'),
      invoke<string>('get_app_version'),
      invoke<string>('get_system_locale').catch(() => ''),
    ]);
    if (revision === settingsRevision) settings = loadedSettings;
    lastKnownLockState = settings.clickThroughLocked;
    if (loadedVer) {
      appVersion = loadedVer;
      setUpdateHint(`v${appVersion}`);
    }
    if (resolvedLoc) {
      systemLocale = resolvedLoc;
    }
    syncMenuUI();
  } catch (err) {
    console.error('Failed to load settings:', err);
  }
  // The very first visible frame must use the restored layout and scale.
  if (!active3d) engine.start();
  windowContentReady();

  await listen<UpdateProgressEvent>('kuro-update-status', (ev) => {
    handleUpdateProgressEvent(ev.payload, false);
  });

  await listen<UpdateInfo>('kuro-install-request', ({ payload }) => void triggerInstallUpdate(payload));
  await listen<number>('kuro-update-ready', ({ payload }) => {
    if (!installing) return;
    if (currentToastKind === 'download') hideUpdateToast();
    if (motion.active) motion.finish(() => acknowledgeUpdate(payload));
    else acknowledgeUpdate(payload);
  });
  plug.addEventListener('pointerenter', () => {
    if (offerMinimized && !privacyActive && !twinTailPickerOpen) showPendingUpdateToast(true);
  });
  plug.addEventListener('click', () => {
    if (motion.plugReady && !plug.hidden && (!settings.clickThroughLocked || altOverride)) void triggerInstallUpdate();
  });
  btnToastInstallEl.addEventListener('click', (e) => {
    e.stopPropagation();
    void triggerInstallUpdate();
  });

  btnToastUnlockEl.addEventListener('click', (e) => {
    e.stopPropagation();
    hideUpdateToast(false);
    void applySettingsPatch({ clickThroughLocked: false });
  });

  btnToastOpenEl.addEventListener('click', (e) => {
    e.stopPropagation();
    const url = latestUpdateInfo?.releaseUrl || 'https://github.com/hls333555/kurofufu/releases';
    void invoke('open_release_page', { url });
  });

  btnToastCloseEl.addEventListener('click', (e) => {
    e.stopPropagation();
    if (currentToastKind === 'download') progressDismissed = true;
    if (currentToastKind === 'update' && latestUpdateInfo?.hasUpdate) {
      dismissedVersion = latestUpdateInfo.latestVersion;
      saveDismissedVersion(latestUpdateInfo.latestVersion);
      hidePlug();
      motion.dismiss();
      hideUpdateToast(false);
    } else {
      hideUpdateToast(true);
    }
  });

  window.addEventListener('resize', () => {
    if (!plug.hidden) positionPlug();
    if (
      !updateToastEl.classList.contains('hidden') &&
      currentToastKind === 'update' &&
      latestUpdateInfo?.hasUpdate &&
      !updateBusy
    ) {
      updateOfferText();
    }
  });

  if (scaleSliderEl) {
    scaleSliderEl.addEventListener('pointerdown', () => {
      sliderDragging = true;
    });
    scaleSliderEl.addEventListener('input', () => {
      sliderDragging = true;
      const nextScale = Math.max(0.2, Math.min(1.5, Number(scaleSliderEl.value) / 100));
      updateScaleSliderVisual(nextScale);
      engine.setRenderScale(nextScale);
    });
    const commitSliderScale = () => {
      sliderDragging = false;
      const nextScale = Math.max(0.2, Math.min(1.5, Number(scaleSliderEl.value) / 100));
      void applySettingsPatch({ scale: nextScale });
    };
    scaleSliderEl.addEventListener('change', commitSliderScale);
    scaleSliderEl.addEventListener('pointerup', () => {
      sliderDragging = false;
    });
  }

  if (scaleValueEl) {
    scaleValueEl.addEventListener('click', (e) => {
      e.stopPropagation();
      sliderDragging = false;
      updateScaleSliderVisual(1.0);
      void applySettingsPatch({ scale: 1.0 });
    });
  }

  await listen('kuro-open-twin-tail-picker', () => {
    void openTwinTailPicker();
  });

  await listen<number>('kuro-scale-preview', (ev) => {
    if (typeof ev.payload === 'number' && Number.isFinite(ev.payload)) {
      engine.setRenderScale(Math.max(0.2, Math.min(1.5, ev.payload)));
    }
  });

  btnTwinTailDoneEl.addEventListener('click', (e) => {
    e.stopPropagation();
    void confirmTwinTailPicker();
  });

  btnTwinTailCancelEl.addEventListener('click', (e) => {
    e.stopPropagation();
    closeTwinTailPicker();
  });

  window.addEventListener('resize', () => {
    if (twinTailPickerOpen) syncTwinTailPickerBounds();
  });
  twinTailPickerBarEl.addEventListener('animationend', () => {
    if (!twinTailPickerOpen) return;
    syncTwinTailPickerBounds();
    syncWin7OverlayFn?.(false);
  });

  twinTailPickerBarEl.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-twin-tail-preset]');
    if (!btn) return;
    e.stopPropagation();
    const preset = btn.dataset.twinTailPreset;
    if (preset) applyTwinTailPreset(preset);
  });

  await listen<InputEvent>('kuro-input', (ev) => {
    const p = ev.payload;
    // Let releases through so a key held before docking never sticks.
    if (p.kind !== 'privacyTyping' && (companion.isResultInputProtected()
        || (motion.exclusive && p.kind !== 'keyUp' && p.kind !== 'mouseUp'))) return;
    if (p.kind === 'keyDown' || p.kind === 'mouseDown' || p.kind === 'mouseWheel') companion.interrupt();
    switch (p.kind) {
      case 'keyDown':
        if (twinTailPickerOpen) {
          if (!p.repeat) {
            const spec = resolveKeyByVk(p.vk, settings.keyboardLayout);
            if (spec) {
              toggleTwinTailKeyId(spec.id);
            }
          }
          break;
        }
        if (active3d && engine3d) engine3d.onKeyDown(p.vk, p.repeat);
        else engine.onKeyDown(p.vk, p.repeat);
        break;
      case 'keyUp':
        if (active3d || twinTailPickerOpen) engine3d?.onKeyUp(p.vk);
        if (!active3d) {
          engine.onKeyUp(p.vk);
        }
        break;
      case 'mouseMove':
        if (active3d && engine3d) engine3d.onGlobalMouseMove(p.nx, p.ny);
        else engine.onGlobalMouseMove(p.nx, p.ny);
        break;
      case 'mouseDown':
        if (active3d && engine3d) engine3d.onMouseDown(p.button);
        else engine.onMouseDown(p.button);
        break;
      case 'mouseUp':
        if (active3d && engine3d) engine3d.onMouseUp(p.button);
        else engine.onMouseUp(p.button);
        break;
      case 'mouseWheel':
        if (active3d && engine3d) engine3d.onMouseWheel();
        else engine.onMouseWheel();
        break;
      case 'privacyTyping':
        if (active3d && engine3d) engine3d.onPrivacyTyping();
        else engine.onPrivacyTyping();
        break;
    }
  });

  // Hold companion rendering until the initial password-guard snapshot is known.
  companion.setPrivacy(true);
  syncAgentSessionVisibility(true);
  let privacyReceived = false;
  await listen<boolean>('kuro-privacy', (ev) => {
    privacyReceived = true;
    privacyActive = Boolean(ev.payload);
    if (privacyActive) pauseOffer();
    else resumeOffer();
    companion.setPrivacy(privacyActive);
    syncAgentSessionVisibility();
    if (privacyActive) clearQuickLaunchFeedback();
    engine.setPrivacyMode(privacyActive);
    engine3d?.setPrivacyMode(privacyActive);
  });

  let companionReceived = false;
  await listen<CompanionStatus[]>('kuro-companion', ({ payload }) => {
    companionReceived = true;
    companion.receive(payload);
  });
  let codexThreadsReceived = false;
  await listen('kuro-codex-popup-close', () => codexStack.setExpanded(false));
  await listen('kuro-codex-popup-opening', () => codexStack.popupOpening());
  await listen<string | null>(CODEX_POPUP_TITLE_EVENT, ({ payload }) => codexStack.setPopupTitle(payload));
  await listen<CodexThread[]>('kuro-codex-threads', ({ payload }) => {
    codexThreadsReceived = true;
    receiveCodexThreads(payload);
  });
  const companionSnapshot = await invoke<{
    privacy: boolean; statuses: CompanionStatus[]; threads?: CodexThread[];
  }>('get_companion_state').catch(() => null);
  if (!privacyReceived) {
    privacyActive = Boolean(companionSnapshot?.privacy);
    companion.setPrivacy(privacyActive);
    syncAgentSessionVisibility();
    if (privacyActive) engine.setPrivacyMode(true);
  }
  quotaPromptReady = true;
  syncAgentSessionVisibility();
  if (companionSnapshot && !companionReceived) companion.receive(companionSnapshot.statuses, true);
  if (!codexThreadsReceived) receiveCodexThreads(companionSnapshot?.threads ?? []);

  try {
    gameActive = await invoke<boolean>('get_game_active');
    const wearNow = shouldWearHeadphonesNow();
    engine.setGameActive(gameActive);
    engine3d?.setGameActive(gameActive);
    engine.setHeadphones(wearNow);
    engine3d?.setHeadphones(wearNow);
  } catch {
    // non-Tauri or older backend
  }

  await listen<{ active?: boolean; gameName?: string | null }>('kuro-game-active', (ev) => {
    gameActive = Boolean(ev.payload?.active);
    const wearNow = shouldWearHeadphonesNow();
    engine.setGameActive(gameActive);
    engine3d?.setGameActive(gameActive);
    engine.setHeadphones(wearNow);
    engine3d?.setHeadphones(wearNow);
  });

  let lastPetHover = false;
  await listen<WindowCursorInfo>('kuro-cursor', (ev) => {
    const c = ev.payload;
    altOverride = Boolean(c.altOverride);
    codexStack.updateHover(c.codexHeaderPoint);
    if (petProtected()) return;
    const interactive = !settings.clickThroughLocked || altOverride;
    if (active3d && engine3d) engine3d.onWindowCursor(c.relX, c.relY, c.overFufu);
    else engine.onWindowCursor(c.relX, c.relY, c.overFufu, true);
    const petHover = c.overFufu && interactive;
    if (petHover !== lastPetHover) {
      lastPetHover = petHover;
      canvas.classList.toggle('pet-hover', petHover);
      canvas3d.classList.toggle('pet-hover', petHover);
    }
  });

  canvas.addEventListener('mousemove', (e) => {
    if (!twinTailPickerOpen) return;
    const hit = engine.hitTestKeyAtClientPoint(e.clientX, e.clientY);
    engine.setTwinTailPickerHover(hit ? hit.id : null);
    canvas.classList.toggle('twin-tail-key-hover', Boolean(hit));
  });

  canvas.addEventListener('mouseleave', () => {
    if (!twinTailPickerOpen) return;
    engine.setTwinTailPickerHover(null);
    canvas.classList.remove('twin-tail-key-hover');
  });

  const startPetDrag = async (fromFace = false) => {
    canvas.classList.add('pet-dragging');
    canvas3d.classList.add('pet-dragging');
    void invoke('set_dragging', { dragging: true });
    try {
      const nativeHandled = await invoke<boolean>('start_pet_drag', { fromFace }).catch(() => false);
      if (!nativeHandled) {
        await getCurrentWindow().startDragging();
      }
    } finally {
      canvas.classList.remove('pet-dragging');
      canvas3d.classList.remove('pet-dragging');
      engine.onMouseUp('left');
      engine3d?.onMouseUp('left');
      void invoke('set_dragging', { dragging: false });
      void invoke('save_window_pos');
    }
  };

  const canInteract = (event: MouseEvent) => !petProtected()
    && (!settings.clickThroughLocked || altOverride || event.altKey);
  const quickLaunchAvailable = () => Boolean(settings.quickLaunchApp && !active3d && !twinTailPickerOpen && !privacyActive);
  let renderedHead: FufuHeadHitRegion | null = null;
  let sentTransform: FufuHeadHitRegion['transform'] | null = null;
  let sentMask: HeadAlphaMask | null = null;
  let lastSend = -Infinity;
  let sending = false;
  engine.onFufuHeadRendered = (region) => {
    renderedHead = region;
    const target = quickLaunchAvailable() ? region : null;
    const transform = target?.transform ?? null;
    const mask = target && target.mask !== sentMask ? target.mask : null;
    const previous = sentTransform;
    const now = performance.now();
    if (sending || (transform && now - lastSend < 25)) return;
    if (!mask && (transform === previous || (transform && previous
      && transform.every((value, i) => Math.abs(value - previous[i]) < 0.001)))) return;
    sending = true;
    lastSend = now;
    void invoke('set_head_hit_region', { transform, mask }).then(() => {
      sentTransform = transform;
      if (mask) sentMask = mask;
    }).catch(() => {}).finally(() => { sending = false; });
  };
  const canQuickLaunch = (event: MouseEvent) => quickLaunchAvailable() && !event.ctrlKey && canInteract(event);
  const launchSelectedApp = async (app: string) => {
    engine.pausePettingForClick();
    const currentHead = () => quickLaunchAvailable() && settings.quickLaunchApp === app ? renderedHead : null;
    void showQuickLaunchFeedback(app, currentHead, () => codexStack.bounds());
    try {
      await invoke('launch_app', { expectedApp: app });
    } catch {
      showUpdateToast(t('menu.quick_launch_open_error'), { autoHideMs: 3200 });
    }
  };
  let facePress: { x: number; y: number; count: number; app: string } | null = null;
  let priorFaceClick: string | null = null;
  const movedFromFacePress = (event: MouseEvent) => facePress !== null
    && Math.hypot(event.clientX - facePress.x, event.clientY - facePress.y) >= 5;
  const resetFacePress = () => {
    facePress = null;
    priorFaceClick = null;
  };

  const handleCanvasMouseDown = (e: MouseEvent) => {
    facePress = null;
    if (e.button !== 0 || petProtected()) {
      resetFacePress();
      return;
    }
    closeContextMenu();
    if (settings.quickLaunchApp && renderedHead && canQuickLaunch(e)
      && hitsFufuHead(renderedHead, e.clientX / window.innerWidth, e.clientY / window.innerHeight)) {
      engine.pausePettingForClick();
      facePress = { x: e.clientX, y: e.clientY, count: e.detail, app: settings.quickLaunchApp };
      return;
    }
    resetFacePress();
    if (twinTailPickerOpen) {
      const hit = engine.hitTestKeyAtClientPoint(e.clientX, e.clientY);
      if (hit) {
        e.preventDefault();
        e.stopPropagation();
        toggleTwinTailKeyId(hit.id);
        return;
      }
    }
    if (canInteract(e)) void startPetDrag();
  };
  canvas.addEventListener('mousedown', handleCanvasMouseDown);
  canvas3d.addEventListener('mousedown', handleCanvasMouseDown);

  window.addEventListener('mousemove', (e) => {
    if (!facePress) return;
    if (!(e.buttons & 1) || !canInteract(e)) {
      resetFacePress();
    } else if (movedFromFacePress(e)) {
      resetFacePress();
      void startPetDrag(true);
    }
  });
  window.addEventListener('mouseup', (e) => {
    if (e.button !== 0 || !facePress) return;
    const press = facePress;
    if (movedFromFacePress(e) || !canQuickLaunch(e) || settings.quickLaunchApp !== press.app) {
      resetFacePress();
      return;
    }
    facePress = null;
    if (press.count === 2 && priorFaceClick === press.app) {
      priorFaceClick = null;
      void launchSelectedApp(press.app);
    } else {
      priorFaceClick = press.count === 1 ? press.app : null;
    }
  });
  window.addEventListener('blur', resetFacePress);

  // Right-click opens sleek dark glass settings menu (both 2D & 3D canvases!)
  const handleCanvasContextMenu = (e: MouseEvent) => {
    resetFacePress();
    e.preventDefault();
    if (twinTailPickerSaving || petProtected()) return;
    if (twinTailPickerOpen) {
      closeTwinTailPicker();
    }
    if (settings.clickThroughLocked && !altOverride && !e.altKey) return;
    openContextMenu(e.clientX, e.clientY);
  };
  canvas.addEventListener('contextmenu', handleCanvasContextMenu);
  canvas3d.addEventListener('contextmenu', handleCanvasContextMenu);

  // Side menu window auto-closes on its own focus loss; do NOT close on main blur (clicking the menu blurs main!)
  window.addEventListener('keydown', (e) => {
    if (twinTailPickerOpen) {
      // Enter and Space can be selected without activating the focused toolbar button.
      e.preventDefault();
    } else if (e.key === 'Escape') {
      closeContextMenu();
    }
  });

  menuEl.addEventListener('click', (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>(
      '[data-action], [data-scale], [data-collar], [data-headphonemode], [data-kblayout], [data-kborient], [data-twin-tail-mode], [data-fpscap], [data-lang]',
    );
    if (!target) return;

    const fpsAttr = target.dataset.fpscap;
    if (fpsAttr === '0' || fpsAttr === '30') {
      void applySettingsPatch({ fpsCap: fpsAttr === '30' ? 30 : 0 });
      return;
    }

    const langAttr = target.dataset.lang;
    if (langAttr) {
      void applySettingsPatch({ language: normalizeLanguageSetting(langAttr) });
      return;
    }

    const headphoneAttr = target.dataset.headphonemode;
    if (headphoneAttr === 'auto' || headphoneAttr === 'on' || headphoneAttr === 'off') {
      void applySettingsPatch({ headphoneMode: headphoneAttr });
      return;
    }

    const collarAttr = target.dataset.collar;
    if (
      collarAttr === 'none' ||
      collarAttr === 'red' ||
      collarAttr === 'blue' ||
      collarAttr === 'pink' ||
      collarAttr === 'green'
    ) {
      void applySettingsPatch({ collarColor: collarAttr });
      return;
    }

    const kbLayoutAttr = target.dataset.kblayout;
    if (kbLayoutAttr === '65' || kbLayoutAttr === '108') {
      if (target instanceof HTMLButtonElement && target.disabled) return;
      void applySettingsPatch({ keyboardLayout: kbLayoutAttr });
      closeContextMenu();
      return;
    }

    const kbOrientAttr = target.dataset.kborient;
    if (kbOrientAttr === 'fufu' || kbOrientAttr === 'viewer') {
      void applySettingsPatch({ keyboardOrientation: kbOrientAttr });
      closeContextMenu();
      return;
    }

    const twinTailModeAttr = target.dataset.twinTailMode;
    if (
      twinTailModeAttr === 'smart' ||
      twinTailModeAttr === 'custom' ||
      twinTailModeAttr === 'edge' ||
      twinTailModeAttr === 'off'
    ) {
      void applySettingsPatch({ twinTailKeyMode: twinTailModeAttr });
      return;
    }

    const scaleAttr = target.dataset.scale;
    if (scaleAttr) {
      void applySettingsPatch({ scale: Number(scaleAttr) });
      closeContextMenu();
      return;
    }

    switch (target.dataset.action) {
      case 'toggle-companion':
        void applySettingsPatch({ companionEnabled: !settings.companionEnabled });
        break;
      case 'toggle-companion-sound':
        void applySettingsPatch({ companionSound: !settings.companionSound });
        break;
      case 'toggle-privacy':
        void applySettingsPatch({ privacyPasswordGuard: !(settings.privacyPasswordGuard !== false) });
        break;
      case 'toggle-bubbles':
        void applySettingsPatch({ showKeyBubbles: !settings.showKeyBubbles });
        break;
      case 'toggle-agent-sessions':
        void applySettingsPatch({ showAgentSessions: settings.showAgentSessions === false });
        break;
      case 'toggle-codex-compactions':
        void applySettingsPatch({ showCodexCompactionCounts: settings.showCodexCompactionCounts === false });
        break;
      case 'toggle-lock':
        void applySettingsPatch({ clickThroughLocked: !settings.clickThroughLocked });
        closeContextMenu();
        break;
      case 'toggle-top':
        void applySettingsPatch({ alwaysOnTop: !settings.alwaysOnTop });
        break;
      case 'toggle-autostart':
        void applySettingsPatch({ autostart: !settings.autostart });
        break;
      case 'desktop-shortcut':
        void createDesktopShortcut();
        break;
      case 'check-update':
        void triggerManualUpdateCheck();
        break;
      case 'open-twin-tail-picker':
        void openTwinTailPicker();
        break;
      case 'reset-pos':
        void invoke('reset_position');
        closeContextMenu();
        break;
      case 'quit':
        void invoke('quit_app');
        break;
    }
  });

  // On Windows 7/8 (where Microsoft WebView2 does not support DirectComposition alpha),
  // stream the live 2D Canvas RGBA pixels via zero-copy binary IPC to a native Win32
  // UpdateLayeredWindow(ULW_ALPHA) presenter window for true 256-level per-pixel anti-aliased
  // transparency (zero white box, zero jagged edges) on both Aero and Win7 Basic desktops.
  try {
    const useWin7Ulw = await invoke<boolean>('is_win7_ulw_mode');
    if (useWin7Ulw) {
      isWin7Ulw = true;
      activateRenderEngine();
      document.documentElement.classList.add('win7-ulw-mode');
      const petCtx = canvas.getContext('2d');
      let win7Visible = true;
      let frameBusy = false;
      let lastPresentMs = 0;
      let lastFrameKey = '';
      let lastOverlayKey = '';

      const syncWin7Overlay = (focusMenu = false) => {
        const dpr = Math.max(window.devicePixelRatio || 1, 1);
        const physW = Math.max(1, Math.round(window.innerWidth * dpr));
        const physH = Math.max(1, Math.round(window.innerHeight * dpr));
        const rects: number[] = [];
        const threads = codexStack.bounds();
        if (threads) {
          rects.push(
            Math.max(0, Math.floor(threads.left * dpr)),
            Math.max(0, Math.floor(threads.top * dpr)),
            Math.min(physW, Math.ceil(threads.right * dpr)),
            Math.min(physH, Math.ceil(threads.bottom * dpr)),
            Math.round(13 * dpr),
          );
        }

        if (menuEl && !menuEl.classList.contains('hidden')) {
          const r = menuEl.getBoundingClientRect();
          if (r.width > 2 && r.height > 2) {
            rects.push(
              Math.max(0, Math.floor(r.left * dpr)),
              Math.max(0, Math.floor(r.top * dpr)),
              Math.min(physW, Math.ceil(r.right * dpr)),
              Math.min(physH, Math.ceil(r.bottom * dpr)),
              Math.round(12 * dpr),
            );
          }
        }
        if (twinTailPickerBarEl && !twinTailPickerBarEl.classList.contains('hidden')) {
          const toolbar = twinTailPickerBarEl.getBoundingClientRect();
          const closeButton = btnTwinTailCancelEl.getBoundingClientRect();
          const pickerRegions = [
            { rect: toolbar, radius: 13 },
            { rect: closeButton, radius: closeButton.width / 2 },
          ];
          for (const { rect, radius } of pickerRegions) {
            if (rect.width <= 2 || rect.height <= 2) continue;
            rects.push(
              Math.max(0, Math.floor(rect.left * dpr)),
              Math.max(0, Math.floor(rect.top * dpr)),
              Math.min(physW, Math.ceil(rect.right * dpr)),
              Math.min(physH, Math.ceil(rect.bottom * dpr)),
              Math.round(radius * dpr),
            );
          }
        }
        if (updateToastEl && !updateToastEl.classList.contains('hidden')) {
          const r = updateToastEl.getBoundingClientRect();
          if (r.width > 2 && r.height > 2) {
            const top = Math.max(0, Math.floor(r.top * dpr));
            const bot = Math.min(physH, Math.ceil(r.bottom * dpr));
            rects.push(
              Math.max(0, Math.floor(r.left * dpr)),
              top,
              Math.min(physW, Math.ceil(r.right * dpr)),
              bot,
              Math.max(8, Math.round((bot - top) / 2)),
            );
          }
        }

        const key = rects.join(',');
        if (!focusMenu && key === lastOverlayKey) return;
        lastOverlayKey = key;
        void invoke('win7_sync_overlay', { rects, focusMenu });
      };
      syncWin7OverlayFn = syncWin7Overlay;

      await listen<{ x: number; y: number }>('kuro-win7-contextmenu', (ev) => {
        openContextMenu(ev.payload.x, ev.payload.y);
      });
      await listen('kuro-win7-close-menu', () => {
        closeContextMenu();
      });
      await listen<string>('kuro-win7-quick-launch', ({ payload: app }) => {
        if (quickLaunchAvailable() && app === settings.quickLaunchApp) {
          void launchSelectedApp(app);
        }
      });
      await listen<boolean>('kuro-win7-visibility', (ev) => {
        win7Visible = Boolean(ev.payload);
        if (win7Visible) {
          lastFrameKey = '';
        }
      });

      const frameCanvas = document.createElement('canvas');
      const frameCtx = frameCanvas.getContext('2d', { willReadFrequently: true });
      const presentWin7Frame = () => {
        if (!win7Visible || frameBusy || !petCtx) return;
        const now = performance.now();
        if (now - lastPresentMs < 28) return;
        const w = canvas.width;
        const h = canvas.height;
        if (w < 8 || h < 8) return;

        const feedback = getQuickLaunchFeedback();
        let source = petCtx;
        if (feedback?.complete && feedback.naturalWidth > 0 && frameCtx) {
          if (frameCanvas.width !== w) frameCanvas.width = w;
          if (frameCanvas.height !== h) frameCanvas.height = h;
          frameCtx.clearRect(0, 0, w, h);
          frameCtx.drawImage(canvas, 0, 0);
          const petBounds = canvas.getBoundingClientRect();
          const iconBounds = feedback.getBoundingClientRect();
          const scaleX = w / petBounds.width;
          const scaleY = h / petBounds.height;
          frameCtx.globalAlpha = Number(getComputedStyle(feedback).opacity);
          frameCtx.drawImage(feedback, (iconBounds.x - petBounds.x) * scaleX, (iconBounds.y - petBounds.y) * scaleY,
            iconBounds.width * scaleX, iconBounds.height * scaleY);
          frameCtx.globalAlpha = 1;
          source = frameCtx;
        }
        const imgData = source.getImageData(0, 0, w, h);
        const u32 = new Uint32Array(
          imgData.data.buffer,
          imgData.data.byteOffset,
          imgData.data.byteLength >>> 2,
        );
        let hash = 2166136261 >>> 0;
        hash = Math.imul(hash ^ w, 16777619) >>> 0;
        hash = Math.imul(hash ^ h, 16777619) >>> 0;
        for (let i = 0; i < u32.length; i++) {
          hash = Math.imul(hash ^ u32[i], 16777619) >>> 0;
        }
        const key = `${w}x${h}:${hash}`;
        if (key === lastFrameKey) return;

        lastFrameKey = key;
        lastPresentMs = now;
        frameBusy = true;
        const payload = new Uint8Array(
          imgData.data.buffer,
          imgData.data.byteOffset,
          imgData.data.byteLength,
        );
        void invoke('win7_present_frame', payload, {
          headers: { 'x-w': String(w), 'x-h': String(h) },
        }).finally(() => {
          frameBusy = false;
        });
      };

      engine.onAfterRender = presentWin7Frame;
      // Kick initial presentation immediately & keep overlay bounds in sync if toast/menu resizes
      setTimeout(presentWin7Frame, 30);
      setInterval(() => syncWin7Overlay(false), 200);
    }
  } catch {
    // Non-Win7 or unsupported: keep native transparency untouched
  }

  // Issue #41 safety reminder: when click-through lock was persisted across restarts,
  // briefly show a one-click [解锁] toast so users can never feel trapped (even at 20%-36% scale).
  if (settings.clickThroughLocked && !(settings.obsEnabled && settings.obsHidePet)) {
    showUpdateToast(formatLockedToastText(true), {
      showUnlock: true,
      autoHideMs: 5200,
      kind: 'transient',
    });
  }

  void watchCompanionStartError((message) => {
    if (!message) {
      if (currentToastKind === 'companion-error') hideUpdateToast(true);
    } else if (!updateBusy && (currentToastKind === null || btnToastUnlockEl.classList.contains('hidden'))) {
      showUpdateToast(message, { autoHideMs: 6500, kind: 'companion-error' });
    }
  });

  try {
    const installed = localStorage.getItem(INSTALL_VERSION_KEY);
    if (installed) localStorage.removeItem(INSTALL_VERSION_KEY);
    if (installed === appVersion) showUpdateToast('✓ ' + t('toast.installed', { ver: appVersion }), {
      kind: 'installed', autoHideMs: 3200,
    });
  } catch { /* Storage may be disabled. */ }

  // If the background updater already discovered a release before the webview finished loading, show it.
  try {
    const cachedUpd = await invoke<UpdateInfo | null>('get_cached_update_info');
    if (cachedUpd?.hasUpdate) {
      latestUpdateInfo = preferUpdate(latestUpdateInfo, cachedUpd);
      setUpdateHint(`⬆ v${cachedUpd.latestVersion}`, 'ready');
      if (updateToastEl.classList.contains('hidden')) {
        showPendingUpdateToast();
      }
    }
  } catch {
    // Ignore if command unavailable
  }
}

void bootstrap();
