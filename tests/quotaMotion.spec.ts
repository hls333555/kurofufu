import { expect, type Page } from '@playwright/test';
import { FufuMotion, type FufuButton } from '../src/fufuMotion';
import { QuotaMotion, type QuotaContext } from '../src/quotaMotion';
import { calls, emit, pose, test } from './desktopFixture';

function sample(five: number | null, week: number | null, epoch = 1) {
  const windows = [];
  if (five !== null) windows.push({ minutes: 300, remaining: five, resetsAt: 4_000_000_000 });
  if (week !== null) windows.push({ minutes: 10080, remaining: week, resetsAt: 4_000_000_000 });
  return { provider: 'codex', epoch, windows };
}

test('low quota suppresses fast typing joy and tail acceleration without losing real taps', () => {
  const motion = new QuotaMotion();
  const context: QuotaContext = { motion, manual: true, reaction: undefined, task: false };
  const fufu = new FufuMotion();
  const custom = new Set<string>();
  const held = new Set<FufuButton>();
  let now = 0;
  const frame = () => {
    now += 20;
    return fufu.update(.02, now, 0, held, false, undefined, 0, 0, 1, context);
  };
  // Ten keys per second triggers joy, below the separate angry key-mashing threshold.
  const type = (count: number) => Array.from({ length: count }, () => {
    fufu.keyDown(65, 'a', -.4, now, 'smart', custom, false);
    frame();
    frame();
    frame();
    const down = frame();
    fufu.keyUp(65, now);
    frame();
    return down;
  });
  motion.receive(sample(80, 21));
  expect(type(55).at(-1)?.celebrating).toBe(true);
  motion.receive(sample(80, 20));
  const tired = type(55).slice(10);
  for (const p of tired) {
    expect(p).toMatchObject({ celebrating: false, left: { id: 'a' },
      quota: { fatigue: 1, alarm: 1, hair: 1 } });
    expect(p.eyeSmile).toBeLessThan(.01);
    expect(p.mouthOpen).toBeLessThan(.01);
    expect(Math.abs(p.rightWag)).toBeLessThanOrEqual(.039);
  }
  const crossings = tired.slice(1).filter((p, i) => p.leftWag * tired[i].leftWag < 0);
  expect(crossings.length).toBeLessThanOrEqual(3);
  expect(fufu.keyDown(13, 'enter', .8, now, 'smart', custom, false)).toBe('rightPonytail');
  fufu.keyUp(13, now);
  // Clearing the warning must not replay the suppressed keystrokes.
  motion.receive(null);
  for (let i = 0; i < 150; i++) expect(frame().eyeSmile).toBeLessThan(.01);
  expect(type(55).at(-1)?.celebrating).toBe(true);

  motion.receive(sample(12, 90));
  expect(type(50).at(-1)).toMatchObject({ celebrating: false, quota: { fatigue: 1, hair: 1 } });
});

test('quota edges require fresh readings for all depleted periods, including after gaps', () => {
  const motion = new QuotaMotion();
  const context: QuotaContext = { motion, manual: false, reaction: undefined, task: false };
  const frame = (now: number) => motion.frame(now, context, 0, 0, false, 0);
  motion.receive(sample(20.1, 30));
  expect(frame(0)).toBeUndefined();
  motion.receive(sample(20, 30));
  expect(frame(100)?.transition).toBe('low');
  motion.receive(sample(19, 5));
  expect(frame(600)?.elapsed).toBe(.5);
  motion.receive(sample(null, null));
  motion.receive(sample(null, 100));
  expect(frame(5000)).toMatchObject({ fatigue: 1, battery: 0 });
  motion.receive(sample(21, 100));
  expect(frame(6000)?.transition).toBe('refill');
  expect(frame(7100)).toMatchObject({ cheer: 1, rebound: 1 });
  expect(frame(8800)).toBeUndefined();
  motion.receive(sample(null, 10, 2));
  expect(frame(9000)).toMatchObject({ fatigue: 1, battery: 0 });
  motion.receive(sample(null, null, 3));
  expect(frame(9100)).toBeUndefined();
  motion.receive(sample(98, null, 3));
  expect(frame(9200)).toBeUndefined();
});

