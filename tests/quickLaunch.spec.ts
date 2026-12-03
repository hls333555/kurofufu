import { expect } from '@playwright/test';
import { calls, emit, headPoint, pose, selectedApp, test } from './desktopFixture';

test('a protected result ignores clicks and dragging on the pet', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-companion', [{ source: 'Codex', status: 'done', revision: 1, ttlMs: 7000 }]);
  await desktop.clock.runFor(270);
  expect((await pose(desktop)).completionLight).toBe(1);
  const crown = await headPoint(desktop, 310, 120, true);
  await desktop.mouse.dblclick(crown.x, crown.y);
  await desktop.mouse.move(crown.x, crown.y);
  await desktop.mouse.down();
  await desktop.mouse.move(crown.x + 15, crown.y);
  await desktop.mouse.up();
  expect(await calls(desktop, 'launch_app')).toHaveLength(0);
  expect(await calls(desktop, 'start_pet_drag')).toHaveLength(0);

  await desktop.clock.runFor(1150);
  const head = await headPoint(desktop, 310, 120, true);
  await desktop.mouse.dblclick(head.x, head.y);
  expect(await calls(desktop, 'launch_app')).toHaveLength(1);
});

test('single clicks, transparent corners and drags do not launch apps', async ({ desktop }) => {
  const crown = await headPoint(desktop, 310, 24, true);
  const transparent = await headPoint(desktop, 16, 16, false);
  await desktop.mouse.click(crown.x, crown.y);
  expect(await calls(desktop, 'launch_app')).toHaveLength(0);

  await desktop.mouse.dblclick(transparent.x, transparent.y);
  expect(await calls(desktop, 'launch_app'), 'transparent pixels do not launch the app').toHaveLength(0);

  await desktop.mouse.move(crown.x, crown.y);
  await desktop.mouse.down();
  await desktop.mouse.move(crown.x + 12, crown.y + 2);
  await desktop.mouse.up();
  expect(await calls(desktop, 'start_pet_drag')).toContainEqual({
    command: 'start_pet_drag', args: { fromFace: true },
  });
  expect(await calls(desktop, 'launch_app')).toHaveLength(0);
});

test('double-click launches before the icon is ready and the feedback floats straight up', async ({ desktop }) => {
  const crown = await headPoint(desktop, 310, 24, true);
  const icon = desktop.locator('.quick-launch-feedback');
  await desktop.mouse.dblclick(crown.x, crown.y);
  expect(await calls(desktop, 'launch_app'), 'launch while the icon request is still pending').toEqual([
    { command: 'launch_app', args: { expectedApp: selectedApp } },
  ]);
  await expect(icon).toHaveCount(0);

  await desktop.evaluate(() => window.desktopTest.provideAppIcon());
  await expect(icon).toHaveCount(1);
  const motion = await icon.evaluate((element) => {
    const animation = element.getAnimations()[0];
    animation.pause();
    const frame = (time: number) => {
      animation.currentTime = time;
      const { x, y, width } = element.getBoundingClientRect();
      return { x, y, width, opacity: Number(getComputedStyle(element).opacity) };
    };
    return { seen: frame(200), fading: frame(750) };
  });
  expect(motion.seen.width).toBeGreaterThanOrEqual(48);
  expect(motion.fading.x, 'the icon does not drift sideways').toBeCloseTo(motion.seen.x, 2);
  expect(motion.fading.y).toBeLessThan(motion.seen.y - 2);
  expect(motion.fading.opacity).toBeLessThan(motion.seen.opacity);
  await icon.evaluate((element) => element.getAnimations()[0].finish());
  await expect(icon).toHaveCount(0);
  expect(await calls(desktop, 'launch_app')).toHaveLength(1);
});

test('a head double-click discards partial strokes and pauses petting briefly', async ({ desktop }) => {
  const stroke = async (...positions: number[]) => {
    for (const relX of positions) {
      await emit(desktop, 'kuro-cursor', { relX, relY: 0.37, overFufu: true });
      await desktop.clock.runFor(34);
    }
  };
  await stroke(0.4, 0.52, 0.4, 0.52);
  const head = await headPoint(desktop, 310, 120, true);
  await desktop.mouse.dblclick(head.x, head.y);
  expect(await calls(desktop, 'launch_app')).toHaveLength(1);

  await stroke(0.4, 0.52, 0.4, 0.52, 0.4);
  expect((await pose(desktop)).happy).toBe(false);

  await desktop.clock.runFor(350);
  await stroke(0.52, 0.4, 0.52, 0.4);
  expect((await pose(desktop)).happy).toBe(false);
  await stroke(0.52);
  await desktop.clock.runFor(200);
  expect((await pose(desktop)).happy).toBe(true);
});

