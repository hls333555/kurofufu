import { PLUG_ARRIVAL } from './updateMotion';
import type { FufuPose } from './fufuMotion';
import type { UpdateFrame } from './updateMotion';
type Point = { x: number; y: number };
type Context = CanvasRenderingContext2D;
const sat = (t: number) => Math.max(0, Math.min(1, t)),
  gate = (t: number) => sat(t) ** 2 * (3 - 2 * sat(t));
const v = (x: number, y: number) => ({ x, y }),
  plus = (a: Point, b: Point, s = 1) => v(a.x + s * b.x, a.y + s * b.y),
  unit = (a: number) => v(Math.cos(a), Math.sin(a));
const mix = (a: Point, b: Point, k: number) => v(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k);
function box(
  c: Context,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string | CanvasGradient,
  stroke?: string,
  lw = 1,
) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fillStyle = fill;
  c.fill();
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = lw;
    c.stroke();
  }
}
// non-uniform cubic, sharing velocity and acceleration at intermediate knots
function curve(keys: number[][]) {
  const n = keys.length,
    x = keys.map((k) => k[0]),
    y = keys.map((k) => k[1]);
  const dt = x.slice(1).map((xi, i) => xi - x[i]);
  const s = dt.map((h, i) => (y[i + 1] - y[i]) / h);
  const d: number[] = [],
    b: number[] = [],
    acc: number[] = [];
  for (let i = 0; i < n; i++) {
    let l = dt[i - 1] || 0,
      r = dt[i] || 0;
    let diag = 2 * (l + r) - l * (d[i - 1] || 0);
    d[i] = r / diag;
    b[i] = (6 * ((s[i] || 0) - (s[i - 1] || 0)) - l * (b[i - 1] || 0)) / diag;
  }
  for (let i = n - 1; i >= 0; --i) acc[i] = b[i] - d[i] * (acc[i + 1] || 0);
  return (t: number) => {
    if (t <= x[0]) return y[0];
    for (let i = 0; i < n - 1; ++i)
      if (t <= x[i + 1]) {
        const z = (t - x[i]) / dt[i],
          a = 1 - z;
        return (
          a * y[i] + z * y[i + 1] + (((a * a * a - a) * acc[i] + (z * z * z - z) * acc[i + 1]) * dt[i] * dt[i]) / 6
        );
      }
    return y[n - 1];
  };
}
const pass = (a: number, b: number, t: number) => {
  const f = sat((t - a) / (b - a));
  return f * f * f * (10 + f * (-15 + 6 * f));
};
const dropX = curve([
  [0.05, 56],
  [0.47, 65],
  [0.93, 45.5],
  [1.156, 52.2],
  [1.26, 51.45],
  [1.334, 48.4],
  [1.49, 38],
  [1.615, 33.4],
  [1.74, 34.25],
  [1.89, 31.25],
  [2.065, 27.8],
  [2.2, 35.9],
  [2.35, 53.7],
  [2.5, 68.6],
  [2.585, 78.4],
  [2.7, 88.15],
  [2.83, 88.15],
  [3.1, 88.15],
]);
const dropY = curve([
  [0.105, -15],
  [0.27, 18],
  [0.48, 119],
  [0.68, 225],
  [0.85, 285],
  [0.94, 290],
  [1.105, 282],
  [1.239, 282.5],
  [1.33, 286],
  [1.515, 307.7],
  [1.69, 326.0],
  [1.749, 328],
  [1.831, 320],
  [1.926, 282.2],
  [2.074, 185.4],
  [2.224, 102.3],
  [2.35, 79.0],
  [2.441, 85.75],
  [2.54, 96.8],
  [2.62, 100.5],
  [2.7, 102.4],
  [2.87, 102.4],
  [3.1, 102.4],
]);
const pitch = curve([
  [0.05, 1.396],
  [0.39, 1.64],
  [0.765, 1.824],
  [1.105, 1.68],
  [1.274, 1.733],
  [1.41, 1.81],
  [1.528, 1.938],
  [1.75, 2.009],
  [1.855, 2.026],
  [1.95, 1.881],
  [2.114, 1.41],
  [2.255, 0.732],
  [2.38, 0.405],
  [2.51, 0.492],
  [2.68, 0.49],
  [3.01, 0.49],
]);
const wave = curve([
  [0.05, 0],
  [0.48, -7],
  [0.93, 4.5],
  [1.29, 1],
  [1.7, -3.5],
  [1.93, 6],
  [2.08, 9.4],
  [2.365, -4.3],
  [2.55, 3.4],
  [2.795, -3.45],
  [3.04, 1.2],
  [3.38, 0],
]);