test('a pending result and a deferred battery never blank the low quota face', () => {
  const motion = new QuotaMotion();
  const context: QuotaContext = { motion, reaction: 'result', manual: false, task: false };
  motion.receive(sample(22, 60));
  motion.receive(sample(20, 60));
  expect(motion.frame(0, context, 0, 0, false, 0)).toMatchObject({ fatigue: 1, hair: 1, alarm: 1, battery: 0 });
  expect(motion.frame(500, context, 0, 0, false, 1)).toMatchObject({ fatigue: 0, hair: 0 });
  expect(motion.frame(2900, context, 0, 0, false, .15)).toMatchObject({ fatigue: .85, hair: .85 });
  context.reaction = undefined;
  motion.frame(3100, context, 0, 0, false, 0);
  expect(motion.frame(3450, context, 0, 0, false, 0)).toMatchObject({ fatigue: 1, hair: 1, alarm: 1, battery: 1 });
  motion.receive(sample(90, 60));
  motion.frame(4000, context, 0, 1, false, 0);
  expect(motion.frame(4400, context, 0, 0, false, 0)).toMatchObject({ fatigue: 0, alarm: 0, hair: 0 });
  expect(motion.frame(5500, context, 0, 0, false, 0)).toMatchObject({ cheer: 1, rebound: 1 });
});

test('low quota halves the rate and amplitude of mash anger only', () => {
  const sampleWag = (kind: 'typing' | 'wake', remaining: number) => {
    const motion = new QuotaMotion();
    const context: QuotaContext = { motion, reaction: undefined, manual: false, task: false };
    motion.receive(sample(null, remaining));
    const fufu = new FufuMotion();
    fufu.showGrumpy(0, kind);
    const frames = Array.from({ length: 126 }, (_, i) =>
      fufu.update(.02, i * 20, 0, new Set(), false, undefined, 0, 0, 1, context));
    expect(frames[40].annoyed).toBe(1);
    expect(frames.at(-1)?.annoyed).toBe(0);
    const peak = frames.slice(18, 88).map(p => p.leftWag);
    const crossings = peak.flatMap((v, i) => v * peak[i - 1] < 0 ? [i] : []);
    const halfPeriod = (crossings.at(-1)! - crossings[0]) / (crossings.length - 1);
    return { span: Math.max(...peak) - Math.min(...peak), halfPeriod };
  };
  const normal = sampleWag('typing', 21);
  const tired = sampleWag('typing', 20);
  expect(tired.span / normal.span).toBeCloseTo(.5, 1);
  expect(tired.halfPeriod / normal.halfPeriod).toBeCloseTo(2, 1);
  expect(sampleWag('wake', 20)).toEqual(sampleWag('wake', 21));
});

test('low quota returns as anger fades, including after a startled wake-up', () => {
  const motion = new QuotaMotion();
  const context: QuotaContext = { motion, reaction: undefined, manual: false, task: false };
  motion.receive(sample(20, 60));
  for (const kind of ['wake', 'typing'] as const) {
    const fufu = new FufuMotion();
    const frame = (now: number) => fufu.update(.02, now, 0, new Set(), false, undefined, 0, 0, 1, context);
    fufu.showGrumpy(0, kind);
    if (kind === 'wake') expect(frame(330).quota?.fatigue).toBe(0);
    expect(frame(500).quota?.fatigue).toBe(0);
    const fading = frame(2070);
    expect(fading.annoyed).toBeCloseTo(.5);
    expect(fading.quota!.fatigue).toBeGreaterThan(.4);
    expect(frame(2380).quota).toMatchObject({ fatigue: 1, hair: 1, alarm: 1 });
  }
});

