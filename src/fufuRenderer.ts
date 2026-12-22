import { illuminate, updatePose, wire } from './updateArt';
import { drawBattery, drawSigh, drawTiredBrows, drawWarningClips } from './quotaArt';
import {
  COMPANION_WRITING, TERMINAL_OUTPUT_DELAY, TERMINAL_OUTPUT_RATE, terminalOutputLength, type WritingVariant,
} from './companionWriting';
import antigravityIconUrl from './assets/agents/antigravity.svg';
import claudeIconUrl from './assets/agents/claude.png';
import codexIconUrl from './assets/agents/codex.png';
import cursorIconUrl from './assets/agents/cursor.png';
import deepSeekIconUrl from './assets/agents/deepseek.png';
import doubaoIconUrl from './assets/agents/doubao.png';
import qwenIconUrl from './assets/agents/qwen.png';
import workBuddyIconUrl from './assets/agents/workbuddy.svg';
import {
  AVATAR_PALM_X, AVATAR_PALM_Y, AVATAR_SLEEVE_BEND, avatarCoverOffset, avatarRestHand,
  avatarSleevePaths, keyboardDepthScale,
} from './desktopAvatar';
import { drawFufuEye, drawFufuMouth, drawTiredMouth, getFufuAtlas } from './fufuFace';
import facingUrl from './assets/fufu/facing.webp';
import torsoUrl from './assets/fufu/torso.webp';
import {
  FUFU_MOUSE_BUTTONS, FUFU_PALM_COLOR, FUFU_PALM_SCALE, FUFU_SLEEVE, FufuContactTrack, FufuEyeTracking,
  fufuReachOffset, fufuSleeveHalfWidth,
  type FufuButton, type FufuPose,
} from './fufuMotion';
import { fufuHairMorph } from './fufuPonytail';
import { readHeadAlpha, type FufuHeadHitRegion, type HeadAlphaMask } from './fufuHeadHit';

type Point = { x: number; y: number };
type EyeAnchor = Point & { width: number };
type Rect = { x: number; y: number; w: number; h: number };
type KeyboardPlane = { center: Point; width: number; height: number; angle: number };

type FufuDesk2D = {
  center: Point;
  scale: number;
  bodyClipY: number;
  keyboard: KeyboardPlane;
  keyboardBottomY: number;
  width: number;
  key: (id: string) => Point | null;
  height: number;
  mouseCenter: Point;
  mouse: (button: FufuButton | null) => Point;
  cardClearanceY?: number;
  cableOrigin?: Point;
};

const BODY = { x: 105, y: 16, w: 622, h: 847 };
const STRANDS = [
  { rect: { x: 828, y: 28, w: 289, h: 604 }, anchor: 1040 },
  { rect: { x: 1375, y: 28, w: 282, h: 604 }, anchor: 1438 },
] as const;
// Re-enable to restore the left ponytail's outside path around the mouse on return.
const FUFU_PONYTAIL_MOUSE_DETOUR = false;
const STRAND_WIDTH_SCALE = 0.0026;
const STRAND_ROOT_Y = 83;
const STRAND_LENGTH = 532;
const HEAD = { x: BODY.x, y: -47, w: BODY.w, h: 558 };
const ATLAS_TORSO = { x: 255, y: 496, w: 340, h: 368 };
const TORSO = { x: 239, y: 474, w: 358, h: 304 };
const ART_SCALE = 0.00266;
const EYE_Y = 352;
const EYE_X = [298, 540] as const;
const SHOULDERS = [{ x: 329, y: 532 }, { x: 496, y: 532 }] as const;
const MITTEN = new Path2D('M-.94,-.5 C-.86,-.84 -.51,-.96 -.08,-.99 C.47,-1 .84,-.85 .97,-.53'
  + ' C1.05,-.25 1.02,.21 .88,.48 C.74,.72 .57,.77 .41,.71 C.42,.90 .18,1.04 -.08,1.01'
  + ' C-.43,.98 -.58,.72 -.78,.63 C-1.04,.47 -1.05,-.16 -.94,-.5 Z');
const MITTEN_SEAM = new Path2D('M.42,.72 Q.45,.52 .28,.39 M.86,.34 Q.75,.29 .68,.18');
const HEART = new Path2D('M0,5 Q-11,-4 -5,-6 Q-2,-7 0,-3 Q2,-7 5,-6 Q11,-4 0,5 Z');
const DROPLET = new Path2D('M0,-6 C2,-2 3,0 3,2 C3,6 -3,6 -3,2 C-3,0 -2,-2 0,-6 Z');
const SWEAT_DROP = new Path2D('M0 0 C.10 .19 .28 .48 .28 .70 C.28 1.08 -.28 1.08 -.28 .70 C-.28 .48 -.10 .19 0 0 Z');
const SWEAT_DROPS = [[22, 3, 38, -2.62], [40, 19, 34, -1.94], [42, 47, 29, -1.47]] as const;
const SWEAT_TRAVEL = { x: 12, y: -15 };
// Bound the rotated drop path, including its outline, at the top of the flight.
const SWEAT_FLIGHT_TOP = Math.min(...SWEAT_DROPS.map(([, y, size, tilt]) => y + SWEAT_TRAVEL.y
  + size * (Math.min(-0.034 * Math.cos(tilt), 1.114 * Math.cos(tilt)) - 0.314 * Math.abs(Math.sin(tilt)))));
const SWEAT_FLIGHT_RIGHT = Math.max(...SWEAT_DROPS.map(([x, , size, tilt]) => {
  const sin = Math.sin(tilt);
  const cos = Math.cos(tilt);
  return x + SWEAT_TRAVEL.x + size * (Math.max(0.034 * sin, -1.114 * sin) + 0.314 * Math.abs(cos));
}));
const SWEAT_EYE = new Path2D('M-.52,-.29 Q-.10,-.21 .38,-.02 Q-.06,.065 -.52,.11');
const SWEAT_MOUTH = new Path2D('M-.23,.05 Q-.06,-.055 .13,.012 Q.19,.04 .23,.058');
const ERROR_EYE = new Path2D('M-.65,.05 C-.68,-.27 -.43,-.53 -.16,-.56 C.18,-.62 .52,-.43 .63,-.17'
  + ' C.77,.10 .57,.43 .32,.54 C.02,.68 -.31,.57 -.49,.41 Q-.67,.26 -.65,.05 Z');
const ERROR_EYE_INK = new Path2D('M-.60,.18 C-.74,-.18 -.42,-.57 -.12,-.59 C.22,-.64 .63,-.39 .67,-.08'
  + ' C.71,.21 .52,.46 .28,.55 C-.11,.74 -.52,.47 -.60,.22'
  + ' M-.61,.02 C-.59,-.31 -.35,-.58 .02,-.53 C.37,-.54 .60,-.28 .64,.02'
  + ' C.68,.35 .37,.60 -.04,.54 C-.33,.52 -.64,.31 -.61,.02');
const ERROR_EYELID = new Path2D('M-.59,-.65 Q-.08,-.77 .44,-.65 M-.56,-.69 Q-.06,-.80 .42,-.67');
const ERROR_MOUTH = new Path2D('M-.34,-.15 C-.32,-.36 -.16,-.44 -.02,-.43 C.16,-.42 .23,-.23 .24,-.08'
  + ' C.25,.12 .12,.24 -.05,.24 C-.26,.23 -.35,.05 -.34,-.15 Z');
const TROUBLE_MARK = new Path2D([
  'M-20,13 C-29,5 -25,-11 -12,-21 C2,-32 22,-21 21,-8',
  'M-23,2 C-28,-6 -17,-18 -9,-19 C-2,-20 4,-23 12,-20 C27,-16 29,-5 23,7',
  'C19,17 7,24 -4,22 C-13,22 -20,17 -21,12 C-22,7 -22,3 -23,2',
  'M22,2 C26,10 21,20 12,21 C3,22 0,19 -5,19',
  'M7,21 C11,24 5,28 8,31 C11,34 17,30 18,35 Q18,40 26,39',
].join(' '));
const TROUBLE_CROSSES = [
  'M-17,3 Q-5,-9 11,-13 C21,-11 -2,15 -11,10 Q-18,4 9,-1',
  'M-6,-16 C-15,-8 12,7 16,11 Q11,18 -4,9 C-12,4 3,-15 13,-7',
  'M-16,-7 C-6,3 12,-13 16,-3 Q12,4 -7,13 C-17,15 -12,2 3,-6',
  'M6,-17 Q-5,-13 -12,3 C-21,12 -3,10 12,7 Q22,4 9,-4 C3,-9 -3,2 1,7',
];
const TROUBLE_INK = [
  'M-18,9 C-23,-4 -9,-22 9,-16 C24,-11 14,10 -3,13 C-20,17 -19,-6 -7,-10'
    + ' C5,-17 22,-2 18,8 C14,23 -7,18 -8,6 C-10,-2 2,-13 10,-5 C18,3 4,15 -10,8 C-18,4 -7,-4 8,4',
  'M-20,4 C-17,-14 2,-20 16,-13 C26,-7 10,12 -2,15 C-16,17 -21,-2 -9,-9'
    + ' C1,-19 14,-8 20,3 C23,16 5,19 -5,11 C-16,3 -7,-11 5,-11 C17,-9 15,5 1,8 C-8,11 -10,1 4,-1',
  'M-19,-3 C-6,-17 9,-23 16,-12 C21,0 11,15 -2,15 C-16,16 -22,5 -13,-7'
    + ' C-1,-21 18,-10 19,2 C20,16 6,18 -6,12 C-16,7 -14,-8 0,-7 C12,-10 19,5 7,8 C-3,10 -5,1 4,0',
  'M-15,-12 C0,-21 18,-15 19,-3 C24,10 7,19 -7,15 C-20,14 -20,-7 -7,-12'
    + ' C8,-19 22,-1 15,9 C8,20 -13,11 -13,0 C-11,-13 2,-10 11,-3 C21,5 7,14 -5,7 C-11,4 -3,-3 7,3',
  'M-10,-17 C5,-22 21,-11 17,2 C13,14 -3,19 -15,10 C-23,1 -15,-13 -2,-12'
    + ' C13,-16 21,4 13,13 C3,21 -12,11 -11,-2 C-11,-14 9,-9 14,1 C16,10 -1,11 -8,4 C-10,-2 -1,-5 7,1',
  'M-2,-17 C15,-20 22,-4 12,8 C4,19 -15,19 -19,5 C-24,-9 -9,-16 4,-11'
    + ' C18,-7 20,11 7,15 C-9,21 -18,9 -10,-2 C-1,-15 16,-4 14,5 C12,15 -5,10 -6,3 C-7,-4 3,-4 6,2',
  'M9,-17 C23,-13 17,4 9,12 C-3,22 -21,13 -20,0 C-19,-14 1,-19 12,-10'
    + ' C24,0 15,14 3,15 C-9,17 -16,5 -11,-6 C-5,-19 13,-8 15,2 C17,12 2,12 -7,6 C-14,1 -5,-6 6,0',
  'M18,-12 C26,0 11,13 0,16 C-16,19 -24,7 -18,-7 C-12,-20 5,-20 16,-9'
    + ' C24,3 13,17 2,13 C-7,11 -18,3 -12,-7 C-6,-16 12,-11 14,0 C19,11 0,14 -8,5 C-11,-3 -2,-6 7,-2',
].map((drawing, index) => new Path2D(`${drawing} ${TROUBLE_CROSSES[index % TROUBLE_CROSSES.length]}`));
const DIZZY_EYE_SCALE = 1.24;
const DIZZY_SPIRAL = new Path2D();
DIZZY_SPIRAL.moveTo(0.022 * DIZZY_EYE_SCALE, 0);
for (let step = 1; step <= 80; step++) {
  const progress = step / 80;
  const angle = progress * Math.PI * 3.65;
  const radius = (0.022 + 0.38 * progress) * DIZZY_EYE_SCALE;
  DIZZY_SPIRAL.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
}
const DIZZY_MOUTH = new Path2D('M-.41,.04 C-.28,.06 -.24,-.16 -.10,-.12 C.015,-.08 .04,.11 .17,.10 C.29,.09 .32,-.065 .42,-.04');
const DIZZY_VIEW_ELEVATION = 0.68;
const DIZZY_MAX_LEAN = 0.12;

function projectDizzyBody(sway: number, nod: number) {
  const radius = Math.hypot(sway, nod);
  if (!radius) return null;
  const side = sway / radius;
  const forward = nod / radius;
  const angle = radius * DIZZY_MAX_LEAN;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const viewCos = Math.cos(DIZZY_VIEW_ELEVATION);
  const viewSin = Math.sin(DIZZY_VIEW_ELEVATION);
  // Project a rigid lean from an elevated view. Local (0, 0) stays at the base of the torso.
  return {
    a: cos + forward * forward * (1 - cos),
    b: side * (viewCos * sin - forward * viewSin * (1 - cos)),
    c: -side * sin / viewCos,
    d: cos - forward * sin * viewSin / viewCos,
  };
}

