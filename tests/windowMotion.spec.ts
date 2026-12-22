import { expect } from '@playwright/test';
import { calls, emit, test } from './desktopFixture';

const popup = {
  language: 'zh-CN', petWidth: 420,
  threads: [{ id: 'a', title: '整理项目文件', status: 'running' }],
};
const tip = {
  language: 'zh-CN',
  quota: { provider: 'codex', windows: [{ minutes: 300, remaining: 70, resetsAt: 2000000000 }] },
};

for (const page of ['main', 'menu', 'codex-threads', 'agent-quota']) {
  test(`${page} waits for exit, then replays the same entrance on reuse`, async ({ desktop }) => {
    if (page !== 'main') await desktop.goto('/' + page + '.html');
    if (page === 'codex-threads') await emit(desktop, 'kuro-codex-popup', popup);
    if (page === 'agent-quota') await emit(desktop, 'kuro-agent-quota-tip', tip);
    await expect(desktop.locator('body')).toHaveCSS('opacity', '1');
    // The list reaches full opacity 24 ms before it reaches its final size.
    if (page === 'codex-threads') await expect(desktop.locator('body')).toHaveCSS('transform', 'none');
    const durations = await desktop.evaluate(label => {
      const { body } = document;
      window.desktopTest.emit('kuro-window-motion', 12, label);
      const exit = body.getAnimations()[0];
      exit.pause();
      exit.currentTime = Number(exit.effect!.getTiming().duration) / 2;
      const halfway = getComputedStyle(body).opacity;
      const { maskImage, clipPath } = getComputedStyle(body);
      const scale = body.getBoundingClientRect().width / innerWidth;
      exit.finish();
      return [exit.effect!.getTiming().duration, Number(halfway), [maskImage, clipPath], body.inert, scale];
    }, page);
    expect(durations[0]).toBe(120);
    const list = page === 'codex-threads';
    expect(durations[1]).toBeCloseTo(list ? 0.6005 : 0.5, 2);
    expect(durations[2]).toEqual(['none', 'none']);
    expect(durations[4]).toBeCloseTo(list ? .976 : 1, 3);
    expect(durations[3]).toBe(true);
    await expect.poll(() => calls(desktop, 'finish_window_hide')).toEqual([
      { command: 'finish_window_hide', args: { ticket: 12 } },
    ]);
    expect(await desktop.evaluate(label => {
      window.desktopTest.emit('kuro-window-motion', 0, label);
      const animation = document.body.getAnimations()[0];
      const { duration, delay, easing } = animation.effect!.getTiming();
      return [duration, delay, easing, document.body.inert];
    }, page)).toEqual([160, list ? 20 : 0, list ? 'linear' : 'cubic-bezier(0.3, 0.2, 0.7, 0.8)', false]);
    await expect(desktop.locator('body')).toHaveCSS('opacity', '1');
  });
}

test('a newly created menu cannot paint its defaults before the entry script loads', async ({ desktop }) => {
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  await desktop.route('**/src/menuMain.ts*', async route => {
    await blocked;
    await route.continue();
  });
  try {
    await desktop.goto('/menu.html', { waitUntil: 'commit' });
    await desktop.locator('#context-menu').waitFor({ state: 'attached' });
    const first = await desktop.evaluate(() => ({
      opacity: getComputedStyle(document.body).opacity,
      inert: document.body.inert,
    }));
    expect(first).toEqual({ opacity: '0', inert: true });
  } finally {
    release();
  }
  await expect(desktop.locator('#update-hint')).toContainText('1.1.0');
  await expect(desktop.locator('body')).toHaveCSS('opacity', '1');
  await expect(desktop.locator('body')).toHaveJSProperty('inert', false);
});

test('closing auxiliary windows cannot fade or disable the desktop pet', async ({ desktop }) => {
  await expect(desktop.locator('body')).toHaveCSS('opacity', '1');
  for (const label of ['codex-threads', 'menu', 'agent-quota']) {
    const state = await desktop.evaluate(target => {
      window.desktopTest.emit('kuro-window-motion', 31, target);
      const body = document.body;
      return { inert: body.inert, opacity: body.style.opacity, animations: body.getAnimations().length };
    }, label);
    expect(state).toEqual({ inert: false, opacity: '', animations: 0 });
  }
  expect(await calls(desktop, 'finish_window_hide')).toEqual([]);
});

