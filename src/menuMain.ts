import { preferUpdate, type UpdateInfo } from './updateInfo';
import { type CompanionSettings, bindCompanionMenu, saveMenuSettings, syncCompanionMenu, watchCompanionStartError } from './companionMenu';
import { FUFU_ID } from './fufuMotion';
import './style.css';
import { windowContentReady } from './windowMotion';
import { invoke } from '@tauri-apps/api/core';
import { mcp as mcpAvailable } from './features.json';
import { emitTo, listen } from '@tauri-apps/api/event';
import { DEFAULT_TWIN_TAIL_KEY_IDS, type KeyboardOrientation, type TwinTailKeyMode } from './fufuEngine';
import { FUFU_SKIN } from './fufuSkins';
import type { KeyboardLayoutId } from './keyboardLayout';
import { bindQuickLaunchMenu, syncQuickLaunchMenu } from './quickLaunchMenu';
import {
  applyDomTranslations,
  isMacPlatform,
  normalizeLanguageSetting,
  setActiveLocale,
  t,
} from './i18n';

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
  obsEnabled: boolean;
  obsPort: number;
  obsHidePet: boolean;
  renderMode?: '2d' | '3d';
  collarColor?: 'none' | 'red' | 'blue' | 'pink' | 'green';
  headphoneMode?: 'auto' | 'on' | 'off';
  fpsCap?: number;
  language?: string;
}

interface UpdateProgressEvent {
  stage: 'checking' | 'manual_available' | 'available' | 'up_to_date' | 'no_release' | 'downloading' | 'download_progress' | 'verifying' | 'installing' | 'browser_download' | 'downloaded' | 'install_error' | 'error';
  message: string;
  info?: UpdateInfo | null;
}

type MenuTabId = 'appearance' | 'system';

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
  obsEnabled: false,
  obsPort: 27421,
  obsHidePet: false,
  renderMode: '2d',
  collarColor: 'none',
  headphoneMode: 'off',
  fpsCap: 0,
  language: 'auto',
};

let systemLocale: string | null = null;
let sliderDragging = false;
let currentAppVersion = '1.1.0';
let cachedUpdateInfo: UpdateInfo | null = null;
let updateBusy: 'checking' | 'installing' | null = null;
let activeTab: MenuTabId = 'appearance';

const menuEl = document.getElementById('context-menu') as HTMLDivElement;
const tabBodyEl = document.getElementById('menu-tab-body') as HTMLDivElement | null;
const scaleSliderEl = document.getElementById('scale-slider') as HTMLInputElement;
const scaleValueEl = document.getElementById('scale-value') as HTMLButtonElement;
const twinTailModeBadgeEl = document.getElementById('twin-tail-mode-badge') as HTMLSpanElement;
const twinTailKeysCountEl = document.getElementById('twin-tail-keys-count') as HTMLSpanElement;
const btnObsHideEl = document.getElementById('btn-obs-hide') as HTMLButtonElement;
const btnCheckUpdateEl = document.getElementById('btn-check-update') as HTMLButtonElement | null;

function switchTab(nextTab: MenuTabId): void {
  activeTab = nextTab;
  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
    const isActive = btn.dataset.tab === activeTab;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
  });
  document.querySelectorAll<HTMLElement>('[data-tab-panel]').forEach((panel) => {
    panel.classList.toggle('hidden', panel.dataset.tabPanel !== activeTab);
  });
  if (tabBodyEl) {
    tabBodyEl.scrollTop = 0;
  }
}

function renderFooterUpdateState(customLabel?: string): void {
  const hint = document.getElementById('update-hint');
  const isReady = !updateBusy && !customLabel && Boolean(cachedUpdateInfo?.hasUpdate);
  if (btnCheckUpdateEl) {
    btnCheckUpdateEl.disabled = Boolean(updateBusy);
    btnCheckUpdateEl.classList.toggle('update-ready', isReady);
  }
  if (!hint) return;
  if (updateBusy) {
    hint.textContent = t(updateBusy === 'installing' ? 'menu.updating_short' : 'menu.checking_short');
  } else if (customLabel) {
    hint.textContent = customLabel;
  } else if (cachedUpdateInfo?.hasUpdate) {
    hint.textContent = cachedUpdateInfo.downloadUrl
      ? `⬆ ${t('menu.update_ready', { ver: cachedUpdateInfo.latestVersion })}`
      : `↗ ${t('toast.btn_open')} · v${cachedUpdateInfo.latestVersion}`;
  } else {
    hint.textContent = t('menu.check_update', { ver: currentAppVersion });
  }
}

