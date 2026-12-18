import { beat, ease, type QuotaPose } from './quotaMotion';

type Context = CanvasRenderingContext2D;
type Point = { x: number; y: number };

const puff = new Path2D('M11 -4 Q6 -5 2 -8 C-1 -11 -6 -11 -7 -6 C-14 -6 -16 4 -9 6 C-8 13 2 12 4 7 C10 7 11 2 8 -1 Q9 -3 11 -4Z');
const star = new Path2D('M0 -1 Q.14 -.12 .85 0 Q.12 .14 0 1 Q-.12 .14 -.85 0 Q-.14 -.12 0 -1Z');
const sparkles = [[-29, -13, 0, 9], [25, -12, .13, 7], [27, 15, .24, 5], [-20, 19, .33, 5]];
const browMask = new Path2D('M156 341 Q175 325 196 330 M372 327 Q397 320 424 336');
const strips = [
  new Path2D('M61 180 Q54 160 60 149 C72 125 109 67 126 49 Q132 41 140 43'),
  new Path2D('M472 40 Q482 37 489 47 C500 63 537 129 545 150 Q551 162 538 187'),
];

function layer(w: number, h: number): Context {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas.getContext('2d')!;
}

// Paint the two glow levels once, then crossfade in head space, outside the face cache.
function clipLayer(x: number, strip: Path2D, bright: boolean): HTMLCanvasElement {
  const ctx = layer(176, 230);
  ctx.translate(-x, 0);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#a81b31';
  ctx.lineWidth = 12;
  ctx.stroke(strip);
  ctx.globalAlpha = bright ? 1 : .32;
  ctx.shadowBlur = bright ? 35 : 18;
  ctx.shadowColor = '#ff1229';
  ctx.lineWidth = 13;
  ctx.strokeStyle = '#ff1935';
  ctx.stroke(strip);
  ctx.stroke(strip);
  ctx.shadowBlur = 9;
  ctx.shadowColor = '#ff4027';
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#ffb096';
  ctx.globalAlpha = bright ? 1 : .2;
  ctx.stroke(strip);
  return ctx.canvas;
}

function makeClips() {
  return strips.map((strip, i) => {
    const x = i ? 420 : 10;
    return { x, dim: clipLayer(x, strip, false), lit: clipLayer(x, strip, true) };
  });
}

let clips: ReturnType<typeof makeClips> | undefined;

export function drawWarningClips(ctx: Context, q: QuotaPose): void {
  clips ??= makeClips();
  for (const { x, dim, lit } of clips) {
    ctx.globalAlpha = q.alarm;
    ctx.drawImage(dim, x, 0);
    ctx.globalAlpha = q.alarm * q.pulse;
    ctx.drawImage(lit, x, 0);
  }
}

// Sample a narrow strip of unpainted skin immediately below the original brows.
let browSkin: HTMLCanvasElement | undefined;
export function drawTiredBrows(ctx: Context, q: QuotaPose): void {
  const v = q.fatigue * (q.task ? .72 : 1) + q.worry * .63;
  if (v <= 0) return;
  if (!browSkin) {
    const patch = layer(300, 56);
    const m = ctx.getTransform();
    patch.drawImage(ctx.canvas, 140 * m.a + m.e, 312 * m.d + m.f, 300 * m.a, 56 * m.d, 0, 0, 300, 56);
    patch.translate(-140, -302);
    patch.globalCompositeOperation = 'destination-in';
    patch.lineCap = 'round';
    patch.lineWidth = 8;
    patch.shadowBlur = 2;
    patch.shadowColor = '#fff';
    patch.stroke(browMask);
    browSkin = patch.canvas;
  }
  ctx.drawImage(browSkin, 140, 302);
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#50a3a4';
  ctx.lineWidth = 4.4;
  const lift = 11 * q.worry;
  ctx.beginPath();
  ctx.moveTo(156, 341 + 12 * v - lift);
  ctx.quadraticCurveTo(176, 325 + 23 * v - lift - 3 * q.worry, 197, 330 + 4 * v - lift);
  ctx.moveTo(372, 327 + 3 * v - lift * .68);
  ctx.quadraticCurveTo(396, 320 + 25 * v - lift * .68 - 3 * q.worry, 424, 336 + 14 * v - lift * .68);
  ctx.stroke();
}

