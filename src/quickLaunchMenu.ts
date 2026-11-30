import { invoke } from '@tauri-apps/api/core';
import { isMacPlatform, t } from './i18n';

export function syncQuickLaunchMenu(path?: string | null): void {
  const row = document.getElementById('quick-launch-settings');
  if (!row || !isMacPlatform()) return;
  row.hidden = false;
  const name = document.getElementById('quick-launch-app-name');
  if (name) {
    const label = path?.split('/').at(-1)?.replace(/\.app$/i, '');
    name.textContent = label || t('menu.quick_launch_choose');
    name.title = label || '';
  }
  document.getElementById('quick-launch-clear')?.classList.toggle('hidden', !path);
}

export function bindQuickLaunchMenu(): void {
  if (!isMacPlatform()) return;
  const choose = document.querySelector<HTMLButtonElement>('#quick-launch-choose');
  const clear = document.querySelector<HTMLButtonElement>('#quick-launch-clear');
  if (!choose || !clear) return;
  const submit = async (selecting: boolean) => {
    choose.disabled = clear.disabled = true;
    try {
      if (selecting) await invoke('choose_app', { title: t('menu.quick_launch_choose') });
      else await invoke('clear_app');
    } catch {
      const name = document.getElementById('quick-launch-app-name');
      if (name) name.textContent = t('menu.quick_launch_settings_error');
    } finally {
      choose.disabled = clear.disabled = false;
    }
  };
  choose.addEventListener('click', () => void submit(true));
  clear.addEventListener('click', () => void submit(false));
}