test('quota gestures wait for higher priorities, discard stale edges and never resume after interruption', () => {
  const motion = new QuotaMotion();
  const context: QuotaContext = { motion, manual: false, reaction: undefined, task: false };
  const frame = (t: number, reaction?: QuotaContext['reaction'], expressive = false) =>
    motion.frame(t, { ...context, reaction }, 0, Number(expressive), false, reaction ? 1 : 0);
  motion.receive(sample(null, 21));
  motion.receive(sample(null, 20));
  expect(frame(0, 'sweat')).toMatchObject({ alarm: 1, hair: 1, fatigue: 0, battery: 0 });
  expect(frame(100, 'dizzy')).toMatchObject({ hair: 0, fatigue: 0, battery: 0 });
  motion.receive(sample(null, 80));
  expect(frame(200)).toBeUndefined();
  motion.receive(sample(null, 15));
  frame(250);
  expect(frame(800)?.battery).toBe(1);
  expect(frame(900, 'result')).toMatchObject({ alarm: 1, fatigue: 0, hair: 0, battery: 0 });
  expect(frame(1100, undefined, true)).toMatchObject({ fatigue: 0, hair: 0, battery: 0 });
  expect(frame(1200)).toMatchObject({ fatigue: 1, battery: 0 });
  motion.receive(sample(null, 99));
  frame(1500);
  expect(frame(2500)?.rebound).toBe(1);
  motion.input(2600);
  expect(frame(2600)).toBeUndefined();
  expect(frame(3500)).toBeUndefined();
});

async function enable(page: Page, initial: ReturnType<typeof sample>, visible = true) {
  await page.evaluate(({ initial, visible }) => {
    window.desktopTest.quota = initial;
    window.desktopTest.patchSettings({ companionEnabled: true, allowCodexQuotaHttp: true, showAgentSessions: visible });
  }, { initial, visible });
}

async function update(page: Page, next: ReturnType<typeof sample>, untilPoll = 10_000) {
  await page.evaluate(data => { window.desktopTest.quota = data; }, next);
  await page.clock.fastForward(untilPoll);
}

test('low weekly quota ignores sweeps until a new gesture after recovery', async ({ desktop }) => {
  await enable(desktop, sample(80, 16));
  // Move just before the next quota poll, then finish the gesture after it.
  await desktop.clock.fastForward(8300);
  async function sweep(start: number, end: number) {
    for (let step = start; step < end; step++) {
      await emit(desktop, 'kuro-cursor', {
        relX: .48 + Math.cos(step * Math.PI / 7) * .49, relY: .12, overFufu: false,
      });
      await desktop.clock.runFor(40);
    }
  }
  await sweep(0, 41);
  expect((await pose(desktop)).dizzy).toBeUndefined();
  await update(desktop, sample(80, 85), 60);
  await sweep(41, 50);
  expect((await pose(desktop)).dizzy).toBeUndefined();
  await desktop.clock.runFor(720);
  expect((await pose(desktop)).quota).toMatchObject({ transition: 'refill', cheer: 1 });
  await desktop.clock.runFor(1800);
  await sweep(0, 43);
  await desktop.clock.runFor(195);
  expect((await pose(desktop)).dizzy).toMatchObject({ expression: 1, strength: 0 });
});

test('quota cache without a deadline fails closed and the 20 percent edge is unambiguous', async ({ desktop }) => {
  await enable(desktop, sample(20.04, 20));
  const bar = desktop.locator('.agent-quota');
  await expect(bar).toHaveAccessibleName(/5 小时 >20%.*每周 20%/);
  await expect(bar.locator('[data-low]')).toHaveCount(1);
  await expect(bar.locator('[data-low]')).toHaveAttribute('data-minutes', '10080');
  await desktop.evaluate(data => { window.desktopTest.quota = { ...data, cached: true }; }, sample(5, 10));
  await desktop.clock.fastForward(10000);
  await desktop.clock.runFor(100);
  await expect(bar).toBeHidden();
  expect((await pose(desktop)).quota).toBeUndefined();
});

test('quota invalidation hides the previous account before a slow response arrives', async ({ desktop }) => {
  await enable(desktop, sample(null, 9));
  const bar = desktop.locator('.agent-quota');
  await expect(bar).toBeVisible();
  await desktop.evaluate(data => {
    window.desktopTest.quota = new Promise(resolve => setTimeout(() => resolve(data), 17000));
  }, sample(null, 97, 2));
  await desktop.clock.fastForward(10000);
  await emit(desktop, 'kuro-quota-invalidated', 1);
  await desktop.clock.runFor(100);
  await expect(bar).toBeHidden();
  expect((await pose(desktop)).quota).toBeUndefined();
  await desktop.clock.fastForward(7000);
  await emit(desktop, 'kuro-quota-invalidated', 1);
  await expect(bar).toHaveAccessibleName(/97%/);
  await expect(bar.locator('.quota-refill')).toHaveCount(0);
});

