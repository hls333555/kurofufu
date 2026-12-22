import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import {
  CODEX_POPUP_TITLE_EVENT, CODEX_TITLE_HOVER_MS, createCodexThreadRow, truncatedCodexTitle,
  updateCodexThreadRow, type CodexPopupContent,
} from './codexThreadRow';
import { setActiveLocale, t } from './i18n';
import './style.css';
import { windowContentReady } from './windowMotion';
import { setPanelVisible } from './panelFade';

const list = document.querySelector<HTMLElement>('.codex-popup-list')!;
const error = document.querySelector<HTMLElement>('.codex-popup-error')!;
const rows = new Map<string, HTMLButtonElement>();
document.body.style.transformOrigin = 'center bottom';
// The main window starts fading the rear cards only once this webview can paint.
const listMotion = {
  delay: 20,
  collapsedScale: 0.96,
  onEnter: () => { void emitTo('main', 'kuro-codex-popup-opening', null).catch(() => {}); },
};
let errorTimer: number | undefined;
let hoverPoint: [number, number] | null = null;
let hoveredRow: HTMLButtonElement | null = null;
let hoverFramePending = false;
let tooltipCandidate: string | null = null;
let shownTitleId: string | null = null;
let titleTimer: number | undefined;

// Edge contact has zero visible area. Keep partially visible rows moving,
// and resume at the same animation time when they scroll back into view.
const visibility = new IntersectionObserver(entries => {
  for (const entry of entries) {
    entry.target.toggleAttribute('data-offscreen', entry.intersectionRatio === 0);
  }
}, { root: list, threshold: 0.0001 });

function publishTitle(id: string | null): void {
  if (id === shownTitleId) return;
  shownTitleId = id;
  // The main webview has space below the pinned card even when the popup fits only one row.
  void emitTo('main', CODEX_POPUP_TITLE_EVENT, id).catch(() => {});
}

function updateHoveredTitle(): void {
  const row = hoveredRow;
  const id = row && !row.hasAttribute('data-pointer-activated') && truncatedCodexTitle(row)
    ? row.dataset.id ?? null : null;
  if (id === tooltipCandidate) return;
  tooltipCandidate = id;
  window.clearTimeout(titleTimer);
  publishTitle(null);
  if (id !== null) titleTimer = window.setTimeout(() => publishTitle(id), CODEX_TITLE_HOVER_MS);
}

function scheduleNativeHover(): void {
  if (hoverFramePending) return;
  hoverFramePending = true;
  requestAnimationFrame(() => {
    hoverFramePending = false;
    updateNativeHover();
  });
}

function updateNativeHover(): void {
  const next = hoverPoint ? document.elementFromPoint(
    hoverPoint[0] * window.innerWidth, hoverPoint[1] * window.innerHeight,
  )?.closest<HTMLButtonElement>('.codex-popup-list .codex-stack-thread') ?? null : null;
  if (next === hoveredRow) return;
  if (hoveredRow) {
    delete hoveredRow.dataset.popupHover;
    delete hoveredRow.dataset.pointerActivated;
  }
  hoveredRow = next;
  if (next) next.dataset.popupHover = '';
  updateHoveredTitle();
}

function showLaunchError(): void {
  window.clearTimeout(errorTimer);
  error.textContent = t('companion.threads_open_error');
  setPanelVisible(error, true);
  errorTimer = window.setTimeout(() => setPanelVisible(error, false), 2600);
}

function render(content: CodexPopupContent | null): void {
  const threads = content?.threads ?? [];
  if (content) {
    setActiveLocale(content.language);
    list.style.setProperty('--pet-width', content.petWidth ? content.petWidth + 'px' : null);
  } else {
    window.clearTimeout(errorTimer);
    setPanelVisible(error, false, { immediate: true });
    hoverPoint = null;
  }
  const ids = new Set(threads.map(({ id }) => id));
  for (const [id, button] of rows) {
    if (!ids.has(id)) {
      visibility.unobserve(button);
      button.remove();
      rows.delete(id);
    }
  }
  for (const [index, thread] of threads.entries()) {
    let button = rows.get(thread.id);
    if (!button) {
      button = createCodexThreadRow(showLaunchError);
      button.dataset.offscreen = '';
      rows.set(thread.id, button);
      visibility.observe(button);
    }
    updateCodexThreadRow(button, thread);
    const position = list.children[index] ?? null;
    if (position !== button) list.insertBefore(button, position);
  }
  windowContentReady(threads.length > 0, listMotion);
  updateNativeHover();
  updateHoveredTitle();
}

async function init(): Promise<void> {
  await listen<[number, number] | null>('kuro-codex-popup-hover', ({ payload }) => {
    if (list.dataset.nativeHover === undefined) list.dataset.nativeHover = '';
    hoverPoint = payload;
    scheduleNativeHover();
  });
  let received = false;
  await listen<CodexPopupContent | null>('kuro-codex-popup', ({ payload }) => {
    received = true;
    render(payload);
  });
  const current = await invoke<CodexPopupContent | null>('get_codex_popup');
  if (!received) render(current);
}

void init();
list.addEventListener('pointermove', (event) => {
  if (list.dataset.nativeHover !== undefined) return;
  hoverPoint = [event.clientX / window.innerWidth, event.clientY / window.innerHeight];
  scheduleNativeHover();
});
list.addEventListener('pointerleave', () => {
  if (list.dataset.nativeHover !== undefined) return;
  hoverPoint = null;
  scheduleNativeHover();
});
list.addEventListener('click', () => {
  tooltipCandidate = null;
  window.clearTimeout(titleTimer);
  publishTitle(null);
});
list.addEventListener('scroll', scheduleNativeHover);
window.addEventListener('resize', () => {
  scheduleNativeHover();
  updateHoveredTitle();
});
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') void invoke('close_codex_popup');
});
