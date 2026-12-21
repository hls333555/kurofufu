import type { KeySpec } from './keyboardLayout';

// Mint porcelain is the 2D Fufu desk. 'orange' is the shared layout's
// emphasis role (Esc, Enter and numpad Enter), also used by older skins.
const porcelain = { top: '#f7fbf9', bottom: '#f1f5f3', side: '#c8cece', ink: '#233e46' };
const mint = { top: '#bce7df', bottom: '#b5e1d9', side: '#97bdb8', ink: '#245458' };
const teal = { top: '#4fbfb6', bottom: '#46b8af', side: '#3d9c96', ink: '#103c3c' };
const pressedCap = { top: '#1d686e', bottom: '#155c64', side: '#10454d', ink: '#f5fffe' };

export function fufuKeycap(key: KeySpec, pressed: boolean) {
  if (pressed) return pressedCap;
  if (key.accent === 'orange') return teal;
  return key.accent === 'mod' ? mint : porcelain;
}

// Match the midpoint of the pressed key gradient. Keep right clicks distinct.
const deepTeal = '#196269';
export const FUFU_MOUSE_PRESSED = { left: deepTeal, right: '#18547a', middle: deepTeal };

export const FUFU_MOUSE = {
  base: '#9bcfc9', palmTop: '#d2efe9', palmBottom: '#f1fbf7', edge: '#2f5254',
  seam: '#86aaa9', split: '#86aaa9', wheel: '#51cdc3', legend: '#45958d',
};

export const CLASSIC_MOUSE = {
  base: '#c8cac4', palmTop: '#ecece7', palmBottom: '#f4f4f0', edge: '#2b2d34',
  seam: 'rgba(42, 45, 52, 0.56)', split: 'rgba(42, 45, 52, 0.66)',
  wheel: '#6b6f78', legend: 'rgba(72, 76, 86, 0.56)',
};

export function deskGradient(
  ctx: CanvasRenderingContext2D, y: number, height: number, top: string, bottom: string,
): CanvasGradient {
  const gradient = ctx.createLinearGradient(0, y, 0, y + height);
  gradient.addColorStop(0, top);
  gradient.addColorStop(1, bottom);
  return gradient;
}

const tie = new Path2D('M-3,-6.5 H3 L1.55,-4.1 H-1.55 Z M-1.45,-3.45 H1.45 L3.35,4.55 L0,7.25 L-3.35,4.55 Z');

export function drawMouseTie(ctx: CanvasRenderingContext2D, fufuFacing: boolean): void {
  // The palm swaps ends with the buttons, but the tie stays upright like L/R.
  ctx.save();
  ctx.translate(0, fufuFacing ? -10.8 : 10.8);
  ctx.fillStyle = '#359e98';
  ctx.fill(tie);
  ctx.fillStyle = '#2e5b62';
  ctx.fillRect(-3.03, 1.25, 3.1, 0.9);
  ctx.fillRect(-3.23, 2.98, 3.3, 0.9);
  ctx.restore();
}
