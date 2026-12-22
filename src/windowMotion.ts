import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { fadeOpacity } from './panelFade';

// A webview may load before the native window is shown, and survive many
// show/hide cycles. Animate only once both the window and its content are ready.
const body = document.body;
type WindowMotion = { delay?: number; collapsedScale?: number; onEnter?: () => void };
let timing: WindowMotion = {};
let ready = false;
// At startup there may be no native event yet. Once received, the native
// request takes precedence over WebKit's delayed visibility notification.
let visible: boolean | undefined;
let shown = false;
let motion: Animation | undefined;
body.style.opacity = '0';

function transition(enter: boolean, ticket = 0): void {
  // On a reversal the two properties are at different points in their curves.
  const style = getComputedStyle(body);
  const from = style.opacity;
  const collapsed = `scale(${timing.collapsedScale ?? 1})`;
  const zoom = timing.collapsedScale === undefined ? undefined : {
    from: motion ? style.transform : enter ? collapsed : 'scale(1)',
    to: enter ? 'scale(1)' : collapsed,
  };
  motion?.cancel();
  motion = undefined;
  shown = enter;
  body.inert = !enter;
  body.style.opacity = enter ? '' : '0';
  const finish = () => {
    motion = undefined;
    if (!enter) void invoke('finish_window_hide', { ticket }).catch(() => {});
  };
  const animation = ready ? fadeOpacity(body, enter, from, from === '0' ? timing.delay : 0, zoom) : undefined;
  if (!animation) return finish();
  motion = animation;
  animation.onfinish = () => {
    if (motion !== animation) return;
    animation.cancel();
    finish();
  };
}

function reveal(): void {
  if (!ready || shown || !(visible ?? !document.hidden)) return;
  timing.onEnter?.();
  transition(true);
}

export function windowContentReady(hasContent = true, options: WindowMotion = {}): void {
  timing = options;
  ready = hasContent;
  if (!ready) {
    motion?.cancel();
    motion = undefined;
    shown = false;
    body.style.opacity = '0';
  } else {
    reveal();
  }
}

document.addEventListener('visibilitychange', reveal);
// Global listeners also receive emit_to events for other windows. Only this
// window may fade its body and acknowledge its own native hide request.
if ('__TAURI_INTERNALS__' in window) {
  void getCurrentWindow().listen<number>('kuro-window-motion', ({ payload }) => {
    visible = payload === 0;
    if (visible) reveal();
    else transition(false, payload);
  });
}
