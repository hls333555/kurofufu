type Point = { x: number; y: number };
type Curve = readonly [number, number, number, number, number, number];

// Coordinates traced from the left and right contact poses in the reference sheet.
const profiles = [
  {
    root: { x: 161, y: 96 }, tip: { x: 207, y: 403 }, outer: 61,
    start: { x: 172, y: 77 },
    outline: [
      [139, 76, 111, 117, 89, 153],
      [69, 192, 56, 247, 64, 291],
      [71, 331, 89, 350, 124, 370],
      [142, 381, 168, 393, 181, 399],
      [195, 405, 189, 392, 184, 385],
      [192, 393, 198, 403, 207, 403],
      [223, 403, 224, 385, 215, 371],
      [207, 354, 181, 332, 165, 310],
      [147, 282, 138, 244, 141, 209],
      [140, 171, 149, 131, 168, 108],
      [181, 96, 184, 81, 172, 77],
    ] satisfies readonly Curve[],
    spine: [161, 127, 109, 103, 111, 139, 175, 207],
  },
  {
    root: { x: 869, y: 108 }, tip: { x: 769, y: 407 }, outer: 934,
    start: { x: 861, y: 91 },
    outline: [
      [885, 92, 908, 135, 917, 175],
      [923, 202, 935, 236, 932, 272],
      [929, 310, 913, 334, 889, 355],
      [868, 375, 832, 390, 800, 403],
      [785, 410, 786, 402, 790, 395],
      [782, 402, 775, 408, 769, 407],
      [759, 410, 754, 402, 763, 386],
      [779, 360, 809, 342, 828, 315],
      [851, 286, 868, 254, 874, 219],
      [881, 186, 876, 150, 862, 126],
      [851, 109, 850, 91, 861, 91],
    ] satisfies readonly Curve[],
    spine: [869, 884, 895, 899, 882, 853, 812, 769],
  },
] as const;

const unit = (n: number) => Math.max(0, Math.min(n, 1));

export function fufuHairMorph(reach: number): number {
  return reach * reach * (3 - 2 * reach);
}

export function fufuPonytailProfile(side: -1 | 1) {
  return profiles[side < 0 ? 0 : 1];
}

export function fufuPonytail(side: -1 | 1, root: Point, tip: Point, edge: number, flex: number, reach = 1) {
  const profile = fufuPonytailProfile(side);
  const sourceX = profile.tip.x - profile.root.x;
  const sourceY = profile.tip.y - profile.root.y;
  const dx = tip.x - root.x;
  const dy = tip.y - root.y;
  const chordSquared = sourceX * sourceX + sourceY * sourceY;
  // Register both anchors with one rotation and scale, preserving the full striking silhouette.
  const cosine = (dx * sourceX + dy * sourceY) / chordSquared;
  const sine = (dy * sourceX - dx * sourceY) / chordSquared;
  const uprightScale = dy / sourceY;
  const available = (edge - root.x) * side;
  const width = Math.max(0, Math.min(uprightScale, available / Math.abs(profile.outer - profile.root.x)));
  const blend = fufuHairMorph(reach);
  const strikingX = (x: number, y: number) => (x - profile.root.x) * cosine - (y - profile.root.y) * sine;
  let outer = strikingX(profile.start.x, profile.start.y) * side;
  for (const [ax, ay, bx, by, x, y] of profile.outline) {
    outer = Math.max(outer, side * strikingX(ax, ay), side * strikingX(bx, by), side * strikingX(x, y));
  }
  const limit = Math.max(dx * side, available - Math.abs(dy) * 0.025);
  const hinge = dx * side + Math.max(0, limit - dx * side) * 0.46;
  const overflow = Math.max(0, outer - limit);
  const swing = Math.min(available * 0.35, dy * 0.19);
  const map = (x: number, y: number): Point => {
    const u = unit((y - profile.root.y) / sourceY);
    const station = u * (profile.spine.length - 1);
    const i = Math.min(profile.spine.length - 2, Math.floor(station));
    const baseline = profile.spine[i] + (profile.spine[i + 1] - profile.spine[i]) * (station - i);
    const hangingX = (x - baseline) * width + dx * u + side * swing * Math.sin(Math.PI * u);
    const hangingY = (y - profile.root.y) * uprightScale;
    const bentX = strikingX(x, y);
    const beyond = Math.max(0, bentX * side - hinge);
    const compression = overflow * unit(beyond / Math.max(0.00001, outer - hinge));
    const elastic = Math.sin(Math.PI * unit((u - 0.12) / 0.70)) * flex * dy * 0.018;
    const contactX = bentX + side * (elastic - compression);
    const contactY = (x - profile.root.x) * sine + (y - profile.root.y) * cosine;
    return {
      x: root.x + hangingX + (contactX - hangingX) * blend,
      y: root.y + hangingY + (contactY - hangingY) * blend,
    };
  };
  return { profile, map };
}
