import { FUFU_ID } from './fufuMotion';
import {
  DEFAULT_TWIN_TAIL_KEY_IDS,
  KuroFufuEngine,
  type KeyboardOrientation,
  type TwinTailKeyMode,
} from './fufuEngine';
import { fufuAudio } from './audio';
import { AgentCompanion, type CompanionStatus } from './agentCompanion';
import { setActiveLocale } from './i18n';
import { FUFU_SKIN, supports3D, type FufuSkinConfig } from './fufuSkins';
import type { KeyboardLayoutId } from './keyboardLayout';
import type { CollarColorId, KuroFufuEngine3D } from './fufuEngine3d';

type ObsRenderMode = '2d' | '3d';
type ObsHeadphoneMode = 'auto' | 'on' | 'off';

interface ObsAppSettings {
  scale?: number;
  language?: string;
  companionEnabled?: boolean;
  showKeyBubbles?: boolean;
  keyboardLayout?: KeyboardLayoutId;
  keyboardOrientation?: KeyboardOrientation;
  twinTailKeyMode?: TwinTailKeyMode;
  twinTailKeyIds?: string[];
  renderMode?: ObsRenderMode;
  collarColor?: CollarColorId;
  headphoneMode?: ObsHeadphoneMode;
}

type InputEvent =
  | { kind: 'keyDown'; vk: number; scan: number; repeat: boolean }
  | { kind: 'keyUp'; vk: number; scan: number }
  | { kind: 'mouseDown'; button: string }
  | { kind: 'mouseUp'; button: string }
  | { kind: 'mouseWheel'; delta: number }
  | { kind: 'mouseMove'; x: number; y: number; nx: number; ny: number }
  | { kind: 'privacyTyping' };

interface ObsStateSnapshot {
  settings?: ObsAppSettings;
  privacy?: boolean;
  gameActive?: boolean;
  companion?: CompanionStatus[];
}

const canvas = document.getElementById('obs-canvas') as HTMLCanvasElement;
const canvas3d = document.getElementById('obs-canvas-3d') as HTMLCanvasElement;
const engine = new KuroFufuEngine(canvas);
const companion = new AgentCompanion(engine);

let engine3d: KuroFufuEngine3D | null = null;
let loading3d: Promise<void> | null = null;
let active3d = false;
let webglBlocked = false;
let privacyActive = false;
let gameActive = false;

// Mute audio inside OBS Browser Source so purring never double-plays on stream
fufuAudio.setEnabled(false);

// Optional query overrides for streamers (e.g. /obs?scale=1.15&bubbles=0&layout=108&orient=viewer)
const params = new URLSearchParams(window.location.search);
const overrideCollarRaw = params.get('collar')?.trim().toLowerCase() || null;
const overrideCollar: CollarColorId | null =
  overrideCollarRaw === 'none' ||
  overrideCollarRaw === 'red' ||
  overrideCollarRaw === 'blue' ||
  overrideCollarRaw === 'pink' ||
  overrideCollarRaw === 'green'
    ? overrideCollarRaw
    : null;
const overrideHeadphoneRaw = params.get('headphones')?.trim().toLowerCase() || null;
const overrideHeadphones: ObsHeadphoneMode | null =
  overrideHeadphoneRaw === 'auto' || overrideHeadphoneRaw === 'on' || overrideHeadphoneRaw === 'off'
    ? overrideHeadphoneRaw
    : null;
const overrideLayout = params.get('layout') === '108' ? '108' : params.get('layout') === '65' ? '65' : null;
const overrideOrientRaw = params.get('orient');
const overrideOrient =
  overrideOrientRaw === 'viewer' ? 'viewer' :
    overrideOrientRaw === 'fufu' || overrideOrientRaw === 'cat' ? 'fufu' : null;