test('quota reset keeps only a brief comparison baseline for a single period', async ({ desktop }) => {
  const initial = sample(null, 9);
  initial.windows[0].resetsAt = await desktop.evaluate(() => Date.now() / 1000 + 5);
  await enable(desktop, initial);
  const bar = desktop.locator('.agent-quota');
  await expect(bar).toBeVisible();
  await update(desktop, sample(null, null), 5000);
  await expect(bar).toBeHidden();
  await update(desktop, sample(null, 100));
  await desktop.clock.runFor(200);
  await expect(bar.locator('.quota-refill')).toHaveCount(1);
  expect((await pose(desktop)).quota?.transition).toBe('refill');
});

test('weekly reset survives an empty query while Fufu is reading and animates just once', async ({ desktop }) => {
  const initial = sample(null, 8);
  initial.windows[0].resetsAt = await desktop.evaluate(() => Date.now() / 1000 + 5);
  await enable(desktop, initial);
  await emit(desktop, 'kuro-companion', [{
    status: 'reading', revision: 1, source: 'Codex', ttlMs: 180000, readingKind: 'image',
  }]);
  await desktop.evaluate(() => { window.desktopTest.quota = null; });
  await desktop.clock.fastForward(5000);
  const bar = desktop.locator('.agent-quota');
  await expect(bar).toBeHidden();
  await update(desktop, sample(null, 100));
  await desktop.clock.runFor(1100);
  await expect(bar.locator('.quota-refill')).toHaveCount(1);
  expect(await bar.locator('.quota-refill').evaluate(el =>
    (el as HTMLElement).style.getPropertyValue('--quota-start'))).toBe('8%');
  expect(await pose(desktop)).toMatchObject({
    reading: { kind: 'image' }, quota: { transition: 'refill', cheer: 1, rebound: 1, alarm: 0 },
  });
  await update(desktop, sample(null, 100), 8900);
  await desktop.clock.runFor(1100);
  await expect(bar.locator('.quota-refill')).toHaveCount(0);
  expect((await pose(desktop)).quota).toBeUndefined();
});

test('a five-hour reset outlasting the display deadline still refills without reviving red lights', async ({ desktop }) => {
  const initial = sample(0, 70);
  initial.windows[0].resetsAt = await desktop.evaluate(() => Date.now() / 1000 + 55);
  await enable(desktop, initial);
  await emit(desktop, 'kuro-codex-threads', [{ id: 'a', title: '工作中', status: 'running' }]);
  await update(desktop, sample(null, 70), 55_000);
  await update(desktop, sample(null, 70), 66_000);
  await desktop.clock.runFor(150);
  expect((await pose(desktop)).quota).toBeUndefined();
  await update(desktop, sample(100, 70));
  await desktop.clock.runFor(300);
  await expect(desktop.locator('.quota-period[data-minutes="300"] .quota-refill')).toHaveCount(1);
  expect((await pose(desktop)).quota).toMatchObject({ transition: 'refill', battery: 1, alarm: 0 });
});

test('a reset while following the mouse fills the bar first and celebrates when free', async ({ desktop }) => {
  const initial = sample(null, 19);
  initial.windows[0].resetsAt = await desktop.evaluate(() => Date.now() / 1000 + 5);
  await enable(desktop, initial);
  await desktop.evaluate(() => { window.desktopTest.quota = null; });
  await desktop.clock.fastForward(5000);
  await desktop.clock.fastForward(9800);
  await emit(desktop, 'kuro-input', { kind: 'mouseMove', nx: .8, ny: .5 });
  await update(desktop, sample(null, 100), 200);
  await desktop.clock.runFor(200);
  await expect(desktop.locator('.agent-quota .quota-refill')).toHaveCount(1);
  expect((await pose(desktop)).quota?.transition).toBeUndefined();
  await desktop.clock.runFor(1650);
  expect((await pose(desktop)).quota).toMatchObject({ transition: 'refill', cheer: 1, alarm: 0 });
});

