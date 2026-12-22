import { ease, type QuotaPose } from './quotaMotion';
import type { AvatarPoint } from './desktopAvatar';
import partsUrl from './assets/fufu/parts.webp';

const eyes = [
  { x: 780, y: 698, width: 180, height: 144, center: 880 },
  { x: 1041, y: 698, width: 181, height: 144, center: 1119 },
] as const;
const sx = 0.0079;
const sy = 0.0075;
const centerY = 778;
const socket = new Path2D('M-.61,-.32 Q0,-.43 .61,-.32 C.63,.06 .55,.35 .33,.45 Q0,.58 -.33,.45 C-.55,.35 -.63,.06 -.61,-.32 Z');
const irisShape = new Path2D('M0,-.49 C.27,-.49 .46,-.39 .47,-.23 C.47,.17 .40,.32 .24,.41 C.10,.49 -.11,.49 -.25,.41 C-.43,.31 -.48,.16 -.47,-.23 C-.46,-.39 -.27,-.49 0,-.49 Z');
const starPupil = new Path2D('M-.018,-.298 Q0,-.340 .018,-.298'
  + ' C.064,-.123 .123,-.058 .286,-.019 Q.328,0 .286,.019'
  + ' C.123,.058 .064,.123 .018,.298 Q0,.340 -.018,.298'
  + ' C-.064,.123 -.123,.058 -.286,.019 Q-.328,0 -.286,-.019'
  + ' C-.123,-.058 -.064,-.123 -.018,-.298 Z');
const eyelash = [
  new Path2D('M-.81,-.66 H.66 V-.37 Q.32,-.37 .04,-.337 Q-.40,-.306 -.78,-.22 Z'),
  new Path2D('M-.64,-.66 H.81 L.78,-.22 Q.40,-.31 -.04,-.337 Q-.33,-.37 -.64,-.37 Z'),
];
const STITCH = '#423039';

let atlas: HTMLImageElement | null = null;
const irisTextures: Array<HTMLCanvasElement | undefined> = [];
export function getFufuAtlas(): HTMLImageElement {
  if (!atlas) {
    atlas = new Image();
    atlas.decoding = 'async';
    atlas.src = partsUrl;
  }
  return atlas;
}

function irisTexture(art: HTMLImageElement, index: number): HTMLCanvasElement {
  const cached = irisTextures[index];
  if (cached) return cached;
  const eye = eyes[index];
  const texture = document.createElement('canvas');
  texture.width = eye.width;
  texture.height = eye.y + eye.height - 760;
  const ctx = texture.getContext('2d')!;
  ctx.drawImage(art, eye.x, 760, texture.width, texture.height, 0, 0, texture.width, texture.height);
  // Feather the fabric into the rebuilt upper iris where the atlas has a painted eyelid.
  const fade = ctx.createLinearGradient(0, 0, 0, 24);
  fade.addColorStop(0, '#fff0');
  fade.addColorStop(1, '#fff');
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, texture.width, texture.height);
  irisTextures[index] = texture;
  return texture;
}

/** Paint Fufu's original eyelash and iris artwork with independently tracked gaze. */
export function drawFufuEye(
  ctx: CanvasRenderingContext2D, art: HTMLImageElement, side: -1 | 1, gaze: AvatarPoint, close: number, eyeSmile: number,
  starEyes = 0, q?: QuotaPose,
): void {
  if (q && (q.petLid || q.mashLid)) {
    // Reveal the iris through one moving lid instead of dissolving the smile
    // into a vertically squashed open eye.
    ctx.save();
    drawOpenEye(ctx, art, side, gaze, 0, q);
    ctx.restore();
    return;
  }
  const stitched = Math.min(1, Math.max(0, (close - 0.64) / 0.26));
  if (stitched < 1) {
    ctx.save();
    ctx.globalAlpha *= 1 - stitched;
    ctx.scale(1, 1 - close * 0.84);
    const gazeTravel = 1 - starEyes * 0.62;
    drawOpenEye(ctx, art, side, { x: gaze.x * gazeTravel, y: gaze.y * gazeTravel }, starEyes, q);
    ctx.restore();
  }
  if (stitched === 0) return;
  ctx.save();
  ctx.globalAlpha *= stitched;
  ctx.lineCap = 'round';
  ctx.strokeStyle = STITCH;
  ctx.lineWidth = 0.069 + eyeSmile * 0.023;
  const arch = 0.15 - eyeSmile * 0.42;
  ctx.beginPath();
  ctx.moveTo(-0.51, -0.02 - side * 0.022);
  ctx.bezierCurveTo(-0.23, arch, 0.23, arch, 0.51, -0.02 + side * 0.022);
  ctx.stroke();
  ctx.restore();
}