const ANGER_MARK = new Path2D([
  'M-48,-66 C-55,-81 -40,-85 -31,-76 C-17,-64 -19,-36 -30,-16 C-42,3 -63,15 -77,14',
  'C-90,14 -94,1 -86,-9 C-82,-14 -77,-16 -69,-16 C-53,-19 -43,-43 -48,-66 Z',
  'M-9,-66 C-14,-84 1,-95 12,-85 C20,-78 14,-67 22,-57 C31,-45 46,-41 59,-47',
  'C70,-52 79,-46 77,-35 C76,-23 64,-17 51,-18 C20,-17 -2,-37 -9,-66 Z',
  'M-71,30 C-61,20 -45,19 -34,22 C-8,27 13,45 18,72 C21,86 16,92 7,92',
  'C-2,93 -7,86 -10,77 C-14,65 -24,56 -38,52 C-48,49 -54,50 -62,53 C-74,57 -80,43 -71,30 Z',
  'M25,41 C27,18 46,1 66,-8 C77,-13 87,-9 88,0 C89,10 83,14 73,16',
  'C60,21 54,31 53,43 C51,50 54,57 55,63 C58,75 49,78 41,76 C29,73 23,57 25,41 Z',
].join(' '));

type Facing = {
  head: Rect;
  eyes: readonly [EyeAnchor, EyeAnchor];
  clips: readonly [Point, Point];
  mouth: Point;
};

const facing: Facing = {
  head: { x: 0, y: 0, w: 621, h: 552 },
  eyes: [{ x: 176, y: 404, width: 0.89 }, { x: 390, y: 400, width: 0.95 }],
  clips: [{ x: 96, y: 100 }, { x: 512, y: 104 }],
  mouth: { x: 278, y: 493 },
};
const facingLayerHeight = facing.head.h * HEAD.w / facing.head.w;
const facingEyes = facing.eyes.map((eye) => ({ ...registered(eye, facing.head, HEAD), width: eye.width }));
const facingClips = facing.clips.map((p) => registered(p, facing.head, HEAD));
const facingMouth = registered(facing.mouth, facing.head, HEAD);

function registered(p: Point, source: Rect, dest: Rect): Point {
  const scale = dest.w / source.w;
  return { x: dest.x + (p.x - source.x) * scale, y: dest.y + dest.h - (source.y + source.h - p.y) * scale };
}

function mix(from: Point, to: Point, phase: number, lift = 0): Point {
  return { x: from.x + (to.x - from.x) * phase, y: from.y + (to.y - from.y) * phase - lift };
}

function drawSource(ctx: CanvasRenderingContext2D, art: HTMLImageElement, rect: Rect): void {
  ctx.drawImage(art, rect.x, rect.y, rect.w, rect.h, rect.x, rect.y, rect.w, rect.h);
}

function projectKeyboardPoint(keyboard: KeyboardPlane, x: number, y: number, lift: number): Point {
  const widthAtDepth = keyboardDepthScale(y / keyboard.height + 0.5);
  const c = Math.cos(keyboard.angle);
  const s = Math.sin(keyboard.angle);
  return {
    x: keyboard.center.x + x * widthAtDepth * c - y * s,
    y: keyboard.center.y + x * widthAtDepth * s + y * c - lift,
  };
}

function readingDeskLayout(keyboard: KeyboardPlane, characterX: number, reading: NonNullable<FufuPose['reading']>) {
  const halfWidth = Math.min(74, keyboard.width * 0.225);
  const halfHeight = Math.min(24, keyboard.height * 0.27);
  const centerY = -keyboard.height * 0.20;
  // Center the board on Fufu after projecting it into the keyboard's tilted plane.
  const centerX = (characterX - keyboard.center.x + centerY * Math.sin(keyboard.angle))
    / (keyboardDepthScale(centerY / keyboard.height + 0.5) * Math.cos(keyboard.angle));
  const boardLift = 7 + reading.reach * 7;
  const focusX = centerX + halfWidth * 0.54 * reading.scan;
  const focus = projectKeyboardPoint(keyboard, focusX, centerY, boardLift);
  const lens = projectKeyboardPoint(keyboard, focusX, centerY, boardLift + 9 * reading.reach);
  const farEdge = projectKeyboardPoint(keyboard, focusX, centerY - halfHeight, boardLift);
  const grip = { x: lens.x + 25, y: farEdge.y - 13 };
  return { halfWidth, halfHeight, centerX, centerY, boardLift, focus, lens, grip, opacity: reading.reach, kind: reading.kind };
}