for (const reason of ['account', 'deadline', 'privacy', 'invalidation'] as const) {
  test(`a pending reset is forgotten after ${reason}`, async ({ desktop }) => {
    const initial = sample(null, 8);
    initial.windows[0].resetsAt = await desktop.evaluate(() => Date.now() / 1000 + 5);
    await enable(desktop, initial);
    await desktop.evaluate(() => { window.desktopTest.quota = null; });
    await desktop.clock.fastForward(5000);
    if (reason === 'privacy') {
      await emit(desktop, 'kuro-privacy', true);
      await emit(desktop, 'kuro-privacy', false);
    }
    if (reason === 'invalidation') await emit(desktop, 'kuro-quota-invalidated', 1);
    await update(desktop, sample(null, 100, reason === 'account' ? 2 : 1), reason === 'deadline' ? 120_000 : 10_000);
    await desktop.clock.runFor(200);
    await expect(desktop.locator('.agent-quota')).toHaveAccessibleName(/100%/);
    await expect(desktop.locator('.agent-quota .quota-refill')).toHaveCount(0);
    expect((await pose(desktop)).quota).toBeUndefined();
  });
}

test('a missing quota period expires independently without a false refill', async ({ desktop }) => {
  await enable(desktop, sample(9, 80));
  await update(desktop, sample(null, 80));
  await desktop.clock.runFor(100);
  expect((await pose(desktop)).quota?.alarm).toBe(1);
  for (let i = 0; i < 11; ++i) await update(desktop, sample(null, 80));
  await desktop.clock.runFor(100);
  expect((await pose(desktop)).quota).toBeUndefined();
  await update(desktop, sample(100, 80));
  await desktop.clock.runFor(100);
  await expect(desktop.locator('.agent-quota .quota-refill')).toHaveCount(0);
  expect((await pose(desktop)).quota).toBeUndefined();
});

test('standalone quota works with the session list disabled, keeps image reading live and clears on privacy or disable', async ({ desktop }) => {
  await enable(desktop, sample(41, 63), false);
  await emit(desktop, 'kuro-companion', [{
    status: 'reading', revision: 1, source: 'Codex', ttlMs: 180000, readingKind: 'image',
  }]);
  await update(desktop, sample(20, 63));
  await desktop.clock.runFor(650);
  const reading = await pose(desktop);
  expect(reading.reading).toMatchObject({ kind: 'image', reach: 1 });
  expect(reading.quota).toMatchObject({ transition: 'low', battery: 1, look: 1 });
  expect(await calls(desktop, 'get_agent_quota')).toHaveLength(2);
  await expect(desktop.locator('.agent-quota')).toBeVisible();
  await expect(desktop.locator('.codex-stack-header')).toBeHidden();
  await expect(desktop.locator('.codex-stack-panel')).toHaveCSS('height', '28px');
  await desktop.clock.runFor(1900);
  const tired = await pose(desktop);
  expect(tired.quota).toMatchObject({ fatigue: 1, task: true, sigh: 0, nod: 0 });
  expect(tired.reading?.scan).not.toBe(reading.reading?.scan);
  await emit(desktop, 'kuro-privacy', true);
  await expect(desktop.locator('#codex-stack')).toBeHidden();
  await desktop.clock.runFor(200);
  expect((await pose(desktop)).quota).toBeUndefined();
  await desktop.clock.fastForward(10_000);
  expect(await calls(desktop, 'get_agent_quota')).toHaveLength(2);
  await emit(desktop, 'kuro-privacy', false);
  await desktop.clock.runFor(250);
  await expect(desktop.locator('.agent-quota')).toBeVisible();
  expect((await pose(desktop)).quota).toMatchObject({ fatigue: 1, battery: 0 });
  await desktop.evaluate(() => window.desktopTest.patchSettings({ showAgentQuota: false }));
  await expect(desktop.locator('#codex-stack')).toBeHidden();
  await desktop.clock.runFor(200);
  expect((await pose(desktop)).quota).toBeUndefined();
});

