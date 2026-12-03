import { invoke } from '@tauri-apps/api/core';
import type { FufuHeadHitRegion } from './fufuHeadHit';

let selectedIcon: { path: string; ready: Promise<HTMLImageElement | null> } | null = null;
let floatingIcon: HTMLImageElement | null = null;

export function clearQuickLaunchFeedback(): void {
  floatingIcon?.remove();
  floatingIcon = null;
}

export function syncQuickLaunchIcon(path?: string): void {
  if (path === selectedIcon?.path) return;
  clearQuickLaunchFeedback();
  selectedIcon = path ? { path, ready: loadQuickLaunchIcon(path) } : null;
}

export function getQuickLaunchFeedback(): HTMLImageElement | null {
  return floatingIcon;
}

async function loadQuickLaunchIcon(path: string): Promise<HTMLImageElement | null> {
  const png = await invoke<string>('get_quick_launch_icon', { expectedApp: path }).catch(() => null);
  if (!png) return null;
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = `data:image/png;base64,${png}`;
  });
}

export async function showQuickLaunchFeedback(path: string, getHead: () => FufuHeadHitRegion | null,
  getSessionBounds: () => DOMRect | null,
): Promise<void> {
  const icon = selectedIcon;
  if (icon?.path !== path) return;

  const image = await icon.ready;
  const head = getHead();
  if (!image || !head || icon !== selectedIcon) return;

  const [a, b, , , e, f] = head.transform;
  const headWidth = Math.hypot(a * window.innerWidth, b * window.innerHeight);
  const size = Math.max(24, headWidth * 0.30); // About 64 logical px against a 24 px key cap.
  const x = (a * 0.5 + e) * window.innerWidth;
  const crownY = (b * 0.5 + f) * window.innerHeight;
  const sessions = getSessionBounds();
  const overlapsSessions = sessions && x + size / 2 > sessions.left && x - size / 2 < sessions.right;
  const stopY = overlapsSessions ? sessions.bottom + 14 : 2; // Stacked cards can extend 6 px below the panel.
  const top = Math.max(14, crownY - size * 0.57, overlapsSessions ? stopY + size * 0.25 : 0);
  const rise = Math.min(top - stopY, size * 0.55);

  clearQuickLaunchFeedback();
  const feedback = image.cloneNode() as HTMLImageElement;
  feedback.className = 'quick-launch-feedback';
  feedback.alt = '';
  feedback.draggable = false;
  feedback.style.left = `${x - size / 2}px`;
  feedback.style.top = `${top}px`;
  feedback.style.width = feedback.style.height = `${size}px`;
  feedback.style.setProperty('--quick-launch-rise', `${-rise}px`);
  feedback.addEventListener('animationend', () => {
    if (floatingIcon === feedback) clearQuickLaunchFeedback();
  }, { once: true });
  floatingIcon = feedback;
  document.body.append(feedback);
}
