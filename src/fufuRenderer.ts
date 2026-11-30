import {
  AVATAR_PALM_X, AVATAR_PALM_Y, AVATAR_SLEEVE_BEND, avatarCoverOffset, avatarRestHand,
  avatarSleevePaths,
} from './desktopAvatar';
import { drawFufuEye, drawFufuMouth, getFufuAtlas } from './fufuFace';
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
type FufuDesk2D = {
  center: Point;
  scale: number;
  bodyClipY: number;
  keyboardBottomY: number;
  width: number;
  key: (id: string) => Point | null;
  height: number;
  mouseCenter: Point;
  mouse: (button: FufuButton | null) => Point;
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

function arm(ctx: CanvasRenderingContext2D, shoulderJoin: Point, joint: Point, hand: Point, side: -1 | 1, scale: number, impact: number): void {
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
  const idle = REST_OUTLINES[side < 0 ? 0 : 1];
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
    drawBubbles?: (faceBottom: number) => void, trackHead = false): void {
    const art = this.art;
    if (!art.complete || !art.naturalWidth) {
      drawDesk('keyboard');
      drawDesk('mouse');
      drawBubbles?.(-Infinity);
      return;
    }
    const { scale, center } = desk;
    const squashX = 1 + pose.bobAmount * 0.022;
    const squashY = 1 - pose.bobAmount * 0.018;
    const headSquash = 1 + pose.bobAmount * 0.005;
    const attached = (x: number, y: number): Point => ({ x: x * squashX, y: y * squashY });
    const { annoyed, startled } = pose;
    const origin = { x: center.x + pose.shift * scale,
      y: center.y + (pose.bob + pose.sleep * 0.043 - startled * 0.038) * scale };
    const c = Math.cos(pose.tilt);
    const s = Math.sin(pose.tilt);
    const local = (p: Point): Point => {
      const dx = (p.x - origin.x) / scale;
      const dy = (p.y - origin.y) / scale;
      return { x: dx * c + dy * s, y: -dx * s + dy * c };
    };
    const world = (p: Point): Point => ({
      x: origin.x + (p.x * c - p.y * s) * scale,
      y: origin.y + (p.x * s + p.y * c) * scale,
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
    const lookWorld = pose.lookPointer ?? (pose.lookMouse ? mouseWorld : pose.lookKey ? desk.key(pose.lookKey) : null);
    const authoredArt = this.facingArt.complete && this.facingArt.naturalWidth > 0;
    const headPivotY = -0.62;
    const headDrop = pose.sleep * 0.044 + annoyed * 0.023 - startled * 0.016;
    const headRoll = pose.sleep * -0.065 - annoyed * 0.012 + startled * 0.017;
    const headCos = Math.cos(headRoll);
    const headSin = Math.sin(headRoll);
    const headAnchor = (point: Point): Point => {
      const x = (point.x - 418) * ART_SCALE * headSquash;
      const y = (point.y - 742) * ART_SCALE * headSquash - headPivotY;
      return { x: x * headCos - y * headSin, y: headPivotY + headDrop + x * headSin + y * headCos };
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
    origin.x = Math.max(minX, Math.min(maxX, origin.x));

    const mouse = local(mouseWorld);
    const eyeMid = headAnchor(mix(eyes[0], eyes[1], 0.5));
    const look = lookWorld ? local(lookWorld) : null;
    this.eyeTracking.update(dt, look ? { x: (look.x - eyeMid.x) * scale, y: (look.y - eyeMid.y) * scale } : null);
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
    const transform = () => {
      ctx.translate(origin.x, origin.y);
      ctx.rotate(pose.tilt);
      ctx.scale(scale, scale);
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
      ctx.globalAlpha = entry;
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
      const rest = avatarRestHand(shoulder, side, pose.happy, pose.now, scale);
      rest.x -= side * (pose.sleep * 11 + annoyed * 4) / scale;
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
      const cover = headAnchor({ ...eyes[index], y: eyes[index].y + avatarCoverOffset(pose.now, side) / (scale * ART_SCALE) });
      hand = mix(hand, cover, pose.cover);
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
          scan.translate(origin.x, origin.y);
          scan.rotate(pose.tilt);
          scan.scale(scale, scale);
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
    ctx.save();
    transform();
    for (const strand of strands) drawStrand(strand, false);
    ctx.restore();
    drawDesk('keyboard', drawShadows);
    drawDesk('mouse', drawShadows);

    ctx.save();
    transform();
    this.prepareFace(pose, authoredArt, eyes, mouth);
    const drawHead = () => {
      ctx.save();
      ctx.translate(0, headPivotY + headDrop);
      ctx.rotate(headRoll);
      ctx.translate(0, -headPivotY);
      ctx.scale(ART_SCALE * headSquash, ART_SCALE * headSquash);
      ctx.translate(-418, -742);
      ctx.drawImage(this.headLayer, HEAD.x, HEAD.y);
      if (trackHead && authoredArt) {
        const matrix = ctx.getTransform()
          .translate(HEAD.x, HEAD.y + HEAD.h - facingLayerHeight).scale(HEAD.w, facingLayerHeight);
        const { width, height } = ctx.canvas;
        this.headHitRegion = {
          mask: this.headAlpha ??= readHeadAlpha(this.facingArt, facing.head),
          transform: [matrix.a / width, matrix.b / height, matrix.c / width,
            matrix.d / height, matrix.e / width, matrix.f / height],
        };
      }
      ctx.restore();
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
    const raiseRightArm = !coverFace && starReach > 0.55 && !pose.right;
    const drawArm = ({ shoulder, sleeveTop, hand, side, impact }: typeof arms[number]) =>
      arm(ctx, shoulder, sleeveTop, hand, side, scale, impact);
    if (coverFace) {
      for (const strand of strands) drawStrand(strand, true);
      drawHead();
    }
    for (const part of arms) {
      if (!raiseRightArm || part.side < 0) drawArm(part);
    }
    if (!coverFace) {
      for (const strand of strands) drawStrand(strand, true);
      drawHead();
    }
    if (raiseRightArm) drawArm(arms[1]);
    ctx.restore();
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
    drawBubbles?.(headBottomY);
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
    const expression = [
      pose.eyeClose, pose.eyeSmile, pose.blush, pose.smile, pose.mouthOpen, pose.annoyed, pose.starEyes,
    ];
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
    for (const [index, eye] of eyes.entries()) {
      ctx.save();
      ctx.translate(eye.x, eye.y);
      const side = index === 0 ? -1 : 1;
      ctx.scale(86 * eye.width, 94);
      if (squeeze < 1) {
        ctx.save();
        ctx.globalAlpha *= 1 - squeeze;
        drawFufuEye(ctx, this.art, side, this.eyeTracking.offset, Math.max(pose.eyeClose, squeeze * 0.72),
          pose.eyeSmile, pose.starEyes);
        ctx.restore();
      }
      if (squeeze > 0) {
        ctx.scale(index === 0 ? 1 : -1, 1);
        ctx.globalAlpha *= squeeze;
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
    if (squeeze < 1) {
      ctx.save();
      ctx.globalAlpha *= 1 - squeeze;
      drawFufuMouth(ctx, pose.smile, pose.mouthOpen);
      ctx.restore();
    }
    if (squeeze > 0) {
      ctx.globalAlpha *= squeeze;
      ctx.lineCap = 'round';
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