for (const [phase, detail] of [['done', 'completionLight'], ['error', 'errorTrouble']] as const) {
  test(`quota waits for ${phase} and does not take over its protected input or the resumed task`, async ({ desktop }) => {
    await enable(desktop, sample(null, 40));
    const reading = { status: 'reading', sessionKey: 1, source: 'Codex', revision: 1, ttlMs: 180000, readingKind: 'file' };
    await emit(desktop, 'kuro-companion', [reading]);
    await desktop.clock.fastForward(9600);
    await emit(desktop, 'kuro-companion', [
      { status: phase, source: 'Codex', revision: 2, ttlMs: 7000, sessionKey: 2 }, reading,
    ]);
    await update(desktop, sample(null, 20), 400);
    await desktop.clock.runFor(300);
    await emit(desktop, 'kuro-input', { kind: 'keyDown', vk: 65, repeat: false });
    await desktop.clock.runFor(150);
    expect(await pose(desktop)).toMatchObject({ [detail]: 1, left: null, right: null,
      quota: { fatigue: 0, alarm: 1, hair: 0, battery: 0 } });
    await emit(desktop, 'kuro-input', { kind: 'keyUp', vk: 65 });
    await desktop.clock.runFor(3200);
    const resumed = await pose(desktop);
    expect(resumed[detail]).toBeUndefined();
    expect(resumed.reading).toMatchObject({ kind: 'file', reach: 1 });
    expect(resumed.quota).toMatchObject({ transition: 'low', battery: 1 });
  });
}

test('a scheduled doze cannot snap the eyes shut as mash anger recedes', () => {
  const motion = new QuotaMotion();
  const context: QuotaContext = { motion, reaction: undefined, manual: false, task: false };
  const fufu = new FufuMotion();
  motion.receive(sample(null, 17));
  fufu.showGrumpy(7150, 'typing');
  for (let now = 7150; now <= 9710; now += 20) {
    const p = fufu.update(.02, now, 0, new Set(), false, undefined, 0, 0, 1, context);
    expect(p.quota!.mashLid).toBe(p.annoyed);
    if (now > 9520) {
      expect(p.eyeClose).toBeLessThan(.15);
      expect(p.quota!.fatigue).toBe(1);
    }
  }
});

test('a timed low quota doze never cuts into the end of a petting smile', () => {
  const motion = new QuotaMotion();
  const context: QuotaContext = { motion, reaction: undefined, manual: false, task: false };
  const fufu = new FufuMotion();
  motion.receive(sample(20, null));
  // End the 420 ms opening right when the idle doze normally closes both eyes.
  for (let now = 8800; now <= 9750; now += 20) {
    const p = fufu.update(.02, now, now <= 9100 ? 1 : 0, new Set(), false, undefined, 0, 0, 1, context);
    if (now >= 9540) {
      expect(p.quota?.petLid).toBe(0);
      expect(p.eyeClose).toBeLessThan(.15);
    }
  }
});

test('a new gaze target can interrupt the low quota return mid-stroke', () => {
  const motion = new QuotaMotion();
  const context: QuotaContext = { motion, manual: false, reaction: undefined, task: false };
  const fufu = new FufuMotion();
  const frame = (now: number, movedAt: number) => fufu.update(.02, now, now <= 200 ? 1 : 0,
    new Set(), false, { x: 300, y: 50, movedAt }, 0, 0, 1, context);
  motion.receive(sample(16, 60));
  for (let now = 0; now <= 360; now += 20) frame(now, 180);
  expect(frame(380, 180).lookPointer).toBeNull();
  const tracked = frame(400, 390);
  expect(tracked.quota!.petLid).toBeGreaterThan(0);
  expect(tracked.lookPointer?.movedAt).toBe(390);
});

test('low quota eyes drop with the head and only follow new pointer movement after petting', async ({ desktop }) => {
  await enable(desktop, sample(null, 16));
  await desktop.evaluate(async () => {
    const modulePath = '/src/fufuMotion.ts';
    const proto = (await import(modulePath)).FufuEyeTracking.prototype;
    const update = proto.update;
    proto.update = function (...args: unknown[]) {
      update.apply(this, args);
      Reflect.set(window, 'gazeY', this.offset.y);
    };
  });
  for (const relX of [.4, .52, .4, .52, .4, .52]) {
    await emit(desktop, 'kuro-cursor', { relX, relY: .37, overFufu: true });
    await desktop.clock.runFor(45);
  }
  await emit(desktop, 'kuro-cursor', { relX: .53, relY: .18, overFufu: false });
  const frames = [];
  for (let i = 0; i < 50; i++) {
    await desktop.clock.runFor(32);
    const p = await desktop.evaluate(() => ({
      pose: window.lastDesktopPose!, gazeY: Reflect.get(window, 'gazeY') as number,
    }));
    if (!p.pose.happy) frames.push(p);
  }
  expect(frames.some(({ pose }) => pose.quota!.droop > .3 && pose.quota!.droop < .7)).toBe(true);
  for (const { pose, gazeY } of frames) {
    expect(pose.lookPointer).toBeNull();
    expect(gazeY).toBeCloseTo(.10 * pose.quota!.droop, 2);
  }
  await emit(desktop, 'kuro-cursor', { relX: .64, relY: .13, overFufu: false });
  await desktop.clock.runFor(100);
  expect((await pose(desktop)).lookPointer).not.toBeNull();
  expect(await desktop.evaluate(() => Reflect.get(window, 'gazeY'))).toBeLessThan(0);
});

