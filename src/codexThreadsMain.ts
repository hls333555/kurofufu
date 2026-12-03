import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { createCodexThreadRow, updateCodexThreadRow, type CodexPopupContent } from './codexThreadRow';
import { setActiveLocale, t } from './i18n';
import './style.css';

const list = document.querySelector<HTMLElement>('.codex-popup-list')!;
const error = document.querySelector<HTMLElement>('.codex-popup-error')!;
const rows = new Map<string, HTMLButtonElement>();
let errorTimer: number | undefined;
let hoverPoint: [number, number] | null = null;
let hoveredRow: HTMLButtonElement | null = null;
let hoverFramePending = false;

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
}

function showLaunchError(): void {
  window.clearTimeout(errorTimer);
  error.textContent = t('companion.threads_open_error');
  error.hidden = false;
  errorTimer = window.setTimeout(() => { error.hidden = true; }, 2600);
}

function render(content: CodexPopupContent | null): void {
  const threads = content?.threads ?? [];
  if (content) setActiveLocale(content.language);
  else {
    error.hidden = true;
    hoverPoint = null;
  }
  const ids = new Set(threads.map(({ id }) => id));
  for (const [id, button] of rows) {
    if (!ids.has(id)) {
      button.remove();
      rows.delete(id);
    }
  }
  for (const [index, thread] of threads.entries()) {
    const button = rows.get(thread.id) ?? createCodexThreadRow(showLaunchError);
    rows.set(thread.id, button);
    updateCodexThreadRow(button, thread);
    button.title = thread.title;
    const position = list.children[index] ?? null;
    if (position !== button) list.insertBefore(button, position);
  }
  updateNativeHover();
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
list.addEventListener('scroll', scheduleNativeHover);
window.addEventListener('resize', scheduleNativeHover);
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') void invoke('close_codex_popup');
});