const overrideBubbles = params.has('bubbles') ? params.get('bubbles') !== '0' && params.get('bubbles') !== 'false' : null;
const rawScaleParam = params.get('scale');
const overrideScale =
  rawScaleParam !== null && Number.isFinite(Number(rawScaleParam))
    ? Math.max(0.2, Math.min(2.0, Number(rawScaleParam)))
    : null;

let currentSettings: ObsAppSettings = {
  scale: 1,
  showKeyBubbles: true,
  keyboardLayout: '65',
  keyboardOrientation: 'fufu',
  twinTailKeyMode: 'smart',
  twinTailKeyIds: [...DEFAULT_TWIN_TAIL_KEY_IDS],
  renderMode: '2d',
  collarColor: 'none',
  headphoneMode: 'off',
};

function computeObsHeadphonesOn(activeFufu: FufuSkinConfig | undefined): boolean {
  if (activeFufu?.id === 'dafeiyu' || activeFufu?.id === FUFU_ID) return false;
  const hm: ObsHeadphoneMode =
    overrideHeadphones ||
    (currentSettings.headphoneMode === 'auto' || currentSettings.headphoneMode === 'on'
      ? currentSettings.headphoneMode
      : 'off');
  if (hm === 'on') return true;
  if (hm === 'off') return false;
  return gameActive;
}