test('low quota blends out of petting without showing the neutral face', async ({ desktop }) => {
  await enable(desktop, sample(20, 80));
  for (const relX of [.4, .52, .4, .52, .4, .52]) {
    await emit(desktop, 'kuro-cursor', { relX, relY: .37, overFufu: true });
    await desktop.clock.runFor(45);
  }
  await desktop.clock.runFor(250);
  expect(await pose(desktop)).toMatchObject({ happy: true, quota: { fatigue: 0, hair: 0 } });
  await emit(desktop, 'kuro-cursor', { relX: .8, relY: .37, overFufu: false });
  const samples = [];
  for (let i = 0; i < 36; i++) {
    await desktop.clock.runFor(32);
    const p = await pose(desktop);
    if (!p.happy) samples.push(p);
  }
  expect(samples.length).toBeGreaterThan(8);
  // A smooth eye alone is not enough if the head has almost finished
  // dropping while the iris is still hidden.
  const opening = samples.filter(p => p.quota!.petLid > 0);
  expect(opening.length).toBeGreaterThan(6);
  for (const p of opening) {
    const { droop, petLid } = p.quota!;
    expect(Math.abs(droop - (1 - petLid))).toBeLessThan(.18);
    expect(Math.abs(droop - (1 - p.mouthOpen / .9))).toBeLessThan(.12);
  }
  expect(samples.filter(p => p.quota!.fatigue > 0 && p.quota!.fatigue < 1).length).toBeGreaterThan(3);
  expect(samples.some(p => p.petRelease! > .15 && p.petRelease! < .85)).toBe(true);
  for (const p of samples) {
    expect(p.eyeSmile + p.quota!.fatigue).toBeGreaterThan(.85);
    expect(p.mouthOpen + p.quota!.loss).toBeGreaterThan(.75);
    expect(p.quota!.alarm).toBe(1);
  }
  expect(samples.at(-1)?.quota).toMatchObject({ fatigue: 1, loss: 1, hair: 1, battery: 0, petLid: 0 });

  // Measure the painted eye, not only the expression weights. The old crossfade
  // went straight from a closed arch to a mostly open iris in one or two frames.
  const heights = await desktop.evaluate(async frames => {
    const modulePath = '/src/fufuFace.ts';
    const { drawFufuEye, getFufuAtlas } = await import(modulePath);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 160;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.translate(80, 80);
    ctx.scale(100, 100);
    return [-1, 1].map(side => frames.map(p => {
      ctx.clearRect(-.8, -.8, 1.6, 1.6);
      drawFufuEye(ctx, getFufuAtlas(), side, { x: 0, y: 0 }, p.eyeClose, p.eyeSmile, 0, p.quota);
      const column = ctx.getImageData(80, 0, 1, 160).data;
      let height = 0;
      for (let i = 3; i < column.length; i += 4) height += column[i] / 255;
      return height;
    }));
  }, samples);
  for (const eye of heights) {
    const range = eye.at(-1)! - eye[0];
    expect(range).toBeGreaterThan(20);
    const steps = eye.slice(1).map((height, i) => (height - eye[i]) / range);
    expect(Math.max(...steps)).toBeLessThan(.35);
    expect(Math.min(...steps)).toBeGreaterThan(-.10);
  }
});

