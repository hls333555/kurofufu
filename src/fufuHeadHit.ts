export type HeadAlphaMask = { width: number; height: number; bits: number[] };
export type FufuHeadHitRegion = {
  mask: HeadAlphaMask;
  // Maps a point on the unit source square to normalized window coordinates.
  transform: [number, number, number, number, number, number];
};

export function readHeadAlpha(image: HTMLImageElement, source: { x: number; y: number; w: number; h: number }): HeadAlphaMask {
  const { x, y, w: width, h: height } = source;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(image, x, y, width, height, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  const bits = new Array<number>(Math.ceil(width * height / 8)).fill(0);
  for (let i = 0; i < width * height; i++) {
    if (data[i * 4 + 3] !== 0) bits[i >> 3] |= 1 << (i & 7);
  }
  return { width, height, bits };
}

export function hitsFufuHead(region: FufuHeadHitRegion, x: number, y: number): boolean {
  const { transform: [a, b, c, d, e, f], mask } = region;
  const dx = x - e;
  const dy = y - f;
  const determinant = a * d - b * c;
  if (!determinant) return false;
  const u = (d * dx - c * dy) / determinant;
  const v = (a * dy - b * dx) / determinant;
  if (u < 0 || u >= 1 || v < 0 || v >= 1) return false;
  const pixel = Math.floor(v * mask.height) * mask.width + Math.floor(u * mask.width);
  return (mask.bits[pixel >> 3] & (1 << (pixel & 7))) !== 0;
}