test('an explicit show can arrive before WebKit reports the popup visible', async ({ desktop }) => {
  await desktop.goto('/codex-threads.html');
  const result = await desktop.evaluate(content => {
    const { body } = document;
    const send = window.desktopTest.emit;
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    send('kuro-window-motion', 1);
    send('kuro-codex-popup', content);
    const closed = [body.inert, body.style.opacity, body.getAnimations().length];
    send('kuro-window-motion', 0);
    const entrance = body.getAnimations()[0];
    const opened = [body.inert, body.style.opacity, entrance?.effect?.getTiming().duration];
    Reflect.deleteProperty(document, 'hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    const same = entrance === body.getAnimations()[0];
    send('kuro-window-motion', 2);
    document.dispatchEvent(new Event('visibilitychange'));
    return { closed, opened, same, closing: body.inert };
  }, popup);
  expect(result.closed).toEqual([true, '0', 0]);
  expect(result.opened).toEqual([false, '', 160]);
  expect(result.same).toBe(true);
  expect(result.closing).toBe(true);
});

test('hover prepares only the empty popup once and never expands the list', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-codex-threads', ['a', 'b'].map(id => ({ id, title: id, status: 'running' })));
  const toggle = desktop.locator('.codex-stack-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(await calls(desktop, 'prepare_codex_popup')).toEqual([]);
  await toggle.hover();
  await desktop.mouse.move(0, 0);
  await toggle.hover();
  expect(await calls(desktop, 'prepare_codex_popup')).toEqual([{ command: 'prepare_codex_popup', args: {} }]);
  expect(await calls(desktop, 'set_codex_popup')).toEqual([]);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  expect(await calls(desktop, 'set_codex_popup')).toHaveLength(1);
});

test('the popup fades before scaling from the bottom and stays visible after the last frame', async ({ desktop }) => {
  await desktop.goto('/codex-threads.html');
  const frames = await desktop.evaluate(content => {
    const { body } = document;
    window.desktopTest.emit('kuro-codex-popup', content);
    const entrance = body.getAnimations()[0];
    entrance.pause();
    return [0, 19, 44, 100, 156, 179, 180, 200, 900].map(time => {
      entrance.currentTime = time;
      const style = getComputedStyle(body);
      const rect = body.getBoundingClientRect();
      return { opacity: Number(style.opacity), mask: style.maskImage, clip: style.clipPath,
        bottomGap: innerHeight - rect.bottom, scale: rect.width / innerWidth };
    });
  }, popup);
  for (const frame of frames) {
    expect(frame).toMatchObject({ mask: 'none', clip: 'none' });
    expect(frame.bottomGap).toBeCloseTo(0, 2);
  }
  expect(frames[0].opacity).toBe(0);
  expect(frames[1].opacity).toBe(0);
  expect(frames[2].opacity).toBeGreaterThan(0);
  expect(frames[2].scale).toBeCloseTo(.96, 4);
  expect(frames[3].opacity).toBeCloseTo(.6005, 3);
  expect(frames[3].scale).toBeCloseTo(.976, 3);
  expect(frames[4].scale).toBeLessThan(1);
  for (const frame of frames.slice(4)) expect(frame.opacity).toBeCloseTo(1, 3);
  for (const frame of frames.slice(6)) expect(frame.scale).toBeCloseTo(1, 4);
});

test('popup waits for content, preserves the entrance during updates and reverses an unfinished exit', async ({ desktop }) => {
  await desktop.goto('/codex-threads.html');
  await expect(desktop.locator('body')).toHaveCSS('opacity', '0');
  const result = await desktop.evaluate(content => {
    const send = window.desktopTest.emit;
    const body = document.body;
    send('kuro-window-motion', 0);
    const empty = body.getAnimations().length;
    send('kuro-codex-popup', content);
    const first = body.getAnimations()[0];
    first.pause();
    first.currentTime = 100;
    const hit = document.elementFromPoint(40, 18)?.closest('button')?.dataset.id;
    send('kuro-codex-popup', { ...content, threads: [{ ...content.threads[0], title: '更新标题' }] });
    const same = first === body.getAnimations()[0];
    send('kuro-window-motion', 23);
    const exit = body.getAnimations()[0];
    exit.pause();
    exit.currentTime = 45;
    const before = Number(getComputedStyle(body).opacity);
    const width = body.getBoundingClientRect().width;
    send('kuro-window-motion', 0);
    return { empty, same, hit, before, after: Number(getComputedStyle(body).opacity),
      widthChange: body.getBoundingClientRect().width - width };
  }, popup);
  expect(result.empty).toBe(0);
  expect(result.same).toBe(true);
  expect((await calls(desktop, 'plugin:event|emit_to')).filter(call =>
    call.args.event === 'kuro-codex-popup-opening')).toHaveLength(2);
  expect(result.hit).toBe('a');
  expect(result.after).toBeCloseTo(result.before, 2);
  expect(result.widthChange).toBeCloseTo(0, 2);
  await expect(desktop.locator('body')).toHaveCSS('opacity', '1');
  expect(await calls(desktop, 'finish_window_hide')).toEqual([]);
  await desktop.emulateMedia({ reducedMotion: 'reduce' });
  await emit(desktop, 'kuro-window-motion', 24);
  expect((await calls(desktop, 'finish_window_hide'))[0].args.ticket).toBe(24);
  await emit(desktop, 'kuro-codex-popup', null);
  await emit(desktop, 'kuro-window-motion', 0);
  await expect(desktop.locator('body')).toHaveCSS('opacity', '0');
  await emit(desktop, 'kuro-codex-popup', popup);
  await expect(desktop.locator('body')).toHaveCSS('opacity', '1');
  expect(await desktop.evaluate(() => document.body.getAnimations().length)).toBe(0);
});

test('rear layers wait for a ready popup and crossfade in both directions', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-codex-threads', ['a', 'b', 'c'].map(id => ({
    id, title: id, status: 'running', effort: 'ultra',
  })));
  const root = desktop.locator('#codex-stack');
  const toggle = root.locator('.codex-stack-toggle');
  const opacity = () => root.evaluate(el =>
    ['::before', '::after'].map(layer => Number(getComputedStyle(el, layer).opacity)));
  await expect(root).toHaveCSS('opacity', '1');
  const original = await opacity();
  await toggle.click();
  expect(await opacity()).toEqual(original);
  await emit(desktop, 'kuro-codex-popup-opening', null);
  const sampleLayers = (ms: number) => root.evaluate((el, time) => {
    const transitions = el.getAnimations({ subtree: true }).filter(a =>
      (a.effect as KeyframeEffect).target === el && a instanceof CSSTransition);
    if (transitions.length !== 4) throw new Error('Both rear cards should fade and scale');
    for (const a of transitions) {
      a.pause();
      a.currentTime = time;
    }
    const value = ['::before', '::after'].map(layer => {
      const style = getComputedStyle(el, layer);
      const matrix = new DOMMatrix(style.transform);
      return [Number(style.opacity), matrix.a, matrix.f];
    });
    for (const a of transitions) a.finish();
    return value;
  }, ms);
  const opening = await sampleLayers(40);
  for (const [i, scale] of [.92, .96].entries()) {
    expect(opening[i][0] / original[i]).toBeCloseTo(.6005, 3);
    expect(opening[i][1]).toBeCloseTo(1 - (1 - scale) * .6005, 3);
    expect(opening[i][2]).toBeCloseTo((i ? -3 : -6) * .6005, 2);
  }
  await expect.poll(opacity).toEqual([0, 0]);
  await toggle.click();
  const closing = await sampleLayers(95);
  for (const [i, layer] of closing.entries()) {
    layer.forEach((n, index) => expect(n).toBeCloseTo(opening[i][index], 3));
  }
  await expect.poll(opacity).toEqual(original);
  await toggle.click();
  await toggle.click();
  await emit(desktop, 'kuro-codex-popup-opening', null);
  expect(await opacity()).toEqual(original);
  await toggle.click();
  await emit(desktop, 'kuro-codex-popup-opening', null);
  await expect.poll(opacity).toEqual([0, 0]);
  await expect(root).toHaveCSS('opacity', '1');
  await desktop.emulateMedia({ reducedMotion: 'reduce' });
  await toggle.click();
  expect(await opacity()).toEqual(original);
});

