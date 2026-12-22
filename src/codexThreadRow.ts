import { invoke } from '@tauri-apps/api/core';
import './codexModes.css';
import { prepareInfinity } from './codexInfinity';
import appIconUrl from './assets/agents/codex-app.png';
import { t } from './i18n';

export interface CodexThread {
  id: string;
  title: string;
  status: 'running' | 'error' | 'failed' | 'completed' | 'unread';
  compactionCount?: number;
  effort?: 'ultra' | 'persistent';
  fast?: boolean;
}

export interface CodexPopupContent {
  threads: CodexThread[];
  language: string;
  petWidth: number;
}

export const CODEX_TITLE_HOVER_MS = 380;
export const CODEX_POPUP_TITLE_EVENT = 'kuro-codex-popup-title';

export function truncatedCodexTitle(row: HTMLButtonElement): string | null {
  const title = row.querySelector<HTMLElement>('.codex-stack-title')!;
  return title.scrollWidth > title.clientWidth ? title.textContent : null;
}

export function createCodexThreadRow(onLaunchError: () => void): HTMLButtonElement {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'codex-stack-thread';
  const iconWrap = document.createElement('span');
  iconWrap.className = 'codex-thread-icon';
  const icon = document.createElement('img');
  icon.src = appIconUrl;
  icon.alt = '';
  const badge = document.createElement('span');
  badge.className = 'codex-thread-badge';
  badge.hidden = true;
  badge.setAttribute('role', 'img');
  const compactions = document.createElement('span');
  compactions.className = 'codex-compaction-count';
  compactions.hidden = true;
  compactions.setAttribute('role', 'img');
  iconWrap.append(icon, badge, compactions);
  const title = document.createElement('span');
  title.className = 'codex-title-wrap';
  const label = document.createElement('span');
  label.className = 'codex-stack-title codex-title-text';
  const sweep = document.createElement('span');
  sweep.className = 'codex-title-sweep';
  sweep.setAttribute('aria-hidden', 'true');
  const band = document.createElement('span');
  band.className = 'codex-title-sweep-band';
  const highlight = document.createElement('span');
  highlight.className = 'codex-title-highlight codex-title-text';
  band.append(highlight);
  sweep.append(band);
  title.append(label, sweep);
  const background = document.createElement('span');
  background.className = 'codex-mode-bg';
  background.setAttribute('aria-hidden', 'true');
  const dust = document.createElement('span');
  dust.className = 'codex-ultra-dust';
  background.append(document.createElement('span'), dust);
  const mode = document.createElement('span');
  mode.className = 'codex-mode-icon';
  mode.setAttribute('role', 'img');
  const fast = document.createElement('span');
  fast.className = 'codex-fast';
  mode.append(fast);
  row.append(background, iconWrap, mode, title);
  let pressedId: string | undefined;
  row.addEventListener('pointerdown', (event) => {
    if (event.button === 0) pressedId = row.dataset.id;
  });
  row.addEventListener('pointerleave', () => { delete row.dataset.pointerActivated; });
  row.addEventListener('pointercancel', () => { pressedId = undefined; });
  row.addEventListener('click', (event) => {
    const id = event.detail > 0 ? pressedId ?? row.dataset.id : row.dataset.id;
    pressedId = undefined;
    if (event.detail > 0) {
      row.dataset.pointerActivated = '';
      row.blur();
    }
    void invoke('open_codex_thread', { id }).catch(onLaunchError);
  });
  return row;
}

export function updateCodexThreadRow(row: HTMLButtonElement, thread: CodexThread): void {
  const status = thread.status === 'unread' ? 'completed'
    : thread.status === 'failed' ? 'error' : thread.status;
  row.dataset.id = thread.id;
  row.dataset.status = status;
  const effort = status === 'running' ? thread.effort : undefined;
  if (effort === 'ultra' || effort === 'persistent') row.dataset.effort = effort;
  else delete row.dataset.effort;
  const fast = status === 'running' && thread.fast === true;
  row.toggleAttribute('data-fast', fast);
  const mode = row.querySelector<HTMLElement>('.codex-mode-icon')!;
  if (effort === 'persistent') prepareInfinity(mode, fast);
  const name = effort === 'persistent' ? (fast ? 'Persistent + Fast' : 'Persistent') : fast ? 'Fast' : null;
  if (mode.ariaLabel !== name) mode.ariaLabel = name;
  const label = row.querySelector('.codex-stack-title')!;
  if (label.textContent !== thread.title) {
    label.textContent = thread.title;
    row.querySelector<HTMLElement>('.codex-title-highlight')!.dataset.title = thread.title;
  }
  const compactions = row.querySelector<HTMLElement>('.codex-compaction-count')!;
  const count = thread.compactionCount ?? 0;
  compactions.hidden = count <= 0;
  if (count > 0) {
    const digits = String(count);
    const description = t('companion.threads_compactions', { count });
    if (compactions.textContent !== digits) compactions.textContent = digits;
    if (compactions.getAttribute('aria-label') !== description) {
      compactions.setAttribute('aria-label', description);
    }
  }
  const badge = row.querySelector<HTMLElement>('.codex-thread-badge')!;
  const failed = status === 'error';
  badge.hidden = status === 'running';
  if (!badge.hidden) {
    badge.textContent = failed ? '!' : '✓';
    badge.setAttribute('aria-label', t(failed ? 'companion.error' : 'companion.threads_completed'));
  }
}