function closeMenu(): void {
  void invoke('close_context_menu');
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

function syncUI(): void {
  setActiveLocale(settings.language, systemLocale);
  applyDomTranslations();

  const setCheck = (id: string, on: boolean) => {
    const el = document.getElementById(id);
    if (el) el.textContent = on ? '✓' : '';
  };

  setCheck('chk-privacy', settings.privacyPasswordGuard !== false);
  setCheck('chk-bubbles', settings.showKeyBubbles);
  syncQuickLaunchMenu(settings.quickLaunchApp);
  syncCompanionMenu(settings);
  setCheck('chk-lock', settings.clickThroughLocked);
  setCheck('chk-top', settings.alwaysOnTop);
  setCheck('chk-autostart', settings.autostart);
  setCheck('chk-obs', Boolean(settings.obsEnabled));
  setCheck('chk-obs-hide', Boolean(settings.obsEnabled && settings.obsHidePet));

  if (btnObsHideEl) {
    btnObsHideEl.classList.toggle('hidden', !settings.obsEnabled);
  }
  const obsHint = document.getElementById('obs-copy-hint');
  if (obsHint && !obsHint.classList.contains('copied')) {
    obsHint.textContent = settings.obsEnabled ? `:${settings.obsPort || 27421}` : t('menu.obs_hint');
  }

  if (!sliderDragging) {
    updateScaleSliderVisual(settings.scale);
  }

  const kbLayout: KeyboardLayoutId = settings.keyboardLayout === '108' ? '108' : '65';
  const kbOrient: KeyboardOrientation = settings.keyboardOrientation === 'viewer' ? 'viewer' : 'fufu';
  document.querySelectorAll<HTMLButtonElement>('[data-kblayout]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.kblayout === kbLayout);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-kborient]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.kborient === kbOrient);
  });

  const fpsCap = settings.fpsCap === 30 ? '30' : '0';
  document.querySelectorAll<HTMLButtonElement>('[data-fpscap]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.fpscap === fpsCap);
  });

  const langSetting = normalizeLanguageSetting(settings.language);
  document.querySelectorAll<HTMLButtonElement>('[data-lang]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lang === langSetting);
  });

  const twinTailMode: TwinTailKeyMode =
    settings.twinTailKeyMode === 'custom' ||
    settings.twinTailKeyMode === 'edge' ||
    settings.twinTailKeyMode === 'off'
      ? settings.twinTailKeyMode
      : 'smart';
  const twinTailIds = Array.isArray(settings.twinTailKeyIds) ? settings.twinTailKeyIds : [...DEFAULT_TWIN_TAIL_KEY_IDS];
  document.querySelectorAll<HTMLButtonElement>('[data-twin-tail-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.twinTailMode === twinTailMode);
  });
  if (twinTailModeBadgeEl) {
    twinTailModeBadgeEl.textContent = t(`menu.twin_tail_badge_${twinTailMode}`);
  }
  if (twinTailKeysCountEl) {
    twinTailKeysCountEl.textContent = t('menu.twin_tail_keys_count', { count: twinTailIds.length });
  }

  const activeFufu = FUFU_SKIN;

  const renderMode = settings.renderMode === '2d' ? '2d' : '3d';
  const collarColor =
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

  const headphoneMode =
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

  renderFooterUpdateState();
}

async function applySettingsPatch(patch: Partial<AppSettings>): Promise<void> {
  const revision = ++settingsRevision;
  const next = { ...settings, ...patch };
  if (patch.companionEnabled === undefined) {
    settings = next;
    syncUI();
  }
  try {
    const updated = await saveMenuSettings<AppSettings>(next, patch);
    if (revision !== settingsRevision) return;
    settings = updated;
    syncUI();
  } catch (err) {
    console.error('Failed to update settings:', err);
  }
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  document.body.removeChild(ta);
}

async function copyObsUrl(): Promise<void> {
  const hint = document.getElementById('obs-copy-hint');
  try {
    if (!settings.obsEnabled) {
      await applySettingsPatch({ obsEnabled: true });
    }
    const url = await invoke<string>('get_obs_url');
    await copyText(url);
    if (hint) {
      hint.textContent = t('menu.copied_hint');
      hint.classList.add('copied');
      setTimeout(() => {
        hint.classList.remove('copied');
        hint.textContent = settings.obsEnabled ? `:${settings.obsPort || 27421}` : t('menu.obs_hint');
      }, 2000);
    }
  } catch (err) {
    console.error('Failed to copy OBS url:', err);
  }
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
    console.error('Failed to create shortcut:', err);
    if (hint) {
      hint.textContent = '✕';
      setTimeout(() => {
        hint.textContent = 'KuroFufu';
      }, 1800);
    }
  }
}

