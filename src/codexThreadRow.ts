import { invoke } from '@tauri-apps/api/core';
import appIconUrl from './assets/agents/codex-app.png';
import { t } from './i18n';

export interface CodexThread {
  id: string;
  title: string;
  status: 'running' | 'error' | 'failed' | 'completed' | 'unread';
}

export interface CodexPopupContent {
  threads: CodexThread[];
  language: string;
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
  iconWrap.append(icon, badge);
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
  row.append(iconWrap, title);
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
  const label = row.querySelector('.codex-stack-title')!;
  if (label.textContent !== thread.title) {
    label.textContent = thread.title;
    row.querySelector<HTMLElement>('.codex-title-highlight')!.dataset.title = thread.title;
  }
  const badge = row.querySelector<HTMLElement>('.codex-thread-badge')!;
  const failed = status === 'error';
  badge.hidden = status === 'running';
  if (!badge.hidden) {
    badge.textContent = failed ? '!' : '✓';
    badge.setAttribute('aria-label', t(failed ? 'companion.error' : 'companion.threads_completed'));
  }
}
