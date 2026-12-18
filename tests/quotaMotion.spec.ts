import { expect, type Page } from '@playwright/test';
import { QuotaMotion, type QuotaContext } from '../src/quotaMotion';
import { calls, emit, pose, test } from './desktopFixture';

function sample(five: number | null, week: number | null, epoch = 1) {
  const windows = [];
  if (five !== null) windows.push({ minutes: 300, remaining: five, resetsAt: 4_000_000_000 });
  if (week !== null) windows.push({ minutes: 10080, remaining: week, resetsAt: 4_000_000_000 });
  return { provider: 'codex', epoch, windows };
}

test('quota edges require fresh readings for all depleted periods, including after gaps', () => {
  const motion = new QuotaMotion();
  const context: QuotaContext = { motion, manual: false, reaction: undefined, task: false };
  const frame = (now: number) => motion.frame(now, context, 0, false, false);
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

test('quota gestures wait for higher priorities, discard stale edges and never resume after interruption', () => {
  const motion = new QuotaMotion();
  const context: QuotaContext = { motion, manual: false, reaction: undefined, task: false };
  const frame = (t: number, reaction?: QuotaContext['reaction'], expressive = false) =>
    motion.frame(t, { ...context, reaction }, 0, expressive, false);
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