async function triggerManualUpdateCheck(): Promise<void> {
  if (updateBusy) return;
  if (cachedUpdateInfo?.hasUpdate) {
    if (cachedUpdateInfo.downloadUrl) {
      updateBusy = 'installing';
      renderFooterUpdateState();
      closeMenu();
      try {
        await emitTo('main', 'kuro-install-request', cachedUpdateInfo);
      } catch {
        updateBusy = null;
        renderFooterUpdateState();
      }
      return;
    }
    if (cachedUpdateInfo.releaseUrl) {
      void invoke('open_release_page', { url: cachedUpdateInfo.releaseUrl });
      closeMenu();
      return;
    }
  }

  updateBusy = 'checking';
  renderFooterUpdateState();
  try {
    // The native worker delivers the result to the pet even if this window closes.
    const info = await invoke<UpdateInfo>('check_for_update');
    cachedUpdateInfo = preferUpdate(cachedUpdateInfo, info);
    if (updateBusy !== 'checking') return;
    updateBusy = null;
    if (cachedUpdateInfo.hasUpdate) {
      renderFooterUpdateState();
      if (cachedUpdateInfo.downloadUrl) closeMenu();
    } else {
      renderFooterUpdateState(info.latestVersion ? `✓ v${info.currentVersion}` : t('toast.no_release'));
      setTimeout(() => {
        renderFooterUpdateState();
      }, 2200);
    }
  } catch {
    if (updateBusy !== 'checking') return;
    updateBusy = null;
    renderFooterUpdateState(`⚠ ${t('menu.update_retry')}`);
    setTimeout(() => {
      renderFooterUpdateState();
    }, 2200);
  }
}