test('round update banners fade without moving, then release their layout', async ({ desktop }) => {
  const banner = desktop.locator('#update-toast');
  await emit(desktop, 'kuro-update-status', { stage: 'available', info: {
    hasUpdate: true, latestVersion: '2.0.0', currentVersion: '1.1.0',
    installKind: 'macos-app', downloadUrl: 'https://example.invalid/package',
  } });
  const entrance = await banner.evaluate(el => {
    const a = el.getAnimations()[0];
    const frames = (a.effect as KeyframeEffect).getKeyframes();
    a.finish();
    return frames.map(frame => [frame.opacity, 'transform' in frame]);
  });
  expect(entrance).toEqual([['0', false], ['1', false]]);
  await expect(banner).toHaveJSProperty('inert', false);
  const exit = await banner.evaluate(el => {
    (el.querySelector('#btn-toast-close') as HTMLButtonElement).click();
    const a = el.getAnimations()[0];
    a.pause();
    a.currentTime = 60;
    return [a.effect!.getTiming().duration, Number(getComputedStyle(el).opacity), el.inert];
  });
  expect(exit[0]).toBe(120);
  expect(exit[1]).toBeCloseTo(0.5, 2);
  expect(exit[2]).toBe(true);
  await banner.evaluate(el => el.getAnimations()[0].finish());
  await expect(banner).toBeHidden();
});