function syncObs3D(
  activeFufu: FufuSkinConfig | undefined,
  mode: ObsRenderMode,
  collar: CollarColorId,
  layout: KeyboardLayoutId,
  orient: KeyboardOrientation,
  twinTailMode: TwinTailKeyMode,
  twinTailIds: string[],
  showBubbles: boolean,
): void {
  const want3d = mode === '3d' && Boolean(activeFufu && supports3D(activeFufu.id)) && !webglBlocked;
  if (!want3d) {
    if (active3d) {
      engine3d?.stop();
      canvas3d.classList.add('hidden');
      canvas.classList.remove('hidden');
      engine.resize();
      engine.start();
      active3d = false;
    }
    return;
  }

  if (engine3d) {
    engine3d.showKeyBubbles = showBubbles;
    engine3d.setRenderStyle('3d');
    if (activeFufu) engine3d.setFufuSkin(activeFufu);
    engine3d.setCollar(collar);
    engine3d.setHeadphones(computeObsHeadphonesOn(activeFufu));
    engine3d.setKeyboardConfig(layout, orient);
    engine3d.setTwinTailKeyConfig(twinTailMode, twinTailIds);
    engine3d.setRenderScale(overrideScale ?? 1.0);
    engine3d.setPrivacyMode(privacyActive);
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

  if (!loading3d) {
    loading3d = import('./fufuEngine3d')
      .then(({ KuroFufuEngine3D }) => {
        engine3d = new KuroFufuEngine3D(canvas3d, { embedded: false });
        window.addEventListener('resize', () => engine3d?.resize());
        applyState();
      })
      .catch(() => {
        webglBlocked = true;
      })
      .finally(() => {
        loading3d = null;
      });
  }
}

function applyState(): void {
  setActiveLocale(currentSettings.language);
  companion.configure(Boolean(currentSettings.companionEnabled));
  const activeFufu = FUFU_SKIN;
  const layout: KeyboardLayoutId =
    overrideLayout || (currentSettings.keyboardLayout === '108' ? '108' : '65');
  const orient: KeyboardOrientation =
    overrideOrient || (currentSettings.keyboardOrientation === 'viewer' ? 'viewer' : 'fufu');
  const twinTailMode: TwinTailKeyMode =
    currentSettings.twinTailKeyMode === 'custom' ||
    currentSettings.twinTailKeyMode === 'edge' ||
    currentSettings.twinTailKeyMode === 'off'
      ? currentSettings.twinTailKeyMode
      : 'smart';
  const twinTailIds = Array.isArray(currentSettings.twinTailKeyIds)
    ? currentSettings.twinTailKeyIds
    : [...DEFAULT_TWIN_TAIL_KEY_IDS];
  const showBubbles =
    overrideBubbles !== null ? overrideBubbles : currentSettings.showKeyBubbles !== false;
  const mode: ObsRenderMode = currentSettings.renderMode === '3d' ? '3d' : '2d';
  const collar: CollarColorId =
    overrideCollar ||
    (currentSettings.collarColor === 'red' ||
    currentSettings.collarColor === 'blue' ||
    currentSettings.collarColor === 'pink' ||
    currentSettings.collarColor === 'green'
      ? currentSettings.collarColor
      : 'none');

  engine.showKeyBubbles = showBubbles;
  engine.setFufuAppearance(activeFufu.id, activeFufu);
  engine.setHeadphones(computeObsHeadphonesOn(activeFufu));
  engine.setKeyboardConfig(layout, orient);
  engine.setTwinTailKeyConfig(twinTailMode, twinTailIds);
  engine.setRenderScale(overrideScale ?? 1.0);
  syncObs3D(activeFufu, mode, collar, layout, orient, twinTailMode, twinTailIds, showBubbles);
}

function handleInput(p: InputEvent): void {
  if (p.kind !== 'privacyTyping' && companion.isResultInputProtected()) return;
  if (p.kind === 'keyDown' || p.kind === 'mouseDown' || p.kind === 'mouseWheel') companion.interrupt();
  switch (p.kind) {
    case 'keyDown':
      if (active3d && engine3d) engine3d.onKeyDown(p.vk, p.repeat);
      else engine.onKeyDown(p.vk, p.repeat);
      break;
    case 'keyUp':
      if (active3d && engine3d) engine3d.onKeyUp(p.vk);
      else engine.onKeyUp(p.vk);
      break;
    case 'mouseMove':
      if (active3d && engine3d) {
        engine3d.onGlobalMouseMove(p.nx, p.ny);
        engine3d.onWindowCursor(p.nx, p.ny, false);
      } else {
        engine.onGlobalMouseMove(p.nx, p.ny);
        engine.onWindowCursor(p.nx, p.ny, false);
      }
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
}

function connectStream(): void {
  const es = new EventSource('/obs/events');

  es.addEventListener('state', (ev) => {
    try {
      const snap = JSON.parse((ev as MessageEvent).data) as ObsStateSnapshot;
      if (snap.settings) {
        currentSettings = { ...currentSettings, ...snap.settings };
      }
      if (typeof snap.privacy === 'boolean') {
        privacyActive = snap.privacy;
        engine.setPrivacyMode(privacyActive);
        companion.setPrivacy(privacyActive);
        engine3d?.setPrivacyMode(privacyActive);
      }
      if (typeof snap.gameActive === 'boolean') {
        gameActive = snap.gameActive;
      }
      applyState();
      companion.receive(snap.companion ?? [], true);
    } catch {}
  });

  es.addEventListener('settings', (ev) => {
    try {
      const next = JSON.parse((ev as MessageEvent).data) as ObsAppSettings;
      currentSettings = { ...currentSettings, ...next };
      applyState();
    } catch {}
  });

  es.addEventListener('privacy', (ev) => {
    try {
      const active = JSON.parse((ev as MessageEvent).data) === true;
      privacyActive = active;
      engine.setPrivacyMode(active);
      companion.setPrivacy(active);
      engine3d?.setPrivacyMode(active);
    } catch {}
  });

  es.addEventListener('gameActive', (ev) => {
    try {
      const parsed = JSON.parse((ev as MessageEvent).data) as boolean | { active?: boolean };
      gameActive = typeof parsed === 'boolean' ? parsed : Boolean(parsed?.active);
      applyState();
    } catch {}
  });

  es.addEventListener('companion', (ev) => {
    try {
      companion.receive(JSON.parse((ev as MessageEvent).data) as CompanionStatus[]);
    } catch {}
  });

  es.addEventListener('input', (ev) => {
    try {
      const payload = JSON.parse((ev as MessageEvent).data) as InputEvent;
      handleInput(payload);
    } catch {}
  });
}

applyState();
engine.start();
connectStream();