function drawReadingDesk(
  ctx: CanvasRenderingContext2D, keyboard: KeyboardPlane, layout: ReturnType<typeof readingDeskLayout>, hand: Point,
): void {
  const { halfWidth, halfHeight, centerX, centerY, boardLift, focus, grip, opacity, kind } = layout;
  const lens = { x: layout.lens.x + hand.x - grip.x, y: layout.lens.y + hand.y - grip.y };
  const vertex = (x: number, y: number, lift = boardLift) =>
    projectKeyboardPoint(keyboard, centerX + x * halfWidth, centerY + y * halfHeight, lift);
  const contentVertex = (x: number, y: number) => vertex(-x, -y);
  const trace = (points: readonly (readonly [number, number])[]) => {
    ctx.beginPath();
    for (const [index, [x, y]] of points.entries()) {
      const point = contentVertex(x, y);
      if (index === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    }
  };
  const boardPath = (lift: number) => {
    const corners = [vertex(-1, -1, lift), vertex(1, -1, lift), vertex(1, 1, lift), vertex(-1, 1, lift)];
    ctx.beginPath();
    ctx.moveTo(corners[0].x, corners[0].y);
    for (const corner of corners.slice(1)) ctx.lineTo(corner.x, corner.y);
    ctx.closePath();
  };
  const paintBoard = () => {
    boardPath(boardLift);
    ctx.fillStyle = '#182a35';
    ctx.fill();
    ctx.strokeStyle = '#6e9a9f';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    if (kind === 'image') {
      trace([[-0.87, -0.76], [0.87, -0.76], [0.87, 0.76], [-0.87, 0.76]]);
      ctx.closePath();
      ctx.fillStyle = '#254553';
      ctx.fill();
      ctx.strokeStyle = '#93c2c9';
      ctx.stroke();
      trace([[-0.80, 0.64], [-0.39, -0.10], [-0.09, 0.36], [0.25, -0.14], [0.80, 0.64]]);
      ctx.closePath();
      ctx.fillStyle = '#70b3ae';
      ctx.fill();
      const sun = contentVertex(0.47, -0.44);
      ctx.beginPath();
      ctx.ellipse(sun.x, sun.y, halfHeight * 0.23, halfHeight * 0.17, keyboard.angle, 0, Math.PI * 2);
      ctx.fillStyle = '#f5d58d';
      ctx.fill();
      return;
    }
    if (kind === 'file') {
      trace([[-0.79, 0.65], [-0.79, -0.67], [-0.49, -0.67], [-0.32, -0.28], [-0.32, 0.65]]);
      ctx.closePath();
      ctx.fillStyle = '#395661';
      ctx.fill();
      ctx.strokeStyle = '#b6d2d4';
      ctx.stroke();
      trace([[-0.49, -0.67], [-0.49, -0.26], [-0.32, -0.26]]);
      ctx.stroke();
      ctx.strokeStyle = '#afc5d2';
      for (const [row, end] of [0.57, 0.78, 0.73, 0.42].entries()) {
        const y = -0.60 + row * 0.40;
        trace([[-0.15, y], [end, y]]);
        ctx.stroke();
      }
      return;
    }
    const rows = [
      [-0.76, 0.24, 0.42, 0.40],
      [-0.61, 0.56, 0.31, 0.38],
      [-0.61, 0.39, 0.25, 0.44],
      [-0.76, 0.30, 0.28, 0.33],
    ];
    const colors = ['#7bd4ca', '#e3b784', '#a8bed0'];
    for (const [row, [start, ...segments]] of rows.entries()) {
      let x = start;
      const y = -0.61 + row * 0.39;
      for (const [index, width] of segments.entries()) {
        const from = contentVertex(x, y);
        const to = contentVertex(x + width, y);
        ctx.strokeStyle = colors[(row + index) % colors.length];
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
        x += width + 0.10;
      }
    }
  };

  ctx.save();
  ctx.globalAlpha *= opacity;
  ctx.lineJoin = 'round';
  boardPath(0);
  ctx.fillStyle = 'rgba(32, 54, 60, 0.30)';
  ctx.fill();
  boardPath(boardLift - 2.4);
  ctx.fillStyle = '#38545e';
  ctx.fill();
  paintBoard();

  ctx.save();
  boardPath(boardLift);
  ctx.clip();
  const handShadow = vertex(0, -0.5);
  ctx.translate(hand.x, handShadow.y);
  ctx.scale(1, 0.41);
  const shadow = ctx.createRadialGradient(0, 0, 2, 0, 0, 14);
  shadow.addColorStop(0, 'rgba(7, 17, 25, 0.39)');
  shadow.addColorStop(1, 'rgba(7, 17, 25, 0)');
  ctx.fillStyle = shadow;
  ctx.fillRect(-14, -14, 28, 28);
  ctx.restore();

  const radiusX = 21;
  const radiusY = 11;
  ctx.beginPath();
  ctx.ellipse(focus.x + 1, focus.y + 2.5, radiusX, radiusY, keyboard.angle, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(9, 21, 31, 0.28)';
  ctx.fill();

  ctx.save();
  ctx.lineCap = 'round';
  const dx = hand.x - lens.x;
  const dy = hand.y - lens.y;
  const bezel = 0.91 / Math.hypot(dx / radiusX, dy / radiusY);
  ctx.beginPath();
  ctx.moveTo(lens.x + dx * bezel, lens.y + dy * bezel);
  ctx.lineTo(hand.x, hand.y);
  ctx.lineWidth = 7;
  ctx.strokeStyle = '#29434d';
  ctx.stroke();
  ctx.lineWidth = 3.8;
  ctx.strokeStyle = '#78b6bc';
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(lens.x, lens.y, radiusX, radiusY, keyboard.angle, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(lens.x, lens.y);
  ctx.scale(1.34, 1.34);
  ctx.translate(-focus.x, -focus.y);
  paintBoard();
  ctx.restore();
  ctx.beginPath();
  ctx.ellipse(lens.x, lens.y, radiusX, radiusY, keyboard.angle, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(152, 229, 232, 0.16)';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#29434d';
  ctx.stroke();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#8bcbd0';
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(lens.x, lens.y, radiusX - 4, radiusY - 2.5, keyboard.angle, 3.6, 4.85);
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = 'rgba(236, 255, 254, 0.80)';
  ctx.stroke();
  ctx.restore();
}

const EDITOR_AGENT_ICONS = {
  Codex: codexIconUrl,
  'Claude Code': claudeIconUrl,
  Cursor: cursorIconUrl,
  'Qwen Code': qwenIconUrl,
  WorkBuddy: workBuddyIconUrl,
  'DeepSeek Harness': deepSeekIconUrl,
  Antigravity: antigravityIconUrl,
  Doubao: doubaoIconUrl,
};

function writingEditorBounds(desk: FufuDesk2D, variant: WritingVariant): Rect {
  const { before, after } = COMPANION_WRITING[variant];
  const lineCount = before.length + after.length + 1;
  const w = 184;
  const h = 63 + Math.max(0, lineCount - 5) * 9;
  return { x: Math.min(desk.width - w - 8, desk.center.x + 63), y: desk.bodyClipY - h - 5, w, h };
}

function terminalBounds(desk: FufuDesk2D, lineCount: number): Rect {
  const w = 166;
  const h = 49 + (lineCount - 1) * 11;
  return { x: Math.min(desk.width - w - 8, desk.center.x + 63), y: desk.bodyClipY - h - 12, w, h };
}

class CompanionPanel {
  public key = '';
  public caret = { x: 0, y: 0 };
  private readonly context = document.createElement('canvas').getContext('2d')!;
  private width = 0;
  private height = 0;

  public repaint(target: CanvasRenderingContext2D, w: number, h: number, content: string): CanvasRenderingContext2D | null {
    const scale = Math.min(2.5, Math.max(1, Math.ceil(target.getTransform().a * 2) / 2));
    const key = JSON.stringify([w, h, scale, content]);
    if (key === this.key) return null;
    this.key = key;
    this.width = w;
    this.height = h;
    const ctx = this.context;
    const pixelWidth = Math.ceil(w * scale);
    const pixelHeight = Math.ceil(h * scale);
    if (ctx.canvas.width !== pixelWidth || ctx.canvas.height !== pixelHeight) {
      ctx.canvas.width = pixelWidth;
      ctx.canvas.height = pixelHeight;
    } else {
      ctx.resetTransform();
      ctx.clearRect(0, 0, pixelWidth, pixelHeight);
    }
    ctx.setTransform(pixelWidth / w, 0, 0, pixelHeight / h, 0, 0);
    return ctx;
  }

  public draw(ctx: CanvasRenderingContext2D): void {
    ctx.drawImage(this.context.canvas, 0, 0, this.width, this.height);
  }
}

function drawCompanionTerminal(ctx: CanvasRenderingContext2D, desk: FufuDesk2D, panel: CompanionPanel,
  { elapsed, opacity, command, lines }: Omit<NonNullable<FufuPose['running']>, 'elapsed'> & { elapsed?: number }, now: number,
): number {
  const { x, y, w, h } = terminalBounds(desk, lines.length);
  const typing = elapsed === undefined;
  const total = terminalOutputLength(lines);
  const visible = typing ? 0 : Math.max(0, Math.min(total, Math.floor((elapsed - TERMINAL_OUTPUT_DELAY) * TERMINAL_OUTPUT_RATE)));
  const layer = panel.repaint(ctx, w + 2, h + 4, JSON.stringify([command, lines, visible, typing]));
  if (layer) {
    layer.fillStyle = 'rgba(11, 19, 27, 0.32)';
    layer.fillRect(2, 4, w, h);
    layer.fillStyle = '#141d25';
    layer.fillRect(0, 0, w, h);
    layer.strokeStyle = '#a28355';
    layer.strokeRect(0.5, 0.5, w - 1, h - 1);
    layer.fillStyle = '#31302d';
    layer.fillRect(1, 1, w - 2, 14);
    layer.font = '9px ui-monospace, Menlo, Consolas, monospace';
    layer.textBaseline = 'middle';
    layer.fillStyle = '#f8cd85';
    layer.fillText('>_', 6, 8);
    layer.fillStyle = '#e9e3d6';
    layer.fillText('Terminal', 23, 8);
    layer.fillStyle = '#f8cd85';
    layer.fillText('$', 6, 24);
    layer.fillStyle = '#f2f4f4';
    layer.fillText(command, 17, 24, w - 23);
    layer.fillStyle = '#a8e8c1';
    panel.caret = { x: Math.min(w - 7, 17 + layer.measureText(command).width), y: 19 };
    let available = visible;
    for (const [index, line] of (typing ? [] : lines).entries()) {
      const printed = line.slice(0, available);
      const lineY = 38 + index * 11;
      layer.fillText(printed, 6, lineY, w - 13);
      if (available <= line.length || index === lines.length - 1) {
        panel.caret = { x: Math.min(w - 7, 6 + layer.measureText(printed).width), y: lineY - 5 };
        break;
      }
      available -= line.length + 1;
    }
  }

  ctx.save();
  ctx.globalAlpha *= opacity;
  ctx.translate(x, y + (1 - opacity) * 5);
  panel.draw(ctx);
  if ((!typing && visible < total) || Math.floor(now / 400) % 2 === 0) {
    ctx.fillStyle = '#a8e8c1';
    ctx.fillRect(panel.caret.x, panel.caret.y, 4, 9);
  }
  ctx.restore();
  return x;
}

const EDITOR_FONT = '8.5px ui-monospace, Menlo, Consolas, monospace';

function paintEditorCode(ctx: CanvasRenderingContext2D, line: string, rowY: number): void {
  let at = 22;
  const tokens = line.match(/#include|<iostream>|"[^"]*"|\w+|[^\w"#]+/g) ?? [];
  for (const token of tokens) {
    ctx.fillStyle = token === 'int' || token === '#include' ? '#86e1d4'
      : token.startsWith('"') ? '#bdda8b' : /^\w/.test(token) ? '#e2e8eb' : '#f0be91';
    ctx.fillText(token, at, rowY);
    at += ctx.measureText(token).width;
  }
}

function paintEditorBase(ctx: CanvasRenderingContext2D, w: number, h: number, source: string,
  lines: readonly string[], activeRow: number, icon?: HTMLImageElement,
): void {
  ctx.fillStyle = 'rgba(11, 19, 27, 0.28)';
  ctx.fillRect(2, 4, w, h);
  ctx.fillStyle = '#172734';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#619196';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
  ctx.fillStyle = '#273e49';
  ctx.fillRect(1, 1, w - 2, 15);
  ctx.textBaseline = 'middle';
  if (icon) {
    ctx.drawImage(icon, 4, 1.5, 14, 14);
  } else {
    ctx.fillStyle = '#48616f';
    ctx.fillRect(6, 3.5, 10, 10);
    ctx.font = '600 8px system-ui, sans-serif';
    ctx.fillStyle = '#e0eaef';
    ctx.textAlign = 'center';
    ctx.fillText(source.charAt(0).toUpperCase() || 'A', 11, 8.5);
    ctx.textAlign = 'start';
  }
  ctx.font = EDITOR_FONT;
  ctx.fillStyle = '#d1e4e6';
  ctx.fillText(source, 23, 8.5, w - 80);
  ctx.fillStyle = '#9bddd4';
  ctx.textAlign = 'right';
  ctx.fillText('main.cpp', w - 8, 8.5);
  ctx.textAlign = 'start';
  ctx.save();
  ctx.beginPath();
  ctx.rect(3, 18, w - 6, h - 20);
  ctx.clip();
  for (const [index, line] of lines.entries()) {
    const rowY = 22 + index * 9;
    if (index === activeRow) {
      ctx.fillStyle = '#223845';
      ctx.fillRect(3, rowY - 4.5, w - 6, 9);
    }
    ctx.fillStyle = '#91a5b1';
    ctx.fillText(String(index + 1), 8, rowY);
    paintEditorCode(ctx, line, rowY);
  }
  ctx.restore();
}

function drawWritingPanel(ctx: CanvasRenderingContext2D, desk: FufuDesk2D, pose: FufuPose,
  agentIcons: ReadonlyMap<string, HTMLImageElement>, base: CompanionPanel, panel: CompanionPanel, terminal: CompanionPanel,
): number | undefined {
  if (!pose.writing) return;
  const { source, count, opacity, reviewing, variant } = pose.writing;
  const { before, after, strokes, run } = COMPANION_WRITING[variant];
  const typed = strokes[count - 1]?.text ?? '';
  if ('terminalInput' in run) {
    return drawCompanionTerminal(ctx, desk, terminal, { ...run, command: typed, opacity }, pose.now);
  }
  const icon = agentIcons.get(source);
  const agentIcon = icon?.complete && icon.naturalWidth ? icon : undefined;
  const { x, y, w, h } = writingEditorBounds(desk, variant);
  const line = `  ${typed}`;
  const rowY = 22 + before.length * 9;

  const baseLayer = base.repaint(ctx, w + 2, h + 4, JSON.stringify([source, variant, Boolean(agentIcon)]));
  if (baseLayer) paintEditorBase(baseLayer, w, h, source, [...before, '', ...after], before.length, agentIcon);
  const layer = panel.repaint(ctx, w + 2, h + 4, JSON.stringify([base.key, typed]));
  if (layer) {
    base.draw(layer);
    layer.save();
    layer.beginPath();
    layer.rect(3, 18, w - 6, h - 20);
    layer.clip();
    layer.font = EDITOR_FONT;
    layer.textBaseline = 'middle';
    paintEditorCode(layer, line, rowY);
    panel.caret.x = 22 + layer.measureText(line).width;
    layer.restore();
  }

  ctx.save();
  ctx.globalAlpha *= opacity;
  ctx.translate(x, y + (1 - opacity) * 4);
  panel.draw(ctx);
  if ((!reviewing || Math.floor(pose.now / 310) % 2 === 0) && panel.caret.x < w - 3) {
    ctx.fillStyle = '#b2fff0';
    ctx.fillRect(panel.caret.x, rowY - 4.5, 1, 9);
  }
  ctx.restore();
  return x;
}

function arm(ctx: CanvasRenderingContext2D, shoulderJoin: Point, joint: Point, hand: Point,
  side: -1 | 1, scale: number, impact: number, drawHeldProp?: () => void,
): void {
  // Run the shoulder cap into the vest armhole and under the knit sleeve.
  ctx.save();
  const shoulder = FUFU_SLEEVE.shoulder / scale;
  const insert = { x: shoulderJoin.x - side * 2.8 / scale, y: shoulderJoin.y - 2 / scale };
  const contour = ctx.createLinearGradient(insert.x - side * shoulder, insert.y, insert.x + side * shoulder, insert.y);
  contour.addColorStop(0, '#a17a74');
  contour.addColorStop(0.6, '#87605d');
  contour.addColorStop(1, '#6e4c4c');
  const skin = ctx.createLinearGradient(insert.x, insert.y, joint.x, joint.y);
  skin.addColorStop(0, '#e5c5bd');
  skin.addColorStop(0.42, '#f5e0d6');
  skin.addColorStop(1, '#e2bfb8');
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(insert.x, insert.y);
  ctx.lineTo(joint.x, joint.y);
  ctx.lineWidth = 2 * shoulder + 1.9 / scale;
  ctx.strokeStyle = contour;
  ctx.stroke();
  ctx.lineWidth = 2 * shoulder;
  ctx.strokeStyle = skin;
  ctx.stroke();
  ctx.restore();
  const distance = Math.hypot(hand.x - joint.x, hand.y - joint.y);
  if (distance < 0.004) return;
  const padX = AVATAR_PALM_X * FUFU_PALM_SCALE / scale;
  const padY = AVATAR_PALM_Y * FUFU_PALM_SCALE / scale;
  const cuff = FUFU_SLEEVE.cuff / scale;
  const bend = side * AVATAR_SLEEVE_BEND / scale;
  const wrist = Math.max(distance * 0.61, distance - 6.9 / scale);
  ctx.save();
  ctx.translate(joint.x, joint.y);
  ctx.rotate(Math.atan2(hand.y - joint.y, hand.x - joint.x));
  ctx.lineJoin = 'round';
  const sleeve = avatarSleevePaths(0, 0, wrist, 0, shoulder, FUFU_SLEEVE.middle / scale, cuff, bend);
  const cloth = ctx.createLinearGradient(0, 0, wrist, 0);
  cloth.addColorStop(0, '#3a3d48');
  cloth.addColorStop(0.65, '#444653');
  cloth.addColorStop(1, '#505461');
  ctx.fillStyle = cloth;
  ctx.fill(sleeve.fill);
  ctx.beginPath();
  ctx.ellipse(0, 0, shoulder * 0.60, shoulder, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(0, 0, shoulder * 0.60, shoulder, 0, Math.PI * 0.5, Math.PI * 1.5);
  ctx.strokeStyle = '#735357';
  ctx.lineWidth = 1.05 / scale;
  ctx.stroke();
  ctx.strokeStyle = '#292d38';
  ctx.lineWidth = 1.9 / scale;
  ctx.stroke(sleeve.edges);
  const shoulderBand = new Path2D();
  shoulderBand.moveTo(2 / scale, -shoulder * 0.97);
  shoulderBand.quadraticCurveTo(5.3 / scale, 0, 2 / scale, shoulder * 0.97);
  ctx.strokeStyle = '#53999f';
  ctx.lineWidth = 1.8 / scale;
  ctx.stroke(shoulderBand);

  // Use the same cuff position as BigFish, with Fufu's continuous turquoise trim.
  const cuffPath = new Path2D();
  const band = Math.min(7.4 / scale, wrist * 0.29);
  const trim = 1 - band / wrist;
  const trimCenter = 2 * (1 - trim) * trim * bend;
  const trimRadius = fufuSleeveHalfWidth(trim) / scale;
  cuffPath.moveTo(wrist - band, trimCenter - trimRadius);
  cuffPath.quadraticCurveTo(wrist - band * 0.62, trimCenter, wrist - band, trimCenter + trimRadius);
  cuffPath.lineTo(wrist, cuff);
  cuffPath.lineTo(wrist, -cuff);
  cuffPath.closePath();
  const knit = ctx.createLinearGradient(wrist - band, -cuff, wrist, cuff);
  knit.addColorStop(0, '#84ced0');
  knit.addColorStop(0.55, '#63bbc3');
  knit.addColorStop(1, '#529ba9');
  ctx.fillStyle = knit;
  ctx.fill(cuffPath);

  const openingDepth = Math.min(6.4 / scale, band * 0.86);
  const opening = new Path2D();
  opening.ellipse(wrist, 0, openingDepth, cuff - 0.4 / scale, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#203440';
  ctx.fill(opening);
  ctx.strokeStyle = '#569da5';
  ctx.lineWidth = 1.7 / scale;
  ctx.stroke(opening);

  // The sleeve stays below a held prop while the mitten closes over its handle.
  drawHeldProp?.();
  ctx.save();
  ctx.translate(distance, 0);
  ctx.scale(padX, padY * side * (1 - 0.10 * impact));
  const fleece = ctx.createRadialGradient(0.1, -0.28, 0, 0, 0, 1.15);
  fleece.addColorStop(0, '#fff2ec');
  fleece.addColorStop(0.61, FUFU_PALM_COLOR);
  fleece.addColorStop(1, '#e2b5ac');
  ctx.fillStyle = fleece;
  ctx.fill(MITTEN);
  ctx.strokeStyle = '#996c69';
  ctx.lineWidth = 0.10;
  ctx.stroke(MITTEN);
  ctx.strokeStyle = 'rgba(145, 89, 82, 0.39)';
  ctx.lineWidth = 0.079;
  ctx.lineCap = 'round';
  ctx.stroke(MITTEN_SEAM);
  ctx.restore();

  // Catch the light on the corners of the rolled lip around the mitten.
  const lip = new Path2D();
  for (const angle of [-Math.PI * 0.5, Math.PI * 0.35]) {
    lip.moveTo(wrist + openingDepth * Math.cos(angle), (cuff - 0.7 / scale) * Math.sin(angle));
    lip.ellipse(wrist, 0, openingDepth, cuff - 0.7 / scale, 0, angle, angle + Math.PI * 0.15);
  }
  ctx.strokeStyle = '#7ac6cb';
  ctx.lineWidth = 2.4 / scale;
  ctx.stroke(lip);
  ctx.restore();
}

// Resting silhouettes traced from the atlas.
const REST_OUTLINES = [
  {
    rootX: 232,
    tipX: 248,
    tipY: 592,
    start: [210, 21],
    curves: [
      [145, 20, 95, 91, 68, 166],
      [54, 213, 51, 290, 45, 342],
      [31, 427, 24, 491, 65, 544],
      [89, 573, 137, 591, 156, 583],
      [163, 583, 150, 574, 142, 561],
      [167, 591, 215, 607, 248, 592],
      [269, 587, 269, 574, 248, 552],
      [226, 530, 236, 499, 226, 456],
      [219, 409, 195, 366, 213, 306],
      [211, 235, 267, 168, 290, 115],
      [315, 53, 275, 18, 210, 21]
    ]
  },
  {
    rootX: 393,
    tipX: 388,
    tipY: 588,
    start: [425, 20],
    curves: [
      [497, 22, 544, 91, 563, 167],
      [578, 211, 576, 290, 584, 345],
      [595, 401, 604, 448, 588, 490],
      [574, 548, 546, 579, 482, 580],
      [473, 583, 482, 574, 494, 561],
      [467, 591, 421, 605, 388, 588],
      [371, 583, 371, 572, 390, 557],
      [419, 518, 400, 502, 412, 450],
      [422, 405, 437, 356, 420, 287],
      [414, 226, 371, 163, 349, 116],
      [322, 60, 356, 19, 425, 20]
    ]
  }
] as const;

function bendingHair(root: Point, rest: Point, tip: Point, flex: number, side: -1 | 1, reach: number, spacing: number): Path2D {
  const sideIndex = side < 0 ? 0 : 1;
  const idle = REST_OUTLINES[sideIndex];
  const blend = fufuHairMorph(reach);
  const restDx = rest.x - root.x;
  const restDy = rest.y - root.y;
  const restLength = Math.max(0.001, Math.hypot(restDx, restDy));
  const travelX = tip.x - rest.x;
  const travelY = tip.y - rest.y;
  const inwardReach = Math.max(0, Math.min(0.5, travelX));
  const outwardReach = Math.max(0, -travelX);
  // Center keys need room for the hanging strand to bow outward before the fork turns in.
  const deepReach = side < 0 ? blend * fufuHairMorph(Math.max(0, Math.min(1, (travelX - 0.43) / 0.60))) : 0;
  const innerBow = -0.18 * deepReach;
  const leftBow = 0.103 + 0.13 * inwardReach + 0.18 * Math.min(0.24, outwardReach);
  const arc = side < 0 ? -(leftBow + 0.02 * flex) * blend - outwardReach * 0.045
    : 0.11 * blend + Math.max(0, travelX) * 0.08;
  const place = (x: number, y: number): Point => {
    const u = (y - 60) / (idle.tipY - 60);
    const lateral = (x - idle.rootX - (idle.tipX - idle.rootX) * u) * STRAND_WIDTH_SCALE;
    const baseX = root.x + restDx * u + restDy / restLength * lateral;
    const baseY = root.y + restDy * u - restDx / restLength * lateral;
    // Keep the clip and fork shape while spreading the turn over the full hanging silhouette.
    const progress = Math.max(0, u);
    const t = Math.min(1, progress);
    const sweep = Math.min(1, t / 0.93);
    const middle = 4 * sweep * (1 - sweep);
    const bow = arc + innerBow * (0.45 + 1.1 * sweep);
    // Lower the return arc under the chin while leaving the clip and fork registered.
    const dip = 0.14 * deepReach;
    const dipWeight = 0.5 + sweep;
    const sweepY = dip * dipWeight * middle * middle;
    const sweepTangentY = dip * middle * (8 * dipWeight * (1 - 2 * sweep) + middle) / 0.93;
    const taperIn = fufuHairMorph(Math.min(1, t / 0.12));
    const taperOut = fufuHairMorph(Math.max(0, Math.min(1, (t - 0.14) / 0.37)));
    const taper = 0.46 * blend * taperIn * (1 - taperOut);
    // Approximate the centerline of the resting art so the upper width shrinks around the strand.
    const centerAngle = Math.PI * (0.11 + 0.88 * t);
    const centerX = idle.rootX + side * 116 * Math.sin(centerAngle);
    const restTangentX = restDx + STRAND_WIDTH_SCALE
      * (side * 116 * Math.PI * 0.88 * Math.cos(centerAngle) - (idle.tipX - idle.rootX));
    const sweepTangentX = middle * (1.5 * travelX + 8 * bow * (1 - 2 * sweep) + 1.1 * innerBow * middle) / 0.93;
    const reachSlope = (restTangentX + sweepTangentX) / (restDy + travelY + sweepTangentY);
    const restSlope = restTangentX / restDy;
    // A diagonal reach needs more horizontal width to preserve its observed cross-section.
    const widthRatio = Math.hypot(1, reachSlope) / Math.hypot(1, restSlope);
    const preserveWidth = fufuHairMorph(Math.max(0, Math.min(1, (t - 0.19) / 0.20)))
      * (1 - fufuHairMorph(Math.max(0, Math.min(1, (t - 0.68) / 0.19))));
    const fork = fufuHairMorph(Math.max(0, Math.min(1, (t - 0.76) / 0.17)));
    // Let the extra fullness grow toward the outside so the inside edge flows into the fork.
    const lowerFullness = 0.68 * deepReach * fufuHairMorph(Math.max(0, Math.min(1, (t - 0.54) / 0.12))) * (1 - fork);
    const widthOffset = (x - centerX) * STRAND_WIDTH_SCALE
      * ((1 - taper) * (1 + preserveWidth * (widthRatio - 1)) - 1)
      + (x - centerX - 52) * STRAND_WIDTH_SCALE * lowerFullness;
    const pairProfile = fufuHairMorph(Math.max(0, Math.min(1, (t - 0.48) / 0.24))) * (1 - fork);
    const pairOffset = side * spacing * pairProfile;
    const forkWidth = (x - idle.tipX) * STRAND_WIDTH_SCALE * 0.065 * deepReach * fork;
    return {
      x: baseX + travelX * fufuHairMorph(sweep) + bow * middle * middle + widthOffset + forkWidth + pairOffset,
      y: baseY + travelY * (progress + (1 - progress) * fork) + sweepY,
    };
  };
  const start = place(idle.start[0], idle.start[1]);
  const curves = idle.curves.map(([ax, ay, bx, by, x, y]) => ({
    a: place(ax, ay), b: place(bx, by), end: place(x, y),
  }));
  if (blend > 0) {
    // The warped curves share a tangent along both exposed edges. Keep the fork's own handles.
    for (const i of [0, 1, 2, 7, 8, 9]) {
      const current = curves[i];
      const next = curves[i + 1];
      const { x, y } = current.end;
      const dx = next.a.x - current.b.x;
      const dy = next.a.y - current.b.y;
      const length = Math.max(0.001, Math.hypot(dx, dy));
      const incoming = Math.hypot(x - current.b.x, y - current.b.y) / length;
      const outgoing = Math.hypot(next.a.x - x, next.a.y - y) / length;
      current.b = mix(current.b, { x: x - dx * incoming, y: y - dy * incoming }, blend);
      next.a = mix(next.a, { x: x + dx * outgoing, y: y + dy * outgoing }, blend);
    }
    if (deepReach > 0) {
      // Match curvature as well as direction where the two long sides turn toward the key.
      for (const i of [1, 8]) {
        const current = curves[i];
        const next = curves[i + 1];
        const { x, y } = current.end;
        const dx = (next.b.x - current.a.x) / 4;
        const dy = (next.b.y - current.a.y) / 4;
        current.b = mix(current.b, { x: x - dx, y: y - dy }, deepReach);
        next.a = mix(next.a, { x: x + dx, y: y + dy }, deepReach);
      }
    }
  }
  const silhouette = new Path2D();
  silhouette.moveTo(start.x, start.y);
  for (const { a, b, end } of curves) {
    silhouette.bezierCurveTo(a.x, a.y, b.x, b.y, end.x, end.y);
  }
  silhouette.closePath();
  return silhouette;
}

function paintBendingHair(ctx: CanvasRenderingContext2D, strand: Path2D, root: Point, tip: Point, side: -1 | 1): void {
  const color = ctx.createLinearGradient(root.x - side * 0.18, root.y, tip.x + side * 0.48, tip.y);
  color.addColorStop(0, '#5cabb1');
  color.addColorStop(0.40, '#83c9cd');
  color.addColorStop(0.77, '#69bec4');
  color.addColorStop(1, '#5babba');
  ctx.fillStyle = color;
  ctx.fill(strand);

  const shade = ctx.createRadialGradient(root.x - side * 0.24, root.y + 0.68, 0.34,
    root.x - side * 0.24, root.y + 0.68, 1.20);
  shade.addColorStop(0, '#226b782e');
  shade.addColorStop(0.55, '#226b781c');
  shade.addColorStop(1, '#226b7800');
  ctx.fillStyle = shade;
  ctx.fill(strand);

  ctx.strokeStyle = '#294d57';
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.lineWidth = 0.010;
  ctx.stroke(strand);
}

function restingStrandBounds(root: Point, tip: Point, index: number, tilt: number): [number, number] {
  const { rect, anchor } = STRANDS[index];
  const dx = tip.x - root.x;
  const dy = tip.y - root.y;
  const angle = Math.atan2(dy, dx) - Math.PI * 0.5 + tilt;
  const baseX = root.x * Math.cos(tilt) - root.y * Math.sin(tilt);
  const xScale = Math.cos(angle) * STRAND_WIDTH_SCALE;
  const yScale = -Math.sin(angle) * Math.hypot(dx, dy) / STRAND_LENGTH;
  const x0 = (rect.x - anchor) * xScale;
  const x1 = (rect.x + rect.w - anchor) * xScale;
  const y0 = (rect.y - STRAND_ROOT_Y) * yScale;
  const y1 = (rect.y + rect.h - STRAND_ROOT_Y) * yScale;
  return [baseX + Math.min(x0, x1) + Math.min(y0, y1), baseX + Math.max(x0, x1) + Math.max(y0, y1)];
}

export class FufuRenderer2D {
  public headHitRegion: FufuHeadHitRegion | null = null;
  private headAlpha: HeadAlphaMask | null = null;
  private readonly art = getFufuAtlas();
  private readonly facingArt = new Image();
  private readonly torsoArt = new Image();
  private readonly editorAgentIcons = new Map<string, HTMLImageElement>();
  private readonly editorBase = new CompanionPanel();
  private readonly editorPanel = new CompanionPanel();
  private readonly terminalPanel = new CompanionPanel();
  private readonly eyeTracking = new FufuEyeTracking();
  private reach = { x: 0, y: 0 };
  private readonly headLayer = document.createElement('canvas');
  private readonly face = this.headLayer.getContext('2d')!;
  private readonly mouthSkin = document.createElement('canvas');
  private mouthSkinAuthored: boolean | null = null;
  private lastFace = '';
  private readonly lastHairImpact = [-Infinity, -Infinity];
  private keyRipples: { id: string; at: number }[] = [];
  private particles: { point: Point; at: number; vx: number; vy: number; heart: boolean }[] = [];
  private dozeSince: number | null = null;

  constructor() {
    this.headLayer.width = HEAD.w;
    this.headLayer.height = HEAD.h;
    this.mouthSkin.width = 92;
    this.mouthSkin.height = 46;
    this.facingArt.decoding = 'async';
    this.facingArt.src = facingUrl;
    this.torsoArt.decoding = 'async';
    this.torsoArt.src = torsoUrl;
    for (const [source, url] of Object.entries(EDITOR_AGENT_ICONS)) {
      const icon = new Image();
      icon.src = url;
      this.editorAgentIcons.set(source, icon);
    }
  }
  private readonly hands = [new FufuContactTrack<Point>(), new FufuContactTrack<Point>()];
  private readonly hairDepth = ([-1, 1] as const).map(() => ({
    impact: -Infinity, returning: false, detour: false, origin: 0, opacity: 0,
  }));
  private readonly entryLayer = document.createElement('canvas').getContext('2d')!;
  private readonly lastStrands: ({ point: Point; reach: number; flex: number } | null)[] = [null, null];
  private readonly recalls: ({ point: Point; reach: number; flex: number; amount: number } | null)[] = [null, null];
  private readonly overlap = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  private readonly hairTracks = [new FufuContactTrack<Point>(), new FufuContactTrack<Point>()];

  public draw(ctx: CanvasRenderingContext2D, pose: FufuPose, desk: FufuDesk2D, drawDesk: (part: 'keyboard' | 'mouse', drawShadows?: () => void) => void, dt: number,
    drawBubbles?: (faceBottom: number, panelLeft?: number) => void, trackHead = false,
    onWritingRendered?: ((variant: WritingVariant, now: number) => void) | null): Readonly<Point> | null {
    const art = this.art;
    if (!art.complete || !art.naturalWidth) {
      drawDesk('keyboard');
      drawDesk('mouse');
      drawBubbles?.(-Infinity);
      return null;
    }
    const { scale, center } = desk;
    const update = pose.update && updatePose(pose, pose.update);
    const squashX = 1 + pose.bobAmount * 0.022;
    const squashY = 1 - pose.bobAmount * 0.018;
    const headSquash = 1 + pose.bobAmount * 0.005;
    const attached = (x: number, y: number): Point => ({ x: x * squashX, y: y * squashY });
    const { annoyed, startled } = pose;
    const trouble = pose.errorTrouble ?? 0;
    const origin = { x: center.x + pose.shift * scale,
      y: center.y + (pose.bob + pose.sleep * 0.043 - startled * 0.038) * scale };
    const cos = Math.cos(pose.tilt);
    const sin = Math.sin(pose.tilt);
    const orbit = pose.dizzy && projectDizzyBody(pose.dizzy.sway, pose.dizzy.nod);
    const xx = orbit ? cos * orbit.a - sin * orbit.b : cos;
    const xy = orbit ? cos * orbit.c - sin * orbit.d : -sin;
    const yx = orbit ? sin * orbit.a + cos * orbit.b : sin;
    const yy = orbit ? sin * orbit.c + cos * orbit.d : cos;
    const determinant = orbit ? xx * yy - xy * yx : 1;
    const local = (p: Point): Point => {
      const dx = (p.x - origin.x) / (scale * determinant);
      const dy = (p.y - origin.y) / (scale * determinant);
      return { x: dx * yy - dy * xy, y: dy * xx - dx * yx };
    };
    const world = (p: Point): Point => ({
      x: origin.x + (p.x * xx + p.y * xy) * scale,
      y: origin.y + (p.x * yx + p.y * yy) * scale,
    });
    const controls = ([-1, 1] as const).map((side, index) => {
      const tap = side < 0 ? pose.left : pose.right;
      const target = tap ? desk.key(tap.id) : null;
      return { side, index, tap, target };
    });
    const mouseBase = desk.mouse(null);
    const mouseWorld = { ...mouseBase };
    for (const [i, button] of FUFU_MOUSE_BUTTONS.entries()) {
      const weight = pose.mouseClickWeights[i];
      if (weight === 0) continue;
      const point = desk.mouse(button);
      mouseWorld.x += (point.x - mouseBase.x) * weight;
      mouseWorld.y += (point.y - mouseBase.y) * weight;
    }
    const reaches = controls.flatMap(({ side, index, tap, target }) => {
      if (pose.happy || pose.cover > 0.01 || pose.mouseHeld) return [];
      const grip = side < 0 ? pose.mouseReach : 0;
      const point = grip > 0.45 ? mouseWorld : target;
      if (!point) return [];
      const p = local(point);
      const shoulder = SHOULDERS[index];
      const anchor = attached((shoulder.x - 418) * ART_SCALE, (shoulder.y - 742) * ART_SCALE);
      return [{ x: p.x - anchor.x, y: p.y - anchor.y, weight: grip > 0.45 ? grip : tap?.reach ?? 0 }];
    });
    const offset = fufuReachOffset(reaches, 0.57);
    const settle = 1 - Math.exp(-23 * dt);
    this.reach.x += (offset.x - this.reach.x) * settle;
    this.reach.y += (offset.y - this.reach.y) * settle;
    origin.x += this.reach.x * scale;
    origin.y += this.reach.y * scale;

    const tapPoint = (id: string | undefined) => {
      const point = id ? desk.key(id) : null;
      return point ? local(point) : null;
    };
    const lookWorld = pose.lookPointer ?? (pose.lookKey ? desk.key(pose.lookKey) : null);
    const authoredArt = this.facingArt.complete && this.facingArt.naturalWidth > 0;
    const headPivotY = -0.62;
    const light = pose.completionLight ?? 0;
    const brace = pose.dizzy?.brace ?? 0;
    const errorLean = pose.errorLean ?? 0;
    const rush = (pose.sweat?.strength ?? 0) * (1 - (pose.dizzy?.expression ?? 0));
    const q = pose.quota;
    const quotaDrop = q ? .076 * q.droop + .016 * q.drop + .065 * q.nod - .029 * q.rally - .018 * q.rise - .016 * q.look : 0;
    const quotaRoll = q ? (.093 - (q.task ? .050 : 0) + .024 * q.nod) * q.droop
      + .034 * q.rise - .03 * q.look - .035 * q.worry : 0;
    const headDrop = (update?.drop ?? 0) / scale + quotaDrop + pose.sleep * 0.044 + annoyed * 0.023 - startled * 0.016 - light * 0.035
      + rush * 0.018 + brace * 0.055 + errorLean * 0.027;
    const neckY = headPivotY + headDrop;
    const headRoll = (update?.roll ?? 0) + quotaRoll + pose.sleep * -0.065 - annoyed * 0.012 + startled * 0.017 - light * 0.032
      + rush * (pose.sweat?.focus ?? 0) * 0.024 - errorLean * 0.052;
    const headCos = Math.cos(headRoll);
    const headSin = Math.sin(headRoll);
    // Scale about the neck so a backward lean does not stretch the crown up with the torso.
    const headStretchY = orbit ? Math.max(1, Math.hypot(xy * headCos - xx * headSin, yy * headCos - yx * headSin)) : 1;
    const headScaleY = 0.18 + 0.82 / headStretchY;
    const headAnchor = (point: Point): Point => {
      const x = (point.x - 418) * ART_SCALE * headSquash;
      const y = ((point.y - 742) * ART_SCALE * headSquash - headPivotY) * headScaleY;
      return { x: x * headCos - y * headSin, y: neckY + x * headSin + y * headCos };
    };
    const clips = authoredArt ? facingClips : [0, 1].map((i) => (
      { x: 418 + (i ? 0.528 : -0.528) / ART_SCALE, y: 742 - 1.778 / ART_SCALE }
    ));
    const eyes = authoredArt ? facingEyes : EYE_X.map((x) => ({ x, y: EYE_Y, width: 1 }));
    const mouth = authoredArt ? facingMouth : { x: 418, y: 422 };
    // The raised right hand follows the mouth as the head moves.
    const starReach = fufuHairMorph(pose.starEyes);
    const handByMouth = headAnchor({ x: mouth.x + 104, y: mouth.y + 49 });
    const leftRoot = headAnchor(clips[0]);
    const leftRest = attached(-0.83 + pose.leftWag + pose.sleep * 0.045, -0.035 - pose.leftWag * 0.24);
    const rightRoot = headAnchor(clips[1]);
    const rightRest = attached(0.83 + pose.rightWag - pose.sleep * 0.034, -0.035 + pose.rightWag * 0.24);
    const leftBounds = restingStrandBounds(leftRoot, attached(-0.905 - annoyed * 0.085, -0.017), 0, pose.tilt);
    const rightBounds = restingStrandBounds(rightRoot, attached(0.978 + annoyed * 0.012, 0), 1, pose.tilt);
    const minX = 3 - Math.min(leftBounds[0], rightBounds[0]) * scale;
    const maxX = desk.width - 3 - Math.max(leftBounds[1], rightBounds[1]) * scale;
    if (update?.frame.exclusive) {
      // Ease into the hair boundary during the pull without a sharp lateral stop.
      const soft = (x: number) => x > 4 ? x : x < -4 ? 0 : (x + 4) ** 2 / 16;
      origin.x = minX + soft(maxX - minX - soft(maxX - origin.x));
    } else origin.x = Math.max(minX, Math.min(maxX, origin.x));
    const cableOffset = { x: center.x - 192, y: center.y - 327 };
    const link = update && wire(update, world(headAnchor(registered({ x: 87, y: 105 }, facing.head, HEAD))),
      headRoll + pose.tilt, cableOffset, desk.cableOrigin);

    const mouse = local(mouseWorld);
    const eyeMid = headAnchor(mix(eyes[0], eyes[1], 0.5));
    const reading = pose.reading;
    const keyboard = desk.keyboard;
    const readingLayout = reading && readingDeskLayout(keyboard, desk.center.x, reading);
    const scanPoint = readingLayout && local(readingLayout.focus);
    let look = reading && scanPoint
      ? mix(lookWorld ? local(lookWorld) : eyeMid, scanPoint, reading.reach)
      : lookWorld ? local(lookWorld) : null;
    if (pose.writing?.reviewing) {
      const { variant } = pose.writing;
      const { run } = COMPANION_WRITING[variant];
      const panel = 'terminalInput' in run ? terminalBounds(desk, run.lines.length) : writingEditorBounds(desk, variant);
      look = local({ x: panel.x + 33, y: panel.y + 19 });
    }
    if (pose.running && pose.running.elapsed > 0.28 && !pose.lookPointer) {
      const terminal = terminalBounds(desk, pose.running.lines.length);
      look = local({ x: terminal.x + 32, y: terminal.y + 32 });
    }
    // Let the gaze settle toward its lowered resting position when tracking ends.
    const restY = q && !q.task ? .10 * q.droop : 0;
    this.eyeTracking.update(dt, look ? { x: (look.x - eyeMid.x) * scale, y: (look.y - eyeMid.y) * scale } : null,
      restY, !!q && !q.task && !pose.happy && (q.petLid > 0 || q.mashLid > 0));
    if (link && (update?.frame.exclusive || update?.notice)) Object.assign(this.eyeTracking.offset, link.gaze);
    const hairTaps = [pose.leftPonytail, pose.rightPonytail];
    const hairTargets = hairTaps.map((tap) => tapPoint(tap?.id));
    // Near the keyboard center there is room to open the curves while keeping both tips on their keys.
    const gap = hairTargets[0] && hairTargets[1]
      ? Math.abs(world(hairTargets[1]).x - world(hairTargets[0]).x)
      : Infinity;
    const spacing = 0.11 * fufuHairMorph(Math.max(0, 1 - gap / 39));
    const strands = ([-1, 1] as const).map((side, index) => {
      const root = side < 0 ? leftRoot : rightRoot;
      const rest = side < 0 ? leftRest : rightRest;
      const restWorld = world(rest);
      const tap = hairTaps[index];
      const target = hairTargets[index];
      const track = this.hairTracks[index];
      const path = track.approach(tap, restWorld, target && world(target));
      const lift = tap && tap.retreat === 0 ? tap.lift * 0.135 : 0;
      let tip = mix(local(path.origin), local(path.goal), path.amount, lift);
      let reach = path.curve;
      let flex = tap?.flex ?? 0;
      let retreat = tap?.retreat ?? 0;
      const last = this.lastStrands[index];

      // Privacy clears key IDs and highlights immediately. Complete the gesture from its last rendered pose.
      if (tap) this.recalls[index] = null;
      if (!tap && pose.cover > 0.001 && !this.recalls[index] && last && last.reach > 0.015) {
        this.recalls[index] = { ...last, amount: 0 };
      }
      const recall = this.recalls[index];
      if (recall) {
        recall.amount = Math.min(1, recall.amount + dt / 0.25);
        retreat = fufuHairMorph(recall.amount);
        tip = mix(local(recall.point), rest, retreat);
        reach = recall.reach * (1 - retreat);
        flex = recall.flex * (1 - retreat);
        if (recall.amount === 1) this.recalls[index] = null;
      }

      const returning = retreat > 0;
      const depth = this.hairDepth[index];
      const impact = tap?.impactAt ?? -Infinity;
      if (depth.impact !== impact || depth.returning !== returning) {
        depth.impact = impact;
        depth.returning = returning;
        depth.origin = depth.opacity;
        depth.detour = FUFU_PONYTAIL_MOUSE_DETOUR && side < 0 && returning
          && Math.abs(restWorld.x - desk.mouseCenter.x) < 91;
      }
      if (depth.detour && (tap || recall)) {
        const mouseX = desk.mouseCenter.x;
        const near = Math.max(3, mouseX - 44);
        const far = Math.max(1, mouseX - 63);
        const from = recall?.point.x ?? path.origin.x;
        const to = recall ? restWorld.x : path.goal.x;
        const p = recall ? retreat : path.amount;
        const q = 1 - p;
        const x = q ** 3 * from + 3 * q * q * p * near + 3 * q * p * p * far + p ** 3 * to;
        tip = local({ x, y: world(tip).y });
      }
      const point = world(tip);
      track.record(point, reach);
      this.lastStrands[index] = { point, reach, flex };
      const compression = spacing * (hairTaps[1 - index]?.reach ?? 0) * reach;
      const shape = bendingHair(root, rest, tip, flex, side, reach, compression);
      return { root, tip, target, tap, shape, side, reach, retreat, foreground: false, entry: 0 };
    });
    if (pose.cover > 0.001) {
      this.keyRipples.length = 0;
      this.particles.length = 0;
    } else {
      this.keyRipples = this.keyRipples.filter(({ at }) => pose.now - at < 430);
      this.particles = this.particles.filter(({ at }) => pose.now - at < 750);
      for (const [i, { tap, target }] of strands.entries()) {
        if (!tap || !target || tap.reach !== 1 || tap.impactAt <= this.lastHairImpact[i]) continue;
        this.lastHairImpact[i] = tap.impactAt;
        this.keyRipples.push({ id: tap.id, at: pose.now });
        const point = world(target);
        for (let drop = 0; drop < 3; drop++) {
          this.particles.push({ point: { x: point.x + (drop - 1) * 9, y: point.y - 7 }, at: pose.now,
            vx: (drop - 1) * 42, vy: -65 - Math.random() * 34, heart: false });
        }
      }
      if (pose.celebrating && Math.random() < 1 - Math.pow(pose.happy ? 0.94 : 0.975, dt * 60)) {
        const point = world(headAnchor({ x: 418 + (Math.random() - 0.5) * 200, y: HEAD.y + 85 }));
        this.particles.push({ point, at: pose.now, vx: (Math.random() - 0.5) * 48, vy: -75, heart: Math.random() > 0.45 });
      }
    }
    const transform = (target = ctx) => {
      target.transform(xx * scale, yx * scale, xy * scale, yy * scale, origin.x, origin.y);
    };
    const viewport = ctx.getTransform();
    const drawStrand = (strand: typeof strands[number], front: boolean) => {
      const { shape, root, tip, side, entry, foreground } = strand;
      if (front === foreground) {
        paintBendingHair(ctx, shape, root, tip, side);
        return;
      }
      if (!front || entry === 0) return;

      // The rear pass already paints opaque hair. Blend one copy above the desk items and arms.
      const top = Math.max(0, Math.floor(entryTop * viewport.d + viewport.f));
      const bottom = Math.min(ctx.canvas.height, Math.ceil(entryBottom * viewport.d + viewport.f));
      if (bottom <= top) return;
      const layer = this.entryLayer;
      const width = ctx.canvas.width;
      const height = bottom - top;
      if (layer.canvas.width !== width) layer.canvas.width = width;
      if (layer.canvas.height !== height) layer.canvas.height = height;
      const matrix = ctx.getTransform();
      layer.save();
      layer.clearRect(0, 0, width, height);
      layer.setTransform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f - top);
      paintBendingHair(layer, shape, root, tip, side);
      layer.restore();

      ctx.save();
      ctx.resetTransform();
      ctx.globalCompositeOperation = 'source-atop';
      ctx.globalAlpha *= entry;
      ctx.drawImage(layer.canvas, 0, top);
      ctx.restore();
    };
    const arms = controls.map(({ side, index, tap, target: control }) => {
      const target = control ? local({
        x: control.x,
        y: control.y - AVATAR_PALM_Y * FUFU_PALM_SCALE * 0.55,
      }) : null;
      const shoulderPoint = SHOULDERS[index];
      const shoulder = attached((shoulderPoint.x - 418) * ART_SCALE, (shoulderPoint.y - 742) * ART_SCALE);
      let rest = avatarRestHand(shoulder, side, pose.happy, pose.now, scale);
      if (q && pose.petRelease) {
        rest = mix(rest, avatarRestHand(shoulder, side, true, pose.now, scale), pose.petRelease);
      }
      rest.x -= side * (pose.sleep * 11 + annoyed * 4) / scale;
      if (q && !q.task) {
        rest.y += .048 * q.droop - q.rise * .125 - q.surprise * .007;
        rest.x += side * (q.rise * .066 - q.droop * .045);
      }
      rest.y += (pose.sleep * 5 - annoyed * 3 - startled * 6) / scale;
      rest.x += pose.handSway * (side < 0 ? 0.13 : 0.19);
      rest.y -= pose.handSway * 0.043;
      const track = this.hands[index];
      const keyTap = target && !pose.happy ? tap : null;
      const path = track.approach(keyTap, world(rest), target && world(target));
      const lift = keyTap && keyTap.retreat === 0 ? keyTap.lift * 0.046 : 0;
      let hand = mix(local(path.origin), local(path.goal), path.amount, lift);
      if (keyTap) hand.x += side * keyTap.sway * 0.029;
      const mouseReach = side < 0 && !pose.happy ? pose.mouseReach : 0;
      hand = mix(hand, mouse, mouseReach, Math.sin(mouseReach * Math.PI) * 0.023);
      if (side > 0 && !keyTap && starReach > 0) {
        hand = mix(hand, handByMouth, starReach);
        hand.x += Math.sin(starReach * Math.PI) * 0.115;
      }
      if (side > 0 && readingLayout) {
        hand = mix(hand, local(readingLayout.grip), readingLayout.opacity);
      }
      const cover = headAnchor({ ...eyes[index], y: eyes[index].y + avatarCoverOffset(pose.now, side) / (scale * ART_SCALE) });
      hand = mix(hand, cover, pose.cover);
      if (link && update?.frame.exclusive) {
        if (side < 0) hand = local(link.grip(world(hand)));
        else { hand.y -= update.brace * .048; hand.x += update.brace * .023; }
      }
      track.record(world(hand), Math.max(keyTap?.reach ?? 0, mouseReach, pose.cover));
      const distance = Math.max(0.001, Math.hypot(hand.x - shoulder.x, hand.y - shoulder.y));
      let sleeveTop = mix(shoulder, hand, Math.min(0.26, 6.8 / (scale * distance)));
      if (side > 0 && !keyTap && starReach > 0) {
        sleeveTop = mix(sleeveTop, { x: shoulder.x + 0.12, y: shoulder.y + 0.1 }, starReach);
      }
      const raisedTop = { x: cover.x - side * 2 / scale, y: shoulder.y };
      const impact = keyTap?.reach === 1 ? Math.exp(-14 * (pose.now - keyTap.impactAt) / 1000) : 0;
      return { shoulder, sleeveTop: mix(sleeveTop, raisedTop, pose.cover), hand, side, impact };
    });

    const entryTop = Math.min(desk.mouseCenter.y - 29,
      ...arms.map(({ shoulder, hand }) => Math.min(world(shoulder).y, world(hand).y) - 19));
    const entryBottom = Math.max(desk.keyboardBottomY, desk.mouseCenter.y + 30,
      ...arms.map(({ hand }) => world(hand).y + 19));
    for (const [index, strand] of strands.entries()) {
      const depth = this.hairDepth[index];
      if (strand.retreat > 0) {
        // Hold the foreground until the strand starts to settle behind the desk items and arms.
        const startFade = depth.detour ? 0.84 : 0.56;
        const fade = fufuHairMorph(Math.max(0, (strand.retreat - startFade) / (1 - startFade)));
        depth.opacity = depth.origin * (1 - fade);

        if (depth.detour && strand.retreat >= 0.58 && depth.opacity > 0) {
          // Prefer a clean layer change whenever the full strand clears the mouse and both arms.
          const scan = this.overlap;
          const resolution = 0.5;
          const width = Math.ceil(desk.width * resolution);
          const height = Math.ceil(desk.height * resolution);
          if (scan.canvas.width !== width) scan.canvas.width = width;
          if (scan.canvas.height !== height) scan.canvas.height = height;
          scan.clearRect(0, 0, width, height);
          scan.save();
          scan.scale(resolution, resolution);
          scan.fillStyle = '#fff';
          scan.beginPath();
          scan.ellipse(desk.mouseCenter.x, desk.mouseCenter.y + 1.8, 20, 25.8, -0.06, 0, Math.PI * 2);
          scan.fill();
          transform(scan);
          for (const { shoulder, sleeveTop, hand, side, impact } of arms) {
            arm(scan, shoulder, sleeveTop, hand, side, scale, impact);
          }
          scan.globalCompositeOperation = 'source-in';
          scan.fillStyle = '#fff';
          scan.fill(strand.shape);
          scan.restore();
          const pixels = scan.getImageData(0, 0, width, height).data;
          if (!pixels.some((alpha, i) => i % 4 === 3 && alpha > 8)) {
            depth.origin = depth.opacity = 0;
          }
        }
      } else if (strand.tap) {
        const entry = fufuHairMorph(Math.min(1, strand.tap.reach / 0.91));
        depth.opacity = depth.origin + (1 - depth.origin) * entry;
      } else {
        depth.opacity = 0;
      }
      strand.foreground = depth.opacity >= 1;
      strand.entry = strand.foreground ? 0 : depth.opacity;
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, desk.width, desk.bodyClipY);
    ctx.clip();
    transform();
    ctx.scale(ART_SCALE * squashX, ART_SCALE * squashY);
    ctx.translate(-418, -742);
    if (this.torsoArt.complete && this.torsoArt.naturalWidth) {
      ctx.drawImage(this.torsoArt, TORSO.x, TORSO.y, TORSO.w, TORSO.h);
    } else drawSource(ctx, art, ATLAS_TORSO);
    ctx.restore();

    const shadowContact = (point: Point) => {
      const distance = Math.min(1, Math.max(0, (world(point).y + 14 - desk.bodyClipY) / 18));
      return fufuHairMorph(distance);
    };
    const hairShadows = strands.map(({ shape, tip, reach, foreground, entry }) => ({
      shape, reach, shadow: shadowContact(tip) * reach * (foreground ? 1 : entry),
    }));
    const armShadows = arms.map((arm) => ({ ...arm, shadow: shadowContact(arm.hand) }));
    const castsHair = hairShadows.some(({ shadow }) => shadow > 0);
    const castsArm = armShadows.some(({ shadow }) => shadow > 0);
    const drawShadows = castsHair || castsArm ? () => {
      const deviceScale = ctx.getTransform().a;
      const drop = ctx.canvas.height + 16 * deviceScale;
      ctx.save();
      // Move the caster offscreen so only its soft projection reaches the clipped desk object.
      ctx.translate(0, -drop / deviceScale);
      transform();
      ctx.shadowOffsetX = 3.5 * deviceScale;
      ctx.shadowOffsetY = drop + 5 * deviceScale;
      ctx.fillStyle = ctx.strokeStyle = '#000';
      for (const { shape, shadow, reach } of hairShadows) {
        if (shadow === 0) continue;
        ctx.shadowColor = `rgba(21, 25, 32, ${0.35 * shadow})`;
        ctx.shadowBlur = (5 + 5 * (1 - reach)) * deviceScale;
        ctx.fill(shape);
      }
      ctx.shadowBlur = 6.5 * deviceScale;
      ctx.lineCap = 'round';
      ctx.lineWidth = 19 / scale;
      for (const { sleeveTop, hand, shadow } of armShadows) {
        if (shadow === 0) continue;
        ctx.shadowColor = `rgba(21, 25, 32, ${0.32 * shadow})`;
        ctx.beginPath();
        ctx.moveTo(sleeveTop.x, sleeveTop.y);
        ctx.lineTo(hand.x, hand.y);
        ctx.stroke();
      }
      ctx.restore();
    } : undefined;
    const inHeadSpace = (draw: () => void) => {
      ctx.save();
      ctx.translate(0, neckY);
      ctx.rotate(headRoll);
      ctx.scale(1, headScaleY);
      ctx.translate(0, -headPivotY);
      ctx.scale(ART_SCALE * headSquash, ART_SCALE * headSquash);
      ctx.translate(-418, -742);
      draw();
      ctx.restore();
    };
    const trackDrawnHead = (mask: HeadAlphaMask, { x, y, w, h }: Rect) => {
      const matrix = ctx.getTransform().translate(x, y).scale(w, h);
      const { width, height } = ctx.canvas;
      this.headHitRegion = {
        mask,
        transform: [matrix.a / width, matrix.b / height, matrix.c / width,
          matrix.d / height, matrix.e / width, matrix.f / height],
      };
    };

    const drawStrands = (front: boolean) => {
      for (const strand of strands) drawStrand(strand, front);
    };
    ctx.save();
    transform();
    drawStrands(false);
    ctx.restore();
    drawDesk('keyboard', drawShadows);
    drawDesk('mouse', drawShadows);

    ctx.save();
    transform();
    const drawHead = () => {
      this.prepareFace(pose, authoredArt, eyes, mouth);
      inHeadSpace(() => {
        ctx.drawImage(this.headLayer, HEAD.x, HEAD.y);
        if (authoredArt && (update?.light || q?.alarm)) {
          ctx.save();
          ctx.translate(HEAD.x, HEAD.y + HEAD.h - facingLayerHeight);
          ctx.scale(HEAD.w / facing.head.w, HEAD.w / facing.head.w);
          if (update?.light) illuminate(ctx, update);
          else if (q) drawWarningClips(ctx, q);
          ctx.restore();
        }
        if (trackHead && authoredArt) {
          trackDrawnHead(this.headAlpha ??= readHeadAlpha(this.facingArt, facing.head), {
            ...HEAD, y: HEAD.y + HEAD.h - facingLayerHeight, h: facingLayerHeight,
          });
        }
      });
    };
    // Draw contact ripples below the limbs so they never tint the hair or the sleeves.
    for (const { id, at } of this.keyRipples) {
      const target = tapPoint(id);
      if (!target) continue;
      const age = (pose.now - at) / 430;
      ctx.save();
      ctx.globalAlpha = 1 - age;
      ctx.strokeStyle = '#75d9d4';
      ctx.lineWidth = 0.019;
      for (const offset of [0, 0.07]) {
        const width = 0.035 + age * 0.22 + offset;
        ctx.beginPath();
        ctx.ellipse(target.x, target.y, width, width * 0.44, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
    const coverFace = pose.cover >= 0.35;
    const raiseRightArm = !coverFace && !readingLayout && starReach > 0.55 && !pose.right;
    const drawArm = ({ shoulder, sleeveTop, hand, side, impact }: typeof arms[number], drawHeldProp?: () => void) =>
      arm(ctx, shoulder, sleeveTop, hand, side, scale, impact, drawHeldProp);
    if (coverFace) {
      drawStrands(true);
      drawHead();
    }
    // The reading pose keeps both shoulders behind the chin. Draw the
    // lens between the sleeve and the gripping mitten.
    link?.draw(ctx, viewport, 'wire');
    for (const part of arms) {
      if (raiseRightArm && part.side > 0) continue;
      drawArm(part, readingLayout && part.side > 0 ? () => {
        ctx.save();
        ctx.setTransform(viewport);
        drawReadingDesk(ctx, keyboard, readingLayout, world(part.hand));
        ctx.restore();
      } : undefined);
    }
    link?.draw(ctx, viewport, 'plug');
    if (!coverFace) {
      drawStrands(true);
      drawHead();
    }
    if (raiseRightArm) drawArm(arms[1]);
    link?.draw(ctx, viewport, 'spark');
    ctx.restore();
    const writingLeft = drawWritingPanel(ctx, desk, pose, this.editorAgentIcons, this.editorBase, this.editorPanel, this.terminalPanel);
    const written = pose.writing;
    if (onWritingRendered && written?.opacity === 1
        && written.count === COMPANION_WRITING[written.variant].strokes.length) {
      onWritingRendered(written.variant, pose.now);
    }
    const runningLeft = pose.running && drawCompanionTerminal(ctx, desk, this.terminalPanel, pose.running, pose.now);
    for (const { point, at, vx, vy, heart } of this.particles) {
      const t = (pose.now - at) / 1000;
      ctx.save();
      ctx.translate(point.x + vx * t, point.y + vy * t);
      ctx.globalAlpha = (1 - t / 0.75) * 0.85;
      ctx.fillStyle = heart ? '#efa9bf' : '#82dade';
      ctx.fill(heart ? HEART : DROPLET);
      ctx.restore();
    }
    const headBottomY = Math.max(
      world(headAnchor({ x: HEAD.x, y: HEAD.y + HEAD.h })).y,
      world(headAnchor({ x: HEAD.x + HEAD.w, y: HEAD.y + HEAD.h })).y,
    );
    if (q?.sigh) drawSigh(ctx, world(headAnchor(mouth)), q.elapsed);
    if (q?.battery) {
      const anchor = world(headAnchor({ x: HEAD.x - 90, y: HEAD.y + 96 }));
      drawBattery(ctx, q, Math.max(49, anchor.x), Math.max(anchor.y, (desk.cardClearanceY ?? 0) + 34));
    }
    if (light > 0) {
      const anchor = world(headAnchor({ x: HEAD.x + 40, y: HEAD.y + 46 }));
      this.drawCompletionLight(ctx, anchor, light);
    }
    if (trouble > 0) {
      const anchor = world(headAnchor({ x: HEAD.x + 23, y: HEAD.y + 121 }));
      this.drawTroubleMark(ctx, anchor, trouble, pose.errorElapsedMs ?? 0);
    }
    if (pose.sweat?.dropOpacity) {
      const anchor = world(headAnchor({ x: HEAD.x + HEAD.w, y: HEAD.y + 83 }));
      anchor.x = Math.min(anchor.x, desk.width - 19 - SWEAT_FLIGHT_RIGHT);
      if (desk.cardClearanceY !== undefined) anchor.y = Math.max(anchor.y, desk.cardClearanceY - SWEAT_FLIGHT_TOP);
      this.drawSweatDrops(ctx, pose.sweat, anchor);
    }
    this.drawSleepMarks(ctx, pose, world(headAnchor({ x: HEAD.x + HEAD.w * 0.89, y: HEAD.y + 130 })));
    if (startled > 0.03) {
      const anchor = world(headAnchor({ x: HEAD.x + HEAD.w * 0.90, y: HEAD.y + 121 }));
      this.drawWakeMarks(ctx, anchor, startled);
    }
    if (annoyed > 0.03) {
      const anchor = world(headAnchor({ x: HEAD.x + HEAD.w * 0.78, y: HEAD.y + HEAD.h * 0.38 }));
      ctx.save();
      ctx.translate(anchor.x, anchor.y);
      ctx.rotate(pose.tilt + headRoll);
      const markScale = scale * headSquash * HEAD.w * ART_SCALE * (0.82 + annoyed * 0.18) * 0.26 / 180;
      ctx.scale(markScale, markScale);
      ctx.globalAlpha *= fufuHairMorph(annoyed);
      const coral = ctx.createRadialGradient(-6, -4, 27, 0, 0, 91);
      coral.addColorStop(0, '#ffb1b5');
      coral.addColorStop(0.48, '#fc9aa2');
      coral.addColorStop(1, '#f66d7d');
      ctx.fillStyle = coral;
      ctx.strokeStyle = '#7d3547';
      ctx.lineWidth = 3.8;
      ctx.lineJoin = 'round';
      ctx.fill(ANGER_MARK);
      ctx.stroke(ANGER_MARK);
      ctx.restore();
    }
    drawBubbles?.(headBottomY, Math.min(writingLeft ?? Infinity, runningLeft ?? Infinity));
    return pose.lookPointer && !reading && !pose.writing?.reviewing ? this.eyeTracking.offset : null;
  }

  private drawTroubleMark(ctx: CanvasRenderingContext2D, anchor: Point, strength: number, elapsedMs: number): void {
    const ink = TROUBLE_INK[Math.floor(elapsedMs / 105) % TROUBLE_INK.length];
    ctx.save();
    ctx.translate(Math.max(32, anchor.x - 42), anchor.y + 12);
    ctx.rotate(-0.08);
    ctx.scale(0.93, 0.93);
    ctx.globalAlpha *= strength;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.strokeStyle = '#050608';
    ctx.lineWidth = 3.5;
    ctx.stroke(TROUBLE_MARK);
    ctx.stroke(ink);
    ctx.restore();
  }

  private drawCompletionLight(ctx: CanvasRenderingContext2D, anchor: Point, strength: number): void {
    ctx.save();
    ctx.translate(anchor.x - 30, anchor.y + 19 + 6 * (1 - strength));
    ctx.rotate(-0.17);
    const size = 1.21 + 0.50 * strength;
    ctx.scale(size, size);
    ctx.globalAlpha *= strength;
    const glow = ctx.createRadialGradient(0, -1, 7, 0, -1, 28);
    glow.addColorStop(0, '#ffd66c73');
    glow.addColorStop(1, '#ffd66c00');
    ctx.fillStyle = glow;
    ctx.fillRect(-28, -29, 56, 56);

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.7;
    ctx.strokeStyle = '#695343';
    ctx.fillStyle = '#bbc5c7';
    ctx.beginPath();
    ctx.roundRect(-4, 6, 8, 7, 2.5);
    ctx.fill();
    ctx.stroke();
    const glass = ctx.createLinearGradient(-4, -11, 4, 8);
    glass.addColorStop(0, '#fff4b4');
    glass.addColorStop(1, '#ffc75b');
    ctx.fillStyle = glass;
    ctx.beginPath();
    ctx.moveTo(-4, 7);
    ctx.bezierCurveTo(-4, 3, -9, 2, -9, -4);
    ctx.bezierCurveTo(-9, -15, 9, -15, 9, -4);
    ctx.bezierCurveTo(9, 2, 4, 3, 4, 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#fff4c9';
    ctx.beginPath();
    ctx.moveTo(-5.5, -4);
    ctx.quadraticCurveTo(-5, -8, -1.5, -9);
    ctx.stroke();
    ctx.strokeStyle = '#c9802d';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(-1.5, 4.7);
    ctx.lineTo(-2.8, -1);
    ctx.quadraticCurveTo(0, 0.8, 2.8, -1);
    ctx.lineTo(1.5, 4.7);
    ctx.stroke();
    ctx.strokeStyle = '#ffdc79';
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(-13, -9);
    ctx.lineTo(-17, -11.5);
    ctx.moveTo(0, -16);
    ctx.lineTo(0, -21);
    ctx.moveTo(13, -9);
    ctx.lineTo(17, -11.5);
    ctx.stroke();
    ctx.restore();
  }

  private drawWakeMarks(ctx: CanvasRenderingContext2D, anchor: Point, startled: number): void {
    ctx.save();
    ctx.translate(anchor.x + 21, anchor.y - 15);
    ctx.lineWidth = 1.65;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#b9eeea';
    ctx.globalAlpha = startled * 0.86;
    ctx.beginPath();
    ctx.moveTo(1, -4);
    ctx.lineTo(6, -12);
    ctx.moveTo(7, 0);
    ctx.lineTo(15, -4);
    ctx.stroke();
    ctx.restore();
  }

  private drawSweatDrops(ctx: CanvasRenderingContext2D, { dropOpacity, dropTravel }: NonNullable<FufuPose['sweat']>, anchor: Point): void {
    ctx.save();
    ctx.globalAlpha *= dropOpacity;
    for (const [x, y, size, tilt] of SWEAT_DROPS) {
      ctx.save();
      ctx.translate(anchor.x + x + SWEAT_TRAVEL.x * dropTravel, anchor.y + y + SWEAT_TRAVEL.y * dropTravel);
      ctx.rotate(tilt);
      ctx.scale(size, size);
      const water = ctx.createLinearGradient(0, 0, 0, 1);
      water.addColorStop(0, '#effeff');
      water.addColorStop(1, '#80d8f2');
      ctx.fillStyle = water;
      ctx.strokeStyle = '#294e62';
      ctx.lineWidth = 0.067;
      ctx.lineJoin = 'round';
      ctx.fill(SWEAT_DROP);
      ctx.stroke(SWEAT_DROP);
      ctx.beginPath();
      ctx.ellipse(-0.105, 0.65, 0.043, 0.096, 0.25, 0, Math.PI * 2);
      ctx.fillStyle = '#f1fbfb';
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  private drawSleepMarks(ctx: CanvasRenderingContext2D, pose: FufuPose, anchor: Point): void {
    if (pose.sleep < 0.08 || pose.cover > 0.001) this.dozeSince = null;
    if (pose.sleep > 0.45 && pose.cover <= 0.001) this.dozeSince ??= pose.now;
    if (this.dozeSince === null) return;
    const elapsed = (pose.now - this.dozeSince) % 2700;
    ctx.save();
    ctx.fillStyle = '#a8e5e3';
    ctx.strokeStyle = '#304f56';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    for (const [i, glyph] of ['z', 'Z'].entries()) {
      const phase = (elapsed - 250 - i * 340) / 1610;
      if (phase <= 0 || phase >= 1) continue;
      ctx.globalAlpha = Math.sin(Math.PI * phase) * pose.sleep * 0.86;
      ctx.font = `600 ${11 + i * 3.5}px system-ui`;
      const x = anchor.x + 15 + i * 10 + phase * 10;
      const y = anchor.y - 12 - i * 7 - phase * 28;
      ctx.strokeText(glyph, x, y);
      ctx.fillText(glyph, x, y);
    }
    ctx.restore();
  }

  private prepareFace(pose: FufuPose, authored: boolean, eyes: EyeAnchor[], mouth: Point): void {
    const gaze = this.eyeTracking.offset;
    const q = pose.quota;
    const expression = [
      pose.eyeClose, pose.eyeSmile, pose.blush, pose.smile, pose.mouthOpen, pose.annoyed, pose.starEyes,
      pose.dizzy?.expression ?? 0, pose.dizzy?.eyeRotation ?? 0, pose.sweat?.strength ?? 0, pose.sweat?.dropOpacity ?? 0,
      pose.sweat?.focus ?? 0,
      pose.completionLight ?? 0, pose.errorFace ?? 0, q?.petLid ?? 0, q?.mashLid ?? 0,
    ];
    if (q?.loss || q?.worry || q?.look) {
      expression.push(q.fatigue, q.loss, q.look, q.worry, q.surprise, q.sigh, q.nod, q.rally, q.breath, q.droop, Number(q.task),
        Number(q.transition === 'low' && q.elapsed < 1.72));
    }
    const key = [authored, Math.round(gaze.x * 512), Math.round(gaze.y * 512),
      ...expression.map((v) => Math.round(v * 120))].join('|');
    if (key === this.lastFace) return;
    this.lastFace = key;
    const ctx = this.face;
    ctx.clearRect(0, 0, HEAD.w, HEAD.h);
    if (authored) {
      const { x, y, w, h } = facing.head;
      ctx.drawImage(this.facingArt, x, y, w, h, 0, HEAD.h - facingLayerHeight, HEAD.w, facingLayerHeight);
    } else {
      ctx.save();
      ctx.translate(-HEAD.x, -HEAD.y);
      drawSource(ctx, this.art, HEAD);
      ctx.restore();
    }
    if (authored && q && (q.fatigue || q.worry)) {
      ctx.save();
      ctx.translate(0, HEAD.h - facingLayerHeight);
      ctx.scale(HEAD.w / facing.head.w, HEAD.w / facing.head.w);
      drawTiredBrows(ctx, q);
      ctx.restore();
    }
    this.coverBakedMouth(ctx, mouth, authored);
    ctx.save();
    ctx.translate(-HEAD.x, -HEAD.y);
    this.drawExpression(ctx, pose, eyes, mouth);
    ctx.restore();
  }

  private coverBakedMouth(ctx: CanvasRenderingContext2D, mouth: Point, authored: boolean): void {
    const x = mouth.x - HEAD.x - this.mouthSkin.width / 2;
    const y = mouth.y - HEAD.y;
    const { width, height } = this.mouthSkin;
    if (this.mouthSkinAuthored !== authored) {
      const skin = this.mouthSkin.getContext('2d')!;
      skin.clearRect(0, 0, width, height);
      skin.drawImage(this.headLayer, x, y + 17, width, 15, 0, 0, width, height);
      skin.save();
      skin.globalCompositeOperation = 'destination-in';
      skin.translate(width / 2, height / 2);
      skin.scale(width / 2, height / 2);
      const feather = skin.createRadialGradient(0, 0, 0.74, 0, 0, 1);
      feather.addColorStop(0, '#fff');
      feather.addColorStop(1, '#fff0');
      skin.fillStyle = feather;
      skin.fillRect(-1, -1, 2, 2);
      skin.restore();
      this.mouthSkinAuthored = authored;
    }
    ctx.drawImage(this.mouthSkin, x, y - height / 2);
  }

  private drawExpression(ctx: CanvasRenderingContext2D, pose: FufuPose, eyes: EyeAnchor[], mouth: Point): void {
    const squeeze = fufuHairMorph(pose.annoyed);
    const dizzy = pose.dizzy?.expression ?? 0;
    const sweat = pose.sweat?.strength ?? 0;
    const tension = sweat * (1 - dizzy) * (0.72 + (pose.sweat?.dropOpacity ?? 0) * 0.28);
    const light = pose.completionLight ?? 0;
    const trouble = pose.errorFace ?? 0;
    const q = pose.quota;
    const gaze = q?.look ? mix(this.eyeTracking.offset, { x: -.20, y: -.115 }, q.look)
      : mix(this.eyeTracking.offset, { x: -0.24, y: -0.11 }, light);
    if (q) {
      gaze.x += .018 * q.worry;
      gaze.y -= .017 * q.worry;
    }
    const starEyes = Math.max(pose.starEyes, light);
    const angryEye = q?.mashLid ? 0 : squeeze;
    for (const [index, eye] of eyes.entries()) {
      ctx.save();
      ctx.translate(eye.x, eye.y);
      const side = index === 0 ? -1 : 1;
      ctx.scale(86 * eye.width, 94 * (1 + .028 * (q?.surprise ?? 0)));
      if (angryEye < 1 && dizzy < 1 && sweat < 1 && trouble < 1) {
        ctx.save();
        ctx.globalAlpha *= (1 - angryEye) * (1 - dizzy) * (1 - sweat) * (1 - trouble);
        drawFufuEye(ctx, this.art, side, gaze, Math.max(pose.eyeClose, angryEye * 0.72), pose.eyeSmile, starEyes, q);
        ctx.restore();
      }
      if (trouble > 0) {
        ctx.save();
        ctx.globalAlpha *= trouble;
        ctx.scale(-side, 1 - pose.eyeClose * 0.89);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#36272c';
        ctx.fillStyle = '#fff2e9';
        ctx.lineWidth = 0.034;
        ctx.fill(ERROR_EYE);
        ctx.stroke(ERROR_EYE);
        ctx.lineWidth = 0.019;
        ctx.stroke(ERROR_EYE_INK);
        ctx.lineWidth = 0.034;
        ctx.stroke(ERROR_EYELID);
        ctx.restore();
      }
      if (sweat > 0 && dizzy < 1) {
        ctx.save();
        ctx.globalAlpha *= sweat * (1 - dizzy);
        ctx.scale(-side, 0.9 + 0.1 * tension);
        ctx.strokeStyle = '#3c2a32';
        ctx.lineWidth = 0.095;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke(SWEAT_EYE);
        ctx.restore();
      }
      if (pose.dizzy) {
        ctx.save();
        ctx.globalAlpha *= dizzy;
        ctx.translate(0, 0.045);
        ctx.rotate((index === 0 ? 1.22 : 2.62) + pose.dizzy.eyeRotation * side);
        ctx.scale(1, side);
        ctx.strokeStyle = '#305761';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 0.072;
        ctx.stroke(DIZZY_SPIRAL);
        ctx.restore();
      }
      if (angryEye > 0) {
        ctx.scale(index === 0 ? 1 : -1, 1);
        ctx.globalAlpha *= angryEye;
        ctx.fillStyle = '#34282c';
        ctx.beginPath();
        ctx.moveTo(-0.56, -0.19);
        ctx.bezierCurveTo(-0.22, -0.154, 0.25, -0.053, 0.55, 0.064);
        ctx.quadraticCurveTo(0.66, 0.105, 0.55, 0.136);
        ctx.bezierCurveTo(0.20, 0.108, -0.20, 0.013, -0.56, -0.045);
        ctx.lineTo(-0.64, -0.102);
        ctx.lineTo(-0.59, -0.113);
        ctx.lineTo(-0.65, -0.176);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
    const blush = pose.blush * (1 - squeeze);
    if (blush > 0.13) {
      for (const [index, eye] of eyes.entries()) {
        const x = eye.x + (index === 0 ? -24 : 24);
        const y = eye.y + 65;
        const gradient = ctx.createRadialGradient(x, y, 0, x, y, 39);
        gradient.addColorStop(0, `rgba(231, 111, 128, ${blush * 0.29})`);
        gradient.addColorStop(1, 'rgba(231, 111, 128, 0)');
        ctx.fillStyle = gradient;
        ctx.fillRect(x - 39, y - 39, 78, 78);
      }
    }
    if (squeeze > 0) {
      const x = eyes[1].x + 8;
      const y = eyes[1].y + 59;
      ctx.save();
      if (this.facingArt.complete && this.facingArt.naturalWidth > 0) {
        const skin = [
          { x: 325, y: 434 }, { x: 389, y: 382 }, { x: 469, y: 383 }, { x: 482, y: 407 },
          { x: 477, y: 432 }, { x: 467, y: 458 }, { x: 451, y: 476 }, { x: 463, y: 480 },
          { x: 451, y: 501 }, { x: 423, y: 523 }, { x: 366, y: 536 }, { x: 312, y: 535 },
        ].map(point => registered(point, facing.head, HEAD));
        ctx.beginPath();
        ctx.moveTo(skin[0].x, skin[0].y);
        for (const point of skin.slice(1)) ctx.lineTo(point.x, point.y);
        ctx.closePath();
        ctx.clip();
      }
      ctx.translate(x, y);
      ctx.scale(1.27, 0.92);
      const cheekBlush = ctx.createRadialGradient(8, 4, 0, 8, 4, 29);
      cheekBlush.addColorStop(0, `rgba(239, 150, 158, ${squeeze * 0.30})`);
      cheekBlush.addColorStop(0.5, `rgba(239, 150, 158, ${squeeze * 0.14})`);
      cheekBlush.addColorStop(1, 'rgba(239, 150, 158, 0)');
      ctx.fillStyle = cheekBlush;
      ctx.fillRect(-24, -28, 62, 64);
      ctx.restore();
    }
    ctx.translate(mouth.x, mouth.y);
    ctx.scale(59, 57);
    if (squeeze < 1 && dizzy < 1) {
      ctx.save();
      ctx.globalAlpha *= (1 - squeeze) * (1 - dizzy) * (1 - sweat) * (1 - trouble);
      if (q?.loss || q?.mashLid) drawTiredMouth(ctx, q, pose.smile, pose.mouthOpen);
      else drawFufuMouth(ctx, pose.smile, pose.mouthOpen);
      ctx.restore();
    }
    if (trouble > 0) {
      ctx.save();
      ctx.globalAlpha *= trouble;
      const lipColor = ctx.createLinearGradient(0, -0.43, 0, 0.24);
      lipColor.addColorStop(0, '#b55e6f');
      lipColor.addColorStop(1, '#f59bab');
      ctx.fillStyle = lipColor;
      ctx.strokeStyle = '#513238';
      ctx.lineWidth = 0.075;
      ctx.fill(ERROR_MOUTH);
      ctx.stroke(ERROR_MOUTH);
      ctx.restore();
    }
    if (sweat > 0 && dizzy < 1) {
      ctx.save();
      ctx.globalAlpha *= sweat * (1 - dizzy);
      ctx.scale(0.94 + 0.08 * tension, 1);
      ctx.strokeStyle = '#553940';
      ctx.lineWidth = 0.065;
      ctx.lineCap = 'round';
      ctx.stroke(SWEAT_MOUTH);
      ctx.restore();
    }
    if (dizzy > 0) {
      ctx.save();
      ctx.globalAlpha *= dizzy;
      ctx.strokeStyle = '#553940';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 0.068;
      ctx.stroke(DIZZY_MOUTH);
      ctx.restore();
    }
    if (squeeze > 0) {
      ctx.globalAlpha *= squeeze;
      ctx.lineCap = 'round';
      if (q?.mashLid) ctx.scale(.56 + .44 * squeeze, .55 + .45 * squeeze);
      ctx.strokeStyle = '#82494d';
      ctx.lineWidth = 0.049;
      ctx.beginPath();
      ctx.moveTo(0.53, -0.71);
      ctx.bezierCurveTo(0.36, -0.50, 0.22, -0.08, 0.36, 0.43);
      ctx.moveTo(-0.40, -0.041);
      ctx.quadraticCurveTo(-0.052, -0.15, 0.30, -0.145);
      ctx.stroke();
    }
  }

}