export function drawSigh(ctx: Context, anchor: Point, elapsed: number): void {
  const a = ease(elapsed, 2.23, 3.08);
  if (a === 0 || a === 1) return;
  const size = .2 + 1.06 * a;
  ctx.save();
  ctx.translate(anchor.x - 10 - 37 * a, anchor.y + 4 + 29 * a - 16 * a * a);
  ctx.scale(size, size);
  ctx.rotate(-.16 + a * .8);
  ctx.globalAlpha = .87 * beat(elapsed, 2.23, 2.5, 2.6, 3.08);
  ctx.fillStyle = '#f7ffff';
  ctx.strokeStyle = '#94bfc7';
  ctx.lineWidth = 1.4;
  ctx.lineJoin = 'round';
  ctx.stroke(puff);
  ctx.fill(puff);
  ctx.restore();
}

export function drawBattery(ctx: Context, q: QuotaPose, x: number, y: number): void {
  const entry = q.transition === 'low';
  const t = q.elapsed;
  const opacity = q.battery;
  const charged = entry ? 0 : ease(t, .24, 1.22);
  const color = charged > .11 ? '#50e4ba' : '#ff5869';
  const age = t - (entry ? .2 : .21);
  const s = .67 + .33 * opacity + .12 * beat(age, -.11, 0, .01, .23);
  const pill = (x: number, y: number, w: number, h: number, r: number, fill: string) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  };
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.translate(x, y + (1 - opacity) * 6 - 2 * Math.cos(age * 3));
  ctx.rotate(-.16 + .04 * Math.sin(age * 4));
  ctx.scale(s, s);
  ctx.shadowBlur = 8;
  ctx.shadowColor = '#0d172d99';
  pill(-23, -13, 43, 26, 6, '#152633');
  ctx.shadowBlur = 0;
  pill(18, -5, 6, 10, 2, '#e1f0ef');
  pill(-22, -12, 42, 24, 5, '#ecf1f5');
  pill(-19, -9, 36, 18, 3, '#172632');
  for (let j = 0; j < 4; j++) pill(-17 + j * 8.36, -7, 6.8, 14, 1.6, '#344957');
  ctx.save();
  ctx.beginPath();
  ctx.rect(-17, -9, 33.4 * (.2 + .76 * charged), 18);
  ctx.clip();
  ctx.globalAlpha = opacity * (entry ? 1 - .86 * Math.pow(Math.sin(age * Math.PI * 2 / .94), 6) : 1);
  for (let j = 0; j < 4; j++) pill(-17 + j * 8.36, -7, 6.8, 14, 1.6, color);
  ctx.restore();
  if (entry) {
    const kick = 1 + .17 * Math.sin(age * 12);
    ctx.strokeStyle = '#ff6770';
    ctx.lineCap = 'round';
    ctx.lineWidth = 3.3;
    for (let i = -1; i < 2; i++) {
      const dx = -.71 + i * .48;
      const dy = -.92 - i * .46;
      ctx.beginPath();
      ctx.moveTo(-21 + dx * 5, -11 + dy * 5);
      ctx.lineTo(-21 + dx * 11 * kick, -11 + dy * 11 * kick);
      ctx.stroke();
    }
  } else {
    for (const [x, y, delay, size] of sparkles) {
      const a = beat(t - delay, .74, 1, 1.06, 1.39);
      if (!a) continue;
      ctx.save();
      ctx.translate(x, y - 6 * a);
      ctx.scale(size * a, size * a);
      ctx.fillStyle = '#fff3ac';
      ctx.fill(star);
      ctx.restore();
    }
  }
  ctx.restore();
}