for (const phase of ['done', 'error'] as const) {
  test(`low quota returns during the visible ${phase} fade, before the result expires`, async ({ desktop }) => {
    await enable(desktop, sample(80, 16));
    await emit(desktop, 'kuro-companion', [
      { status: phase, source: 'Codex', revision: 2, ttlMs: 7000, sessionKey: 2 },
    ]);
    await desktop.clock.runFor(500);
    expect((await pose(desktop)).quota).toMatchObject({ alarm: 1, fatigue: 0 });
    await desktop.clock.runFor(2300);
    const p = await pose(desktop);
    expect(p.errorTrouble ?? p.completionLight).toBeGreaterThan(0);
    expect(p.quota!.fatigue).toBeGreaterThan(.45);
    await desktop.clock.runFor(400);
    expect((await pose(desktop)).quota).toMatchObject({ fatigue: 1, hair: 1, battery: 0 });
  });
}

test('quota refill wags both tails independently of petting, and real input ends the gesture', async ({ desktop }) => {
  await enable(desktop, sample(20, 60));
  await desktop.clock.runFor(350);
  expect((await pose(desktop)).quota).toMatchObject({ fatigue: 1, hair: 1, battery: 0 });
  await update(desktop, sample(97, 60), 9650);
  await desktop.clock.runFor(1100);
  expect(await pose(desktop)).toMatchObject({ happy: false, quota: { rebound: 1, cheer: 1, alarm: 0 } });
  const wag = [];
  for (let i = 0; i < 14; i++) {
    await desktop.clock.runFor(65);
    wag.push(await pose(desktop));
  }
  for (const key of ['leftWag', 'rightWag'] as const) {
    const values = wag.map(q => q[key]);
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(.09);
  }
  await emit(desktop, 'kuro-input', { kind: 'keyDown', vk: 65, repeat: false });
  await desktop.clock.runFor(100);
  const input = await pose(desktop);
  expect(input.quota).toBeUndefined();
  expect(input.left || input.right).toBeTruthy();
  await emit(desktop, 'kuro-input', { kind: 'keyUp', vk: 65 });
  await desktop.clock.runFor(900);
  expect((await pose(desktop)).quota).toBeUndefined();
});

test('quota changes do not wake sleeping Fufu or play stale gestures on waking', async ({ desktop }) => {
  await enable(desktop, sample(45, 70));
  await desktop.clock.fastForward(30_000);
  await desktop.clock.runFor(1500);
  expect((await pose(desktop)).sleep).toBeGreaterThan(.75);
  await update(desktop, sample(0, 70), 8500);
  await desktop.clock.runFor(500);
  const asleep = await pose(desktop);
  expect(asleep.sleep).toBeGreaterThan(.9);
  expect(asleep.quota).toMatchObject({ fatigue: 0, battery: 0, hair: 0 });
  expect(asleep.quota!.alarm).toBeLessThan(.5);
  await emit(desktop, 'kuro-codex-threads', [{ id: 'awake', title: '新任务', status: 'running' }]);
  await desktop.clock.runFor(2000);
  expect((await pose(desktop)).quota).toMatchObject({ fatigue: 1, battery: 0 });
});

test('quota breathing reuses the face and glow caches at rest', async ({ desktop }) => {
  await enable(desktop, sample(20, 75));
  await desktop.clock.runFor(750);
  await desktop.evaluate(() => {
    const stats = { allocations: 0, rendered: 0, faces: 0 };
    Reflect.set(window, 'quotaStats', stats);
    const create = document.createElement.bind(document);
    document.createElement = ((tag: string, options?: ElementCreationOptions) => {
      if (tag === 'canvas') stats.allocations++;
      return create(tag, options);
    }) as typeof document.createElement;
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function (x, y, width, height) {
      if (this.canvas.id === 'pet-canvas') stats.rendered++;
      if (width === 622 && height === 558) stats.faces++;
      clear.call(this, x, y, width, height);
    };
  });
  const pulse = [];
  for (let i = 0; i < 8; i++) {
    await desktop.clock.runFor(260);
    pulse.push((await pose(desktop)).quota!.pulse);
  }
  expect(Math.max(...pulse) - Math.min(...pulse)).toBeGreaterThan(.85);
  const stats = await desktop.evaluate(() => Reflect.get(window, 'quotaStats'));
  expect(stats.allocations).toBe(0);
  expect(stats.rendered).toBeGreaterThan(10);
  expect(stats.faces).toBeGreaterThan(0);
  expect(stats.faces).toBeLessThan(stats.rendered / 2);
});