test('launch feedback rises below the session layers at normal and small scales', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.patchSettings({ companionEnabled: true });
    window.desktopTest.provideAppIcon();
  });
  await emit(desktop, 'kuro-codex-threads', ['one', 'two', 'three'].map(id => ({ id, title: id, status: 'running' })));
  const stack = desktop.locator('#codex-stack');
  await expect(stack).toHaveAttribute('data-depth', '3');
  for (const { width, height, scale } of [
    { width: 420, height: 444, scale: 1 },
    { width: 105, height: 155, scale: 0.25 },
  ]) {
    await desktop.setViewportSize({ width, height });
    await desktop.evaluate((scale) => {
      window.dispatchEvent(new Event('resize'));
      window.desktopTest.patchSettings({ scale });
    }, scale);
    await desktop.clock.runFor(700);
    const crown = await headPoint(desktop, 310, 120, true);
    await desktop.mouse.dblclick(crown.x, crown.y);
    const icon = desktop.locator('.quick-launch-feedback');
    await expect(icon).toHaveCount(1);
    const layersBottom = await stack.evaluate((element) => {
      const back = getComputedStyle(element, '::before');
      return element.getBoundingClientRect().top + parseFloat(back.top) + parseFloat(back.height);
    });
    const frames = await icon.evaluate((element) => {
      const animation = element.getAnimations()[0];
      animation.pause();
      return [150, 400, 750, 859].map((time) => {
        animation.currentTime = time;
        const { x, top } = element.getBoundingClientRect();
        return { x, top };
      });
    });
    for (const frame of frames) {
      expect(frame.x).toBeCloseTo(frames[0].x, 2);
      expect(frame.top).toBeGreaterThan(layersBottom + 4);
    }
    expect(frames.at(-1)!.top).toBeLessThan(frames[0].top - 2);
    await icon.evaluate((element) => element.getAnimations()[0].finish());
    await expect(icon).toHaveCount(0);
  }
  expect(await calls(desktop, 'launch_app')).toHaveLength(2);
});

test('the clickable head shifts with the mouse pose and privacy blocks launch', async ({ desktop }) => {
  const original = await headPoint(desktop, 310, 24, true);
  await emit(desktop, 'kuro-input', { kind: 'mouseMove', nx: 0.8, ny: 0.5 });
  await desktop.clock.runFor(430);
  const moved = await headPoint(desktop, 310, 24, true);
  expect(Math.abs(moved.x - original.x), 'the clickable crown shifts when Fufu leans').toBeGreaterThan(10);
  await desktop.mouse.dblclick(moved.x, moved.y);
  expect(await calls(desktop, 'launch_app')).toHaveLength(1);

  await emit(desktop, 'kuro-privacy', true);
  await desktop.clock.runFor(200);
  expect(await desktop.evaluate(() => window.desktopTest.transform), 'privacy clears the native head region').toBeNull();
  await desktop.mouse.dblclick(moved.x, moved.y);
  expect(await calls(desktop, 'launch_app')).toHaveLength(1);
});

for (const target of [
  { platform: 'Win32', path: 'C:\\ProgramData\\Start Menu\\Example.lnk' },
  { platform: 'Linux x86_64', path: '/usr/share/applications/Example.desktop' },
]) {
  test.describe(target.platform, () => {
    test.use({ quickLaunchTarget: target });

    test('settings clear and rebind quick launch, then a double-click opens the selected app', async ({ desktop }) => {
      const crown = await headPoint(desktop, 310, 24, true);
      const name = desktop.locator('#quick-launch-app-name');
      await desktop.mouse.click(crown.x, crown.y, { button: 'right' });
      await expect(name).toBeVisible();
      await expect(name).toHaveText('Example');
      await desktop.locator('#quick-launch-clear').evaluate((button: HTMLButtonElement) => button.click());
      await expect(name).toHaveText('选择 App');
      await desktop.keyboard.press('Escape');
      await expect(name).toBeHidden();

      await desktop.mouse.dblclick(crown.x, crown.y);
      expect(await calls(desktop, 'launch_app')).toHaveLength(0);
      await desktop.mouse.click(crown.x, crown.y, { button: 'right' });
      await expect(name).toBeVisible();
      await desktop.locator('#quick-launch-choose').evaluate((button: HTMLButtonElement) => button.click());
      await expect(name).toHaveText('Example');
      await desktop.keyboard.press('Escape');
      await expect(name).toBeHidden();
      await desktop.evaluate(() => window.desktopTest.provideAppIcon());
      await desktop.clock.runFor(70);
      const reboundCrown = await headPoint(desktop, 310, 24, true);
      await desktop.mouse.dblclick(reboundCrown.x, reboundCrown.y);
      expect(await calls(desktop, 'launch_app')).toEqual([
        { command: 'launch_app', args: { expectedApp: target.path } },
      ]);
      await expect(desktop.locator('.quick-launch-feedback')).toHaveCount(1);

      await desktop.goto('/menu.html');
      await expect(name).toBeVisible();
      await expect(name).toHaveText('Example');
    });
  });
}

test.describe('Windows 7 layered pet window', () => {
  const path = 'C:\\Example.exe';
  test.use({ quickLaunchTarget: { platform: 'Win32', path, legacyLayered: true } });

  test('confirms the app selected by the native head click and shows its icon', async ({ desktop }) => {
    await expect(desktop.locator('html.win7-ulw-mode')).toHaveCount(1);
    await emit(desktop, 'kuro-win7-quick-launch', 'C:\\Previous.exe');
    expect(await calls(desktop, 'launch_app')).toHaveLength(0);

    await desktop.evaluate(() => window.desktopTest.provideAppIcon());
    await emit(desktop, 'kuro-win7-quick-launch', path);
    expect(await calls(desktop, 'launch_app')).toEqual([{ command: 'launch_app', args: { expectedApp: path } }]);
    await expect(desktop.locator('.quick-launch-feedback')).toHaveCount(1);
  });
});
