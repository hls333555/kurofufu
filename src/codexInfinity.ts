// Two circular ends with a shallow diagonal crossing, 30 × 13.5 including the stroke.
const LOOP = 'M17 17 C14 14 12 11.25 8.75 11.25 a5.75 5.75 0 0 0 0 11.5'
  + ' C12 22.75 14 20 17 17 S22 11.25 25.25 11.25 a5.75 5.75 0 0 1 0 11.5'
  + ' C22 22.75 20 20 17 17 Z';
const FAST_COLORS = ['#739efa', '#a5c8ff', '#d28bff'];
let nextGradientId = 0;

// Each row owns its paint server so removing another row can't break the gradient.
function addFastGradient(icon: SVGSVGElement): void {
  const svg = 'http://www.w3.org/2000/svg';
  const gradient = document.createElementNS(svg, 'linearGradient');
  gradient.id = `codex-loop-${nextGradientId++}`;
  for (const [i, color] of FAST_COLORS.entries()) {
    const stop = document.createElementNS(svg, 'stop');
    stop.setAttribute('offset', (i + 1) * 25 + '%');
    stop.setAttribute('stop-color', color);
    gradient.append(stop);
  }
  icon.prepend(gradient);
  icon.style.setProperty('--loop-gradient', `url(#${gradient.id})`);
}

// Translate one cell at a time on the compositor. Using separate axes keeps
// the number of keyframes proportional to columns + rows, not columns × rows.
function cellSteps(axis: 'X' | 'Y', cells: number): string {
  let frames = '';
  for (let i = 0; i < cells; ++i) {
    // A narrow jump between adjacent holds avoids interpolating through other cells.
    const start = 100 * i / cells;
    const end = i === cells - 1 ? 100 : 100 * (i + 1) / cells - .00001;
    frames += `${start.toFixed(6)}%,${end.toFixed(6)}%{transform:translate${axis}(${-17 * i}px)}`;
  }
  return frames;
}

// Sample the original 50% → 0 → 100% → 50% opacity keyframes. Each leg uses
// CSS ease-in-out, cubic-bezier(.42, 0, .58, 1). Only evaluated at atlas creation.
function reverseOpacity(phase: number): number {
  const x = phase < .25 ? phase * 4 : phase < .75 ? (phase - .25) * 2 : (phase - .75) * 4;
  let u = x;
  for (let i = 0; i < 4; i++) {
    const error = u * (1.26 + u * (-.78 + .52 * u)) - x;
    u -= error / (1.26 - 1.56 * u * (1 - u));
  }
  const eased = u * u * (3 - 2 * u);
  return phase < .25 ? .5 * (1 - eased) : phase < .75 ? eased : 1 - .5 * eased;
}

// The underlying SVG keeps the original outline and glow, including during
// load and reduced motion. Cache one light map per mode and webview.
const ready = new Set<boolean>();
function prepareLoop(fast: boolean): void {
  if (ready.has(fast)) return;
  const count = fast ? 224 : 336; // 120 samples/s in both modes
  const columns = 16;
  const rows = count / columns;
  const name = fast ? 'codex-fast-infinity' : 'codex-infinity';
  const stops = FAST_COLORS.map((color, i) => `<stop offset="${(i + 1) * 25}%" stop-color="${color}"/>`).join('');
  let atlas = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
    viewBox="0 0 ${columns * 34} ${rows * 34}" fill="none" stroke-width="2" stroke-linejoin="round">
    <defs><path id="p" d="${LOOP}" pathLength="100"/><linearGradient id="g">${stops}</linearGradient></defs>`;
  for (let i = 0; i < count; ++i) {
    const t = i / count;
    atlas += `<g transform="translate(${i % columns * 34} ${Math.floor(i / columns) * 34})">`;
    if (fast) {
      const alpha = reverseOpacity(t);
      atlas += `<use xlink:href="#p" transform="translate(34 0) scale(-1 1)" stroke="url(#g)" opacity="${alpha.toFixed(4)}"/>`;
    }
    atlas += `<use xlink:href="#p" stroke="${fast ? '#e1f2ff' : 'white'}" stroke-dasharray="12 88" stroke-dashoffset="${(-100 * t).toFixed(5)}"/></g>`;
  }
  // Both axes start half a sample ahead to select the nearest frame.
  const style = document.createElement('style');
  const selector = fast ? '[data-fast]' : ':not([data-fast])';
  const track = `.codex-stack-thread[data-effort="persistent"]${selector} .codex-loop-track`;
  style.textContent = `@media (prefers-reduced-motion: no-preference) {
    @keyframes ${name} { ${cellSteps('Y', rows)} }
    @keyframes ${name}-row { ${cellSteps('X', columns)} }
    ${track} {
      height:${17 * rows}px;
      animation:${name} calc(${count}s / 120) linear calc(-1s / 240) infinite;
    }
    ${track}::before {
      width:${17 * columns}px;
      background-image:url("data:image/svg+xml;base64,${btoa(atlas + '</svg>')}");
      animation:${name}-row calc(${columns}s / 120) linear calc(-1s / 240) infinite;
    }
  }`;
  document.head.append(style);
  ready.add(fast);
}

function createInfinity(mode: HTMLElement): SVGSVGElement {
  const svg = 'http://www.w3.org/2000/svg';
  const infinity = document.createElementNS(svg, 'svg');
  infinity.setAttribute('viewBox', '0 0 34 34');
  infinity.setAttribute('aria-hidden', 'true');
  const loop = document.createElementNS(svg, 'path');
  loop.setAttribute('d', LOOP);
  infinity.append(loop);
  const light = document.createElement('span');
  light.className = 'codex-loop-light';
  light.setAttribute('aria-hidden', 'true');
  const track = document.createElement('span');
  track.className = 'codex-loop-track';
  light.append(track);
  mode.prepend(infinity, light);
  return infinity;
}

export function prepareInfinity(mode: HTMLElement, fast: boolean): void {
  const icon = mode.querySelector('svg') ?? createInfinity(mode);
  if (fast && !icon.querySelector('linearGradient')) addFastGradient(icon);
  prepareLoop(fast);
}