async function bootstrap(): Promise<void> {
  bindQuickLaunchMenu();
  bindCompanionMenu(provider => void applySettingsPatch({ companionProvider: provider }));
  if (isMacPlatform()) {
    const shortcutBtn = document.getElementById('btn-desktop-shortcut');
    if (shortcutBtn) shortcutBtn.classList.add('hidden');
  }

  let inTauri = true;
  try {
    await listen<AppSettings>('kuro-settings', (ev) => {
      settingsRevision++;
      settings = ev.payload;
      syncUI();
    });
    const revision = ++settingsRevision;
    const [loadedSettings, ver, cachedUpd, resolvedLoc] = await Promise.all([
      invoke<AppSettings>('get_settings'),
      invoke<string>('get_app_version'),
      invoke<UpdateInfo | null>('get_cached_update_info').catch(() => null),
      invoke<string>('get_system_locale').catch(() => ''),
    ]);
    if (revision === settingsRevision) settings = loadedSettings;
    if (ver) {
      currentAppVersion = ver;
    }
    if (cachedUpd) {
      cachedUpdateInfo = preferUpdate(cachedUpdateInfo, cachedUpd);
    }
    if (resolvedLoc) {
      systemLocale = resolvedLoc;
    }
  } catch (err) {
    inTauri = false;
    console.warn('Running menu outside Tauri IPC:', err);
    // Allow static browser layout verification via ?lang=en-US&tab=system&obs=1
    const params = new URLSearchParams(window.location.search);
    const qLang = params.get('lang');
    if (qLang) settings.language = qLang;
    if (params.get('obs') === '1') settings.obsEnabled = true;
    const qTab = params.get('tab');
    if (qTab === 'appearance' || qTab === 'system') activeTab = qTab;
  }
  syncUI();
  switchTab(activeTab);
  windowContentReady();

  if (inTauri) {
    void watchCompanionStartError();
    const isWin7 = await invoke<boolean>('is_win7_ulw_mode').catch(() => false);
    if (isWin7) {
      document.documentElement.classList.add('win7-ulw-mode');
    }
  }

  document.getElementById('btn-close-menu')?.addEventListener('click', () => closeMenu());

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenu();
  });

  if (scaleSliderEl) {
    scaleSliderEl.addEventListener('pointerdown', () => {
      sliderDragging = true;
    });
    scaleSliderEl.addEventListener('input', () => {
      sliderDragging = true;
      const nextScale = Math.max(0.2, Math.min(1.5, Number(scaleSliderEl.value) / 100));
      updateScaleSliderVisual(nextScale);
      void invoke('preview_scale', { scale: nextScale }).catch(() => {});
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

  menuEl.addEventListener('click', (e) => {
    const tabBtn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-tab]');
    if (tabBtn) {
      const next = tabBtn.dataset.tab;
      if (next === 'appearance' || next === 'system') {
        switchTab(next);
      }
      return;
    }

    const target = (e.target as HTMLElement).closest<HTMLElement>(
      '[data-action], [data-collar], [data-headphonemode], [data-kblayout], [data-kborient], [data-twin-tail-mode], [data-fpscap], [data-lang]',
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
      return;
    }

    const kbOrientAttr = target.dataset.kborient;
    if (kbOrientAttr === 'fufu' || kbOrientAttr === 'viewer') {
      void applySettingsPatch({ keyboardOrientation: kbOrientAttr });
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
        closeMenu();
        break;
      case 'toggle-top':
        void applySettingsPatch({ alwaysOnTop: !settings.alwaysOnTop });
        break;
      case 'toggle-autostart':
        void applySettingsPatch({ autostart: !settings.autostart });
        break;
      case 'toggle-obs': {
        const nextObs = !settings.obsEnabled;
        void applySettingsPatch({
          obsEnabled: nextObs,
          obsHidePet: nextObs ? settings.obsHidePet : false,
        });
        break;
      }
      case 'copy-obs':
        void copyObsUrl();
        break;
      case 'toggle-obs-hide':
        void applySettingsPatch({ obsHidePet: !settings.obsHidePet });
        if (!settings.obsHidePet) {
          closeMenu();
        }
        break;
      case 'open-twin-tail-picker':
        void invoke('open_twin_tail_picker_from_menu');
        break;
      case 'desktop-shortcut':
        void createDesktopShortcut();
        break;
      case 'reset-pos':
        void invoke('reset_position');
        closeMenu();
        break;
      case 'check-update':
        void triggerManualUpdateCheck();
        break;
      case 'quit':
        void invoke('quit_app');
        break;
    }
  });

  if (!inTauri) return;

  let transferEnded = false;
  await listen<UpdateProgressEvent>('kuro-update-status', (ev) => {
    const { stage } = ev.payload;
    if (stage === 'download_progress') return;
    const terminal = ['install_error', 'downloaded', 'browser_download'].includes(stage);
    if (terminal) transferEnded = true;
    // A separate tray check (even a failed check) cannot end the transfer.
    if (updateBusy === 'installing' && !terminal) return;
    if (ev.payload.info) {
      cachedUpdateInfo = preferUpdate(cachedUpdateInfo, ev.payload.info);
    }
    if (['available', 'manual_available'].includes(ev.payload.stage) && cachedUpdateInfo?.hasUpdate) {
      updateBusy = null;
      renderFooterUpdateState();
    } else if (
      ev.payload.stage === 'downloading' ||
      ev.payload.stage === 'verifying' ||
      ev.payload.stage === 'installing'
    ) {
      updateBusy = 'installing';
      renderFooterUpdateState();
    } else if (terminal || ['up_to_date', 'no_release', 'error'].includes(stage)) {
      updateBusy = null;
      renderFooterUpdateState();
    }
  });

  // The menu webview may have been reclaimed during a long download.
  // Subscribe before fetching the snapshot so a terminal event always wins.
  void invoke<boolean>('is_update_installing').then(active => {
    if (!transferEnded && active) {
      updateBusy = 'installing';
      renderFooterUpdateState();
    }
  }).catch(() => {});

  await listen('kuro-menu-opened', async () => {
    try {
      const revision = ++settingsRevision;
      const [latestSettings, cachedUpd, resolvedLoc] = await Promise.all([
        invoke<AppSettings>('get_settings'),
        invoke<UpdateInfo | null>('get_cached_update_info').catch(() => null),
        invoke<string>('get_system_locale').catch(() => ''),
      ]);
      if (revision === settingsRevision) settings = latestSettings;
      if (cachedUpd) {
        cachedUpdateInfo = preferUpdate(cachedUpdateInfo, cachedUpd);
      }
      if (resolvedLoc) {
        systemLocale = resolvedLoc;
      }
      syncUI();
      if (tabBodyEl) tabBodyEl.scrollTop = 0;
    } catch {}
  });
}

void bootstrap();