const gripKeys = [1.26, 1.31, 1.366, 1.44, 1.53, 1.61, 1.66, 1.69];
function heldAt(t: number) {
  return plus(v(dropX(t), dropY(t)), unit(pitch(t)), -49);
}
const wristX = curve([
  [0.672, 149],
  [0.767, 146],
  [0.92, 120],
  [1.041, 90.4],
  [1.14, 69.8],
  [1.21, 61.94],
  ...gripKeys.map((t) => [t, heldAt(t).x]),
  [1.722, 55.35],
  [1.767, 59.4],
  [1.86, 76],
  [2.02, 114],
  [2.174, 138.2],
  [2.328, 146.2],
  [2.53, 145.3],
]);
const wristY = curve([
  [0.672, 289.6],
  [0.767, 286.2],
  [0.92, 263],
  [1.041, 244],
  [1.14, 234.55],
  [1.21, 233.12],
  ...gripKeys.map((t) => [t, heldAt(t).y]),
  [1.722, 283.03],
  [1.767, 283.9],
  [1.86, 281.5],
  [2.018, 282.7],
  [2.193, 288.5],
  [2.334, 290.55],
  [2.51, 292.03],
]);
const pop = curve([
  [1.77, 0],
  [1.88, 0.65],
  [2.044, 1],
  [2.206, 0.3],
  [2.38, 0],
]);
export function updatePose(p: FufuPose, frame: UpdateFrame) {
  const { since, elapsed, exit, closed, finish, failed } = frame;
  // The take starts 1.16s before detection. Keep the original breathing
  // and tail phase through the pull regardless of the app's uptime.
  const clock = elapsed >= 0 ? 5.4 + elapsed : 1.16 + since;
  const t = Math.max(0, elapsed);
  const g = (a: number, b: number) => gate((t - a) / (b - a)),
    beat = (a: number, b: number, c: number, d: number) => g(a, b) - g(c, d);
  const q = (a: number, b: number) => pass(a, b, t),
    soft = (a: number, b: number, c: number, d: number) => q(a, b) - q(c, d);
  const grab = soft(0.665, 1.35, 1.62, 2.39);
  const tug = soft(1.251, 1.81, 1.71, 2.255);
  const inspect = soft(0.267, 0.78, 0.705, 1.33);
  const bow = soft(1.94, 2.653, 2.775, 4.088);
  const endBeat = (a: number, b: number, c: number, d: number) => pass(a, b, finish) - pass(c, d, finish);
  const happy = failed ? 0 : endBeat(0.32, 0.514, 1.16, 1.4);
  const wiggle = failed ? 0 : endBeat(0.32, 0.75, 1.08, 1.67);
  const smileLift = failed ? 0 : endBeat(0.22, 0.645, 1.02, 1.6);
  const puzzled = failed ? endBeat(0, 0.31, 0.87, 1.38) : 0;
  const glance = pass(0.0, 0.24, exit) * (1 - pass(0.45, 1, exit));
  const notice =
    !p.reading &&
    !p.writing &&
    !p.running &&
    !p.sweat &&
    !p.dizzy &&
    !p.errorTrouble &&
    !p.completionLight &&
    !p.quota?.transition &&
    !p.left &&
    !p.right &&
    !p.mouseHeld &&
    !p.happy &&
    !p.annoyed &&
    !p.starEyes &&
    !p.startled &&
    !p.sleep
      ? pass(0.1, 0.82, since) * (1 - pass(1.09, 1.88, since)) * (1 - pass(0.0, 0.7, elapsed)) * (1 - closed)
      : 0;
  // Only the pull and release own the pose. A hanging or connected cable is
  // an independent prop while Fufu types, looks around or reacts to a result.
  if (frame.exclusive) {
    const blink = beat(0.916, 1.017, 1.034, 1.177);
    Object.assign(p, {
      left: null,
      right: null,
      leftPonytail: null,
      rightPonytail: null,
      lookKey: null,
      lookPointer: null,
      reading: undefined,
      writing: undefined,
      running: undefined,
      dizzy: undefined,
      sweat: undefined,
      quota: undefined,
      completionLight: 0,
      errorTrouble: 0,
      errorFace: 0,
      errorLean: 0,
      mouseReach: 0,
      mouseHeld: false,
      shift: (-11 * grab - 4 * tug + 2 * inspect - 3 * bow) / 129,
      tilt: -0.023 * grab - 0.02 * tug + 0.012 * inspect - 0.018 * bow,
      bob: (1.24 * Math.sin(clock * 2.5) + 5.62 * tug - 2.3 * pop(t) + 2.4 * bow) / 129,
      bobAmount: 0,
      leftWag:
        0.045 * Math.sin(3.4 * clock + 1) -
        0.032 * grab -
        0.04 * tug -
        0.039 * bow +
        0.041 * wiggle * Math.sin(12.4 * (finish + 7.3) + 0.4),
      rightWag:
        0.057 * Math.sin(3.4 * clock - 0.8) +
        0.034 * tug +
        0.054 * bow +
        0.052 * wiggle * Math.sin(12.4 * (finish + 7.3) - 1.5),
      eyeClose: Math.max(blink, soft(2.524, 2.691, 2.842, 3.078), happy),
      eyeSmile: happy,
      smile: 0.36 * happy,
      mouthOpen: 0,
      handSway: 0.018 * Math.sin(clock * 3),
      happy: false,
      celebrating: false,
      cover: 0,
      starEyes: 0,
      annoyed: 0,
      startled: 0.45 * puzzled,
      sleep: 0,
    });
  }
  const roll = -0.045 * inspect + 0.035 * grab - 0.052 * tug - 0.084 * bow + 0.053 * notice + 0.09 * puzzled;
  const drop = -1.7 * inspect + 1.1 * grab + 2 * tug + 2 * bow - 2.22 * notice - 0.95 * glance;
  const light = failed ? 0 : q(2.668, 2.882) * (1 - pass(0.04, 0.61, exit));
  return {
    frame,
    t,
    clock,
    g,
    beat,
    bow,
    roll,
    drop,
    notice,
    brace: 0.53 * grab + 0.85 * tug + 0.56 * smileLift,
    light,
    glint: failed ? 0 : soft(2.648, 2.809, 2.807, 3.275),
  };
}
type Motion = ReturnType<typeof updatePose>;
function makeBands() {
  return [
    'M61 180 Q54 160 60 149 C72 125 109 67 126 49 Q132 41 140 43',
    'M538 187 Q551 162 545 150 C537 129 500 63 489 47 Q482 37 472 40',
  ].map((s) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    el.setAttribute('d', s);
    const length = el.getTotalLength();
    return {
      path: new Path2D(s),
      length,
      points: Array.from({ length: 401 }, (_, i) => el.getPointAtLength((length * i) / 400)),
    };
  });
}
let bands: ReturnType<typeof makeBands> | undefined;
export function illuminate(c: Context, m: Motion) {
  const { finish, level: p, verifying } = m.frame;
  const light = m.light * (verifying && finish < 0 ? 0.84 + 0.16 * Math.cos(4 * m.clock) : 1);
  if (!light) return;
  bands ??= makeBands();
  const done = pass(0.27, 0.48, finish) - pass(0.5, 0.99, finish);
  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  for (const { path, length, points } of bands) {
    c.save();
    c.globalAlpha = light * 0.96;
    c.lineWidth = 14;
    c.strokeStyle = '#623854';
    c.stroke(path);
    c.lineWidth = 9.6;
    c.strokeStyle = '#925977';
    c.stroke(path);
    if (p > 0) {
      c.save();
      c.setLineDash([length * p, 2 * length]);
      c.globalAlpha = light * gate(p / 0.02);
      c.lineWidth = 14.3;
      c.strokeStyle = '#288c92';
      c.stroke(path);
      c.shadowBlur = 13 + done * 10;
      c.shadowColor = '#29ffff';
      c.lineWidth = 11.5;
      c.strokeStyle = '#4df1df';
      c.stroke(path);
      c.shadowBlur = 5;
      c.lineWidth = 4.8 + 1.8 * done;
      c.strokeStyle = '#defff8';
      c.stroke(path);
      c.restore();
      if (p < 1) {
        const z = p * 400,
          i = Math.min(399, Math.floor(z));
        let head = mix(points[i], points[i + 1], z - i);
        c.globalAlpha = light * 0.94 * gate(p / 0.02) * gate((1 - p) / 0.023);
        c.fillStyle = '#eaffff';
        c.shadowColor = '#32ffe3';
        c.shadowBlur = 12;
        c.beginPath();
        c.arc(head.x, head.y, 6.75, 0, 2 * Math.PI);
        c.fill();
      }
    }
    c.restore();
  }
  c.restore();
}
// Authored in the 65-key desk coordinates. Offset the entire cable and grip
// together for the 108-key desk, then follow the animated hair clip.
export function wire(m: Motion, anchor: Point, angle: number, offset: Point, origin?: Point) {
  const top = origin?.y ?? 0;
  // At the reference scale the wire emerges 41 art units from the desk
  // edge. At larger sizes the unscaled card ends farther in. Move only
  // the upper bend, leaving the hanging connector and hand in rig space.
  const lead = Math.max(0, (origin?.x ?? 0) - offset.x - 41);
  const edge = top - offset.y;
  const { t, g, beat, light, clock } = m;
  const port = plus(anchor, offset, -1);
  const lock = 0.592 + angle,
    dir = unit(lock);
  const swing = Math.sin((t - 0.29) * 5.45) * Math.exp(-Math.max(0, t - 0.78) * 1.82);

  const at = plus(port, dir, -10.2);

  // Blend into the live moving attachment in clip coordinates, without an extra stop.
  const follow = pass(2.286, 2.69, t),
    aperture = pass(2.55, 2.722, t);
  const dest = v(dropX(t) + (at.x - 88.15) * follow, dropY(t) + (at.y - 102.4) * follow);
  const pos = mix(dest, at, aperture);
  let orient = pitch(t) + (lock - 0.49) * pass(2.28, 2.66, t);
  orient += (lock - orient) * aperture;
  const { elapsed, exit, since, closed, failed } = m.frame;
  const born = pass(0.12, PLUG_ARRIVAL, since),
    rebound = beatTime(0.68, 1.01, 1.01, 1.37);
  function beatTime(a: number, b: number, c: number, d: number) {
    return pass(a, b, since) - pass(c, d, since);
  }
  const hiddenY = Math.min(-32, edge - 32);
  const entryY = Math.min(-20, edge - 20);
  const hang = v(
    52 +
      6 * Math.sin(4.5 * since - 0.9) * Math.exp(-Math.max(0, since - 0.85) * 1.63) +
      2.1 * Math.sin(2.45 * since),
    entryY + (123 - entryY) * born + 9 * rebound + 1.8 * Math.sin(since * 2.5),
  );
  const hangAngle =
    1.17 +
    0.18 * Math.sin(4.5 * since) * Math.exp(-Math.max(0, since - 0.82) * 1.64) +
    0.044 * Math.sin(2.45 * since);
  const fall = pass(0.1, 0.89, elapsed);

  const base = mix(hang, v(46.4, 290), fall);
  base.x -= 5.6 * Math.sin(fall * Math.PI);
  let tip = mix(base, pos, pass(0.66, 1.05, elapsed));
  orient = hangAngle + (orient - hangAngle) * fall;
  const detach = pass(0, 0.265, exit),
    windUp = pass(0.17, 1.04, exit);
  if (exit > 0) {
    const freed = plus(at, dir, -23 * detach);
    tip = mix(freed, v(43, hiddenY), windUp);
    tip.x -= 13.3 * Math.sin(Math.PI * windUp);
    orient += 0.91 * pass(0.19, 0.765, exit) + 0.24 * Math.sin(6.1 * windUp);
  } else if (closed > 0) {
    tip = mix(tip, v(49, hiddenY), closed);
    orient += 0.27 * closed;
  }
  // Let the connector enter and leave through the same point as the line.
  // Never shift the socket, even when the head tilts up to a tall card.
  if (born < 1 || exit > 0 || closed > 0) {
    const leading = 1 - pass(edge, Math.min(edge + 82, 114), tip.y);
    tip.x += lead * leading * (exit > 0 ? pass(0, 0.45, windUp) : 1);
  }
  const pinLamp = pass(0.44, 1.0, since) * (1 - pass(0, 0.34, elapsed)) * (1 - closed);

  const axis = unit(orient);
  const root = plus(tip, axis, -22);
  const pinch = plus(tip, axis, -49);
  const grip = (home: Point) => {
    if (!m.frame.exclusive) return home;
    const ramp = pass(0.53, 0.771, t) - pass(2.296, 2.525, t);
    const free = mix(home, plus(v(wristX(t), wristY(t)), offset), ramp);
    const grasp = pass(1.26, 1.34, t) - pass(1.61, 1.69, t);
    return mix(free, plus(pinch, offset), grasp);
  };
  const focus = g(0.21, 0.6) * (1 - g(3.06, 3.65));
  let gaze = v(
    -0.217 * focus,
    focus * (-0.128 + 0.276 * g(0.36, 0.94) - 0.292 * g(1.821, 2.323) + 0.025 * beat(2.274, 2.459, 2.459, 2.798)),
  );
  const noticeGaze = m.notice;
  const tracking = pass(-0.01, 0.21, elapsed) * (1 - pass(0.68, 1.18, elapsed));
  const looking = pass(0.025, 0.25, exit) * (1 - pass(0.54, 1.14, exit));
  gaze = mix(v(-0.201 * noticeGaze, -0.102 * noticeGaze), gaze, pass(0, 0.57, elapsed));
  gaze = mix(gaze, v(-0.196, -0.1 + 0.238 * fall), tracking);
  gaze = mix(gaze, v(-0.111, -0.134), looking);
  function line(c: Context) {
    if (root.y < top - offset.y - 3) return;
    const ln = new Path2D();
    const lag = beat(1.78, 2.16, 2.16, 2.76);
    const loose = 5.6 * Math.sin((t - 2.64) * 9) * Math.exp(-Math.max(0, t - 2.66) * 2.65) * g(2.65, 2.82);
    const adapt = pass(0, 14, lead);
    const x0 = 48 + 3 * pass(0.05, 1.4, elapsed) + lead - 7 * adapt,
      y0 = Math.min(-26, edge - 3) * (1 - adapt) + (edge - 3) * adapt,
      span = root.y - y0;
    const sway =
      6.8 * swing * (1 - g(1.06, 1.83)) - 6 * lag - loose - 4 * m.bow + 1.25 * Math.sin(3 * clock) * light;

    ln.moveTo(x0, y0);

    // Maintain a tangent through the grasp point, then release into a traveling bend.
    const hold = pass(0.81, 1.25, t) - pass(1.689, 1.895, t);
    const swayX = wave(t);
    const handle = 28 * Math.tanh((0.35 * span) / 28);
    const a = v(x0 + 0.7 * swayX + 0.36 * sway, y0 + span * 0.31);
    const b = plus(root, axis, -handle);
    b.x += swayX * 0.31;
    const q = 0.785;
    const s1 = mix(v(x0, y0), a, q),
      s2 = mix(a, b, q),
      s3 = mix(b, root, q);
    const d1 = mix(s1, s2, q),
      d2 = mix(s2, s3, q);
    const join = mix(mix(d1, d2, q), pinch, hold);
    const up = mix(d1, v(pinch.x + 3.2, pinch.y - 44), hold);
    const down = mix(d2, v(pinch.x - 0.7, pinch.y + 9), hold);
    const tail = mix(s3, plus(root, axis, -9), hold);
    ln.bezierCurveTo(s1.x, s1.y, up.x, up.y, join.x, join.y);
    ln.bezierCurveTo(down.x, down.y, tail.x, tail.y, root.x, root.y);

    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';
    const stroke = (w: number, s: string) => {
      c.lineWidth = w;
      c.strokeStyle = s;
      c.stroke(ln);
    };
    c.shadowColor = '#0005';
    c.shadowBlur = 7;
    c.shadowOffsetY = 3;
    stroke(6.7, '#171c29');
    c.shadowBlur = 0;
    c.shadowOffsetY = 0;
    c.shadowColor = 'transparent';
    stroke(4.8, '#495868');
    stroke(2.1, '#263849');
    c.save();
    c.translate(-0.94, -0.44);
    stroke(0.77, '#92abba99');
    c.restore();
    if (light > 0) {
      c.globalAlpha = light;
      c.shadowColor = '#29ffee';
      c.shadowBlur = 8;
      stroke(1.55, '#37b7bd');
      c.setLineDash([8, 26]);
      c.lineDashOffset = -(clock - 2.7) * 83;
      stroke(1.95, '#adfff7');
    }
    c.restore();
  }
  function rib(c: Context) {
    c.save();
    c.translate(tip.x, tip.y);
    c.rotate(orient);
    const graphite = c.createLinearGradient(0, -3.8, 0, 3.8);
    graphite.addColorStop(0, '#3b4357');
    graphite.addColorStop(0.42, '#717d92');
    graphite.addColorStop(1, '#333b4e');
    box(c, -24, -3.65, 11, 7.3, 1.9, graphite, '#1b2130', 1.25);
    for (let i = 0; i < 3; i++) box(c, -22.57 + i * 2.28, -3.51, 1, 7.02, 0.46, '#232838');
    c.restore();
  }
  function plug(c: Context) {
    c.save();
    c.translate(tip.x, tip.y);
    c.rotate(orient);
    c.shadowColor = '#10152277';
    c.shadowBlur = 3.5;
    c.shadowOffsetY = 1.4;
    const grad = (h: number, arr: string[]) => {
      const y = Math.sin(orient),
        x = Math.cos(orient);
      let g = c.createLinearGradient(-h * y, -h * x, h * y, h * x);
      arr.forEach((s, i) => g.addColorStop(i / (arr.length - 1), s));
      return g;
    };
    const ink = '#1e2230',
      graphite = grad(11, ['#818fa5', '#59667b', '#42495d', '#2c3041', '#26293b']);
    const chrome = grad(6, ['#a5bdc5', '#eaf7f7', '#9eb9ca', '#5e7083']);
    const band = (x: number, y: number, w: number, h: number) => {
      c.save();
      c.shadowColor = failed ? '#ff7c24' : '#45fbf4';
      const glow = pinLamp * (0.53 + 0.47 * Math.cos(4.32 * since));
      c.shadowBlur = failed ? 12 : 2 + 10 * light + 14 * glow;
      box(
        c,
        x,
        y,
        w,
        h,
        1,
        failed
          ? '#ff982e'
          : glow > 0
            ? `rgb(${104 + 100 * glow},${199 + 56 * glow},${199 + 51 * glow})`
            : `rgb(${104 + 77 * light},${199 + 56 * light},${199 + 49 * light})`,
      );
      c.restore();
    };
    c.shadowColor = 'transparent';
    {
      box(c, -16, -11.2, 15.8, 22.4, 6.2, graphite, ink, 1.56);
      box(c, -6.7, -11.36, 7.7, 22.72, 3.5, '#293749', ink, 1.1);
      box(c, -1.9, -9.8, 2.2, 19.6, 1.1, chrome);
      band(-5.55, -10, 2.33, 20);
      c.save();
      c.translate(-10.7, -0.25);
      c.rotate(-0.55);
      c.fillStyle = '#e6f6f5';
      c.scale(0.91, 1.04);
      c.fill(new Path2D('M.05 -4.6 L-3.15 .7 L-.5 .7 L-1.23 4.7 L3.04 -.8 L.52 -.8 L1.62 -4.6Z'));
      c.restore();
    }
    c.restore();
  }
  function spark(c: Context) {
    if (m.glint <= 0) return;
    const s = g(2.68, 3.19);
    c.save();
    c.translate(at.x, at.y);
    c.globalAlpha = m.glint;
    for (const [dx, dy, r] of [
      [-12, 10, 5.9],
      [10, -12, 4.2],
      [-5, 16, 2.5],
    ]) {
      c.save();
      c.translate(dx * (0.61 + 0.68 * s), dy * (0.61 + 0.68 * s));
      c.scale(r * m.glint, r * m.glint);
      c.fillStyle = '#ecfffb';
      c.shadowColor = '#5dffff';
      c.shadowBlur = 6;
      c.fill(new Path2D('M0 -1 Q.1 -.10 .8 0 Q.1 .1 0 1 Q-.1 .1 -.8 0 Q-.1 -.10 0 -1Z'));
      c.restore();
    }
    c.restore();
  }
  function draw(c: Context, viewport: DOMMatrix, part: 'wire' | 'plug' | 'spark') {
    c.save();
    c.setTransform(viewport);
    // Keep all three cable passes below the actual occupied card area,
    // including the gap above a native list window.
    c.beginPath();
    c.rect(0, top, 540, 500 - top);
    c.clip();
    c.translate(offset.x, offset.y);
    if (part === 'wire') {
      line(c);
      rib(c);
    } else if (part === 'plug') plug(c);
    else spark(c);
    c.restore();
  }
  return { draw, gaze, grip };
}