function drawOpenEye(ctx: CanvasRenderingContext2D, art: HTMLImageElement, side: -1 | 1, gaze: AvatarPoint, starEyes: number, q?: QuotaPose): void {
  const index = side < 0 ? 0 : 1;
  const eye = eyes[index];
  const x = (eye.x - eye.center) * sx;
  const y = (eye.y - centerY) * sy;
  ctx.save();
  const angry = !!q?.mashLid;
  const opening = q ? 1 - (q.petLid || q.mashLid) : 1;
  const low = opening < 1 ? 1 : q?.fatigue ?? 0;
  const tired = q ? low * (1 - (q.task ? .21 : 0) - .23 * q.rally) : 0;
  const h = tired * (.43 + .11 * (q?.nod ?? 0) + (q?.breath ?? 0) + side * .026);
  const lidY = h - .34;
  const edge = (v: number) => lidY + v * .099 * tired;
  // Keep one lash over a full-size iris, arched after a smile or slanted after mashing.
  const arc = opening === 1 ? 0 : 1 - ease(opening, 0, angry ? 1 : .68);
  const aperture = opening === 1 ? 1 : ease(opening, angry ? 0 : .20, 1);
  const lid = (open: number, closed: number) => open + (closed - open) * arc;
  const inner = lid(edge(-1) + .02, angry ? .136 : .004);
  const center = lid(lidY + .091, angry ? .045 : -.303);
  const outer = lid(edge(.9) + .004, angry ? -.045 : .048);
  if (opening < 1) {
    ctx.scale(side, 1);
    ctx.beginPath();
    ctx.moveTo(lid(-.615, -.51), inner);
    ctx.quadraticCurveTo(lid(-.1, 0), center, lid(.69, .51), outer);
    ctx.quadraticCurveTo(lid(-.1, 0), center + aperture * 1.03, lid(-.615, -.51), inner);
    ctx.clip();
    ctx.scale(side, 1);
  } else if (low > 0) {
    ctx.beginPath();
    ctx.moveTo(-side * .7, edge(-1));
    ctx.quadraticCurveTo(0, lidY + .115 * tired - .034, side * .7, edge(.83));
    ctx.lineTo(.8 * side, 1);
    ctx.lineTo(-.8 * side, 1);
    ctx.closePath();
    ctx.clip();
  }
  ctx.clip(socket);
  const sclera = ctx.createLinearGradient(0, -0.37, 0, 0.40);
  sclera.addColorStop(0, '#e9dfdf');
  sclera.addColorStop(0.36, '#fbf4ee');
  sclera.addColorStop(1, '#fff9f2');
  ctx.fillStyle = sclera;
  ctx.fillRect(-0.65, -0.44, 1.30, 0.98);

  // Shift the entire iris inside the fixed eye opening.
  ctx.translate(gaze.x * 0.93, 0.035 + gaze.y);
  const irisShade = ctx.createLinearGradient(0, -0.49, 0, 0.44);
  irisShade.addColorStop(0, '#244e58');
  irisShade.addColorStop(0.45, '#327579');
  irisShade.addColorStop(1, '#559ea1');
  ctx.fillStyle = irisShade;
  ctx.fill(irisShape);
  ctx.clip(irisShape);
  const texture = irisTexture(art, index);
  ctx.drawImage(texture, x, (760 - centerY) * sy, texture.width * sx, texture.height * sy);
  const pupilX = gaze.x * 0.20;
  const pupilY = -0.025 + gaze.y * 0.20;
  const pupil = ctx.createRadialGradient(pupilX, pupilY, 0.055, pupilX, pupilY, 0.25);
  pupil.addColorStop(0, `rgba(19, 56, 65, ${0.60 * (1 - starEyes)})`);
  pupil.addColorStop(1, 'rgba(19, 64, 71, 0)');
  ctx.fillStyle = pupil;
  ctx.fillRect(pupilX - 0.25, pupilY - 0.25, 0.50, 0.50);
  if (starEyes > 0.01) {
    ctx.save();
    ctx.globalAlpha *= starEyes;
    ctx.translate(0, 0.025);
    const gold = ctx.createLinearGradient(0, -0.31, 0, 0.29);
    gold.addColorStop(0, '#fff5cf');
    gold.addColorStop(0.5, '#ffe4a8');
    gold.addColorStop(1, '#ffc76f');
    ctx.fillStyle = gold;
    ctx.strokeStyle = '#dd943f';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 0.028;
    ctx.fill(starPupil);
    ctx.stroke(starPupil);
    ctx.restore();
  }
  // Keep the reflection on the moving iris, with less travel near the lid and corners.
  const highlightX = -side * 0.27 - gaze.x * 0.38;
  const highlightY = h * .86 - 0.235 - gaze.y * 0.15 + Math.max(0, -gaze.y) * 0.60;
  ctx.fillStyle = tired ? `rgba(225,237,240,${1 - tired * .54})` : '#e1edf0';
  ctx.beginPath();
  ctx.ellipse(highlightX, highlightY, .129 - h * .083, .086 - h * .048, -side * 0.12, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 0.025;
  ctx.strokeStyle = 'rgba(27, 63, 71, 0.63)';
  ctx.stroke(irisShape);
  ctx.restore();

  // Redraw the fixed lash over the moving iris and its catchlight.
  if (low > 0) {
    ctx.save();
    ctx.globalAlpha *= low;
    ctx.scale(side, 1);
    ctx.fillStyle = '#3b2d34';
    ctx.beginPath();
    ctx.moveTo(lid(-.615, -.51), inner);
    ctx.quadraticCurveTo(lid(-.1, 0), center, lid(.69, .51), outer);
    const thickness = angry ? .135 : .092;
    ctx.quadraticCurveTo(lid(.73, .60), outer - lid(.074, thickness / 2),
      lid(.59, .51), lid(edge(.84) - .118, outer - thickness));
    ctx.quadraticCurveTo(lid(.03, 0), center - lid(.18, thickness), lid(-.53, -.51), inner - lid(.095, thickness));
    ctx.quadraticCurveTo(lid(-.65, -.60), inner - lid(.093, thickness / 2), lid(-.615, -.51), inner);
    ctx.fill();
    ctx.globalAlpha *= aperture;
    ctx.beginPath();
    ctx.moveTo(.32, edge(.35) - .086);
    ctx.lineTo(.45, edge(.35) - .192);
    ctx.lineTo(.397, edge(.35) - .08);
    ctx.fill();
    ctx.globalAlpha *= .33;
    ctx.strokeStyle = '#ad646c';
    ctx.lineWidth = .028;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(.20, .55);
    ctx.quadraticCurveTo(.38, .52, .48, .419);
    ctx.stroke();
    ctx.restore();
    ctx.globalAlpha *= 1 - low;
    ctx.translate(0, h);
  }
  ctx.clip(eyelash[index]);
  ctx.drawImage(art, eye.x, eye.y, eye.width, eye.height, x, y, eye.width * sx, eye.height * sy);
}

export function drawFufuMouth(ctx: CanvasRenderingContext2D, smile: number, open: number): void {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = STITCH;
  ctx.lineWidth = 0.060;
  const width = 0.43 + 0.08 * open;
  const upper = -0.085 * open;

  ctx.beginPath();
  ctx.moveTo(-width, upper);
  if (open > 0.11) {
    ctx.quadraticCurveTo(0, upper + 0.025, width, upper);
    ctx.bezierCurveTo(width * 0.87, 0.14 + open * 0.26, -width * 0.87, 0.14 + open * 0.26, -width, upper);
    ctx.closePath();
    ctx.fillStyle = '#e99bb0';
    ctx.fill();
  } else {
    const notch = 0.044 + Math.min(1, smile * 2.4) * 0.095;
    ctx.quadraticCurveTo(-width * 0.59, 0.19, 0, notch);
    ctx.quadraticCurveTo(width * 0.59, 0.19, width, upper);
  }
  ctx.stroke();
  ctx.restore();
}

export function drawTiredMouth(ctx: CanvasRenderingContext2D, q: QuotaPose, smile: number, open: number): void {
  const pout = q.mashLid ? 1 : q.loss * (1 - q.cheer);
  ctx.strokeStyle = '#512e39';
  ctx.lineWidth = .065;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (q.transition === 'low' && q.elapsed < 1.72) {
    const h = q.fatigue;
    const w = .43 - .145 * pout - .08 * h;
    const edge = .088 * pout - .043 * h;
    const middle = .044 - .078 * pout - .009 * h;
    const corner = .19 * (1 - pout) + middle * pout;
    const lip = .097 + q.breath;
    ctx.beginPath();
    ctx.moveTo(-w, edge);
    ctx.bezierCurveTo(-w * .70, corner, -w * .39, corner, 0, middle);
    ctx.bezierCurveTo(w * .39, corner, w * .70, corner, w, edge);
    if (h > 0) {
      ctx.bezierCurveTo(w * (.70 + .21 * h), corner * (1 - h) + lip * 1.08 * h,
        -w * (.70 + .18 * h), corner * (1 - h) + lip * 1.15 * h, -w, edge);
      ctx.fillStyle = '#e59896';
      ctx.fill();
    }
    ctx.stroke();
    return;
  }
  // Keep a single lip contour as an open smile shrinks into the tired pout.
  const grin = !q.transition && open > .11 ? 1 - pout : 0;
  if (pout < 1 && !grin) {
    ctx.save();
    ctx.globalAlpha *= 1 - pout;
    drawFufuMouth(ctx, smile, open);
    ctx.restore();
    ctx.globalAlpha *= pout;
  }
  const y = .097 - (q.task ? .071 : 0) + q.breath + .184 * q.sigh;
  const w = (.205 + (q.task ? .03 : 0) + .07 * q.sigh) * (1 - grin) + (.43 + .08 * open) * grin;
  const edge = .045 * (1 - grin) - .085 * open * grin;
  const upper = (-.03 - .22 * y) * (1 - grin) + (.017 - .085 * open) * grin;
  const lower = (.14 + open * .26) * grin;
  ctx.beginPath();
  ctx.moveTo(-w, edge);
  ctx.bezierCurveTo(-w * .7, upper, w * .67, upper + .005, w, edge + .005);
  ctx.bezierCurveTo(w * .91, y * 1.08 * (1 - grin) + lower, -w * .88, y * 1.15 * (1 - grin) + lower, -w, edge);
  ctx.closePath();
  ctx.fillStyle = '#e59896';
  ctx.fill();
  ctx.stroke();
}
