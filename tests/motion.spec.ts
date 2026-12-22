import { expect, type Page } from '@playwright/test';
import { emit, pose, test } from './desktopFixture';

async function movePointer(page: Page, positions: number[]) {
  for (const nx of positions) {
    await emit(page, 'kuro-input', { kind: 'mouseMove', nx, ny: 0.5 });
    await page.clock.runFor(24);
  }
}

test('the keyboard stays visible if its canvas cache is lost and uses the cache again after recovery', async ({ desktop }) => {
  await desktop.evaluate(() => {
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth?) {
      if (text === 'Esc' && !this.canvas.isConnected) Reflect.set(window, 'keyboardCache', this);
      if (maxWidth === undefined) fillText.call(this, text, x, y);
      else fillText.call(this, text, x, y, maxWidth);
    };
    window.desktopTest.patchSettings({ keyboardOrientation: 'viewer' });
  });
  await desktop.clock.runFor(240);

  const visibleKeyboardPixels = () => desktop.locator('#pet-canvas').evaluate((canvas: HTMLCanvasElement) => {
    const x = canvas.width / canvas.clientWidth;
    const y = canvas.height / canvas.clientHeight;
    const strip = canvas.getContext('2d')!.getImageData(140 * x, 365 * y, 150 * x, 8 * y).data;
    return strip.filter((alpha, index) => index % 4 === 3 && alpha > 230).length;
  });
  const original = await visibleKeyboardPixels();
  expect(original).toBeGreaterThan(900);
  await desktop.evaluate(() => {
    const cache: CanvasRenderingContext2D = Reflect.get(window, 'keyboardCache');
    cache.clearRect(0, 0, cache.canvas.width, cache.canvas.height);
    Object.defineProperty(cache, 'isContextLost', { value: () => true, configurable: true });
    cache.canvas.dispatchEvent(new Event('contextlost'));
  });
  await desktop.clock.runFor(160);
  expect(await visibleKeyboardPixels()).toBeGreaterThan(original * 0.9);

  await desktop.evaluate(() => {
    const cache: CanvasRenderingContext2D = Reflect.get(window, 'keyboardCache');
    Reflect.deleteProperty(cache, 'isContextLost');
    cache.canvas.dispatchEvent(new Event('contextrestored'));
  });
  await desktop.clock.runFor(160);
  expect(await visibleKeyboardPixels()).toBe(original);
  await expect.poll(() => desktop.evaluate(() => {
    const cache: CanvasRenderingContext2D = Reflect.get(window, 'keyboardCache');
    return cache.getImageData(cache.canvas.width / 2, cache.canvas.height / 2, 1, 1).data[3];
  })).toBe(255);
});

for (const layout of ['65', '108'] as const) {
  test(`Fufu's ${layout} desk keeps mint accents in both orientations and restores key colors after release`, async ({ desktop }) => {
    const full = layout === '108';
    if (full) await desktop.setViewportSize({ width: 540, height: 456 });
    const inspect = () => desktop.locator('#pet-canvas').evaluate((canvas: HTMLCanvasElement, full) => {
      const ctx = canvas.getContext('2d')!;
      const { width } = canvas;
      const { data } = ctx.getImageData(0, 290, width, 130);
      const tealColumns = new Uint16Array(width);
      let pressedPixels = 0;
      let mousePressedPixels = 0;
      let tie = 0;
      const mouseX = full ? 54 : 72;
      const mouseY = full ? 332 : 322;
      for (let i = 0; i < data.length; i += 4) {
        const x = (i / 4) % width;
        const y = 290 + Math.floor(i / 4 / width);
        const r = data[i], g = data[i + 1], b = data[i + 2];
        if (Math.abs(x - mouseX) < 5 && Math.abs(r - 53) < 6 && Math.abs(g - 158) < 6 && Math.abs(b - 152) < 6) {
          tie += Math.sign(y - mouseY);
        }
        // Allow for the keycap gradient around the same #196269 used on the mouse.
        if (Math.abs(r - 25) < 8 && Math.abs(g - 98) < 9 && Math.abs(b - 105) < 9) {
          if (x < mouseX + 22) mousePressedPixels++;
          else pressedPixels++;
        }
        if (x >= mouseX + 22 && Math.abs(r - 75) < 9 && Math.abs(g - 188) < 9 && Math.abs(b - 178) < 9) tealColumns[x]++;
      }
      // Count distinct horizontal clusters, allowing small gaps for key legends.
      const accents: number[] = [];
      let last = -10;
      tealColumns.forEach((n, x) => {
        if (n < 4) return;
        if (x - last > 5) accents.push(x);
        last = x;
      });
      return { accents, pressedPixels, mousePressedPixels, tie };
    }, full);

    for (const orientation of ['fufu', 'viewer']) {
      await desktop.evaluate(([keyboardLayout, keyboardOrientation]) => {
        window.desktopTest.patchSettings({ keyboardLayout, keyboardOrientation, showKeyBubbles: false });
      }, [layout, orientation]);
      await desktop.clock.runFor(350);
      const idle = await inspect();
      expect(idle.accents).toHaveLength(full ? 3 : 2); // Esc, Enter and optionally Num Enter
      expect(idle.tie * (orientation === 'fufu' ? -1 : 1)).toBeGreaterThan(4);
      await emit(desktop, 'kuro-input', { kind: 'keyDown', vk: 32, repeat: false });
      await desktop.clock.runFor(230);
      expect((await inspect()).pressedPixels).toBeGreaterThan(idle.pressedPixels + 200);
      await emit(desktop, 'kuro-input', { kind: 'keyUp', vk: 32 });
      await desktop.clock.runFor(500);
      expect((await inspect()).pressedPixels).toBeLessThan(idle.pressedPixels + 10);
      await emit(desktop, 'kuro-input', { kind: 'mouseDown', button: 'left' });
      // Sample before the mitten covers the pressed mouse button.
      await desktop.clock.runFor(24);
      expect((await inspect()).mousePressedPixels).toBeGreaterThan(idle.mousePressedPixels + 50);
      await emit(desktop, 'kuro-input', { kind: 'mouseUp', button: 'left' });
      await desktop.clock.runFor(1200);
      expect((await inspect()).mousePressedPixels).toBeLessThan(idle.mousePressedPixels + 10);
    }
  });
}

test('pressing and releasing a key moves the hand to and from the key', async ({ desktop }) => {
  await emit(desktop, 'kuro-input', { kind: 'keyDown', vk: 65, repeat: false });
  await desktop.clock.runFor(220);
  const pressed = await pose(desktop);
  const tap = [pressed.left, pressed.right].find((hand) => hand?.id === 'a');
  expect(tap?.reach, 'a hand reaches the A key').toBe(1);

  await emit(desktop, 'kuro-input', { kind: 'keyUp', vk: 65 });
  await desktop.clock.runFor(450);
  const released = await pose(desktop);
  expect([released.left, released.right], 'both hands release the key').toEqual([null, null]);
});

test('moving the mouse reaches for it and typing still works while holding it', async ({ desktop }) => {
  await movePointer(desktop, [0.7]);
  await desktop.clock.runFor(180);
  expect((await pose(desktop)).mouseReach, 'mouse movement reaches for the mouse').toBeGreaterThan(0.9);

  await emit(desktop, 'kuro-input', { kind: 'mouseDown', button: 'left' });
  await emit(desktop, 'kuro-input', { kind: 'keyDown', vk: 68, repeat: false });
  await desktop.clock.runFor(220);
  const combined = await pose(desktop);
  expect(combined.mouseHeld).toBe(true);
  expect(combined.mouseClickWeights[0]).toBeGreaterThan(0.9);
  expect(combined.right).toMatchObject({ id: 'd', reach: 1 });

  await emit(desktop, 'kuro-input', { kind: 'mouseUp', button: 'left' });
  await emit(desktop, 'kuro-input', { kind: 'keyUp', vk: 68 });
  await desktop.clock.runFor(1400);
  const released = await pose(desktop);
  expect(released.mouseHeld).toBe(false);
  expect(released.mouseReach).toBeLessThan(0.05);
  expect(released.right).toBeNull();
});

test('scrolling and clicking preserve pointer gaze and still animate the mouse', async ({ desktop }) => {
  await emit(desktop, 'kuro-cursor', { relX: 0.71, relY: 0.16, overFufu: false });
  await desktop.clock.runFor(80);
  const pointer = (await pose(desktop)).lookPointer;
  expect(pointer).not.toBeNull();

  await emit(desktop, 'kuro-input', { kind: 'mouseWheel', delta: 1 });
  await desktop.clock.runFor(100);
  const scrolling = await pose(desktop);
  expect(scrolling.lookPointer).toEqual(pointer);
  expect(scrolling.mouseReach).toBeGreaterThan(0.9);
  expect(scrolling.mouseClickWeights[2]).toBeGreaterThan(0.9);

  await emit(desktop, 'kuro-input', { kind: 'mouseDown', button: 'left' });
  await desktop.clock.runFor(100);
  const clicking = await pose(desktop);
  expect(clicking.lookPointer).toEqual(pointer);
  expect(clicking.mouseClickWeights[0]).toBeGreaterThan(0.9);

  await desktop.clock.runFor(850);
  expect(await pose(desktop)).toMatchObject({ lookPointer: null, lookKey: null, mouseHeld: true });

  await emit(desktop, 'kuro-input', { kind: 'keyDown', vk: 65, repeat: false });
  await desktop.clock.runFor(100);
  expect((await pose(desktop)).lookKey).toBe('a');
});

test('custom ponytail keys move from the tail back to a hand when ponytail typing is off', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ twinTailKeyMode: 'custom', twinTailKeyIds: ['a'] }));
  await emit(desktop, 'kuro-input', { kind: 'keyDown', vk: 65, repeat: false });
  await desktop.clock.runFor(220);
  const custom = await pose(desktop);
  expect([custom.leftPonytail, custom.rightPonytail], 'the configured key is pressed by a ponytail')
    .toContainEqual(expect.objectContaining({ id: 'a', reach: 1 }));
  expect(custom.left).toBeNull();
  expect(custom.right).toBeNull();

  await emit(desktop, 'kuro-input', { kind: 'keyUp', vk: 65 });
  await desktop.clock.runFor(500);
  await desktop.evaluate(() => window.desktopTest.patchSettings({ twinTailKeyMode: 'off' }));
  await emit(desktop, 'kuro-input', { kind: 'keyDown', vk: 65, repeat: false });
  await desktop.clock.runFor(220);
  const off = await pose(desktop);
  expect([off.left, off.right]).toContainEqual(expect.objectContaining({ id: 'a', reach: 1 }));
  expect(off.leftPonytail).toBeNull();
  expect(off.rightPonytail).toBeNull();
});

test('rapid pointer reversals no longer trigger the star-eye reaction', async ({ desktop }) => {
  await movePointer(desktop, [0.23, 0.29, 0.35, 0.41, 0.47, 0.53, 0.59, 0.65]);
  await desktop.clock.runFor(220);
  expect((await pose(desktop)).starEyes, 'fast travel in one direction is not a shake').toBe(0);

  await movePointer(desktop, [0.4, 0.6, 0.4, 0.6, 0.4, 0.6, 0.4, 0.6, 0.4, 0.6]);
  await desktop.clock.runFor(460);
  const after = await pose(desktop);
  expect(after.starEyes).toBe(0);
  expect(after.mouthOpen).toBeLessThan(1.2);
});

async function sweepGaze(page: Page, strokes: number, strokeMs = 280, width = 0.49, vertical = false, center = 0.48) {
  for (let elapsed = 0; elapsed <= strokes * strokeMs; elapsed += 40) {
    const position = center + Math.cos(elapsed * Math.PI / strokeMs) * width;
    await emit(page, 'kuro-cursor', { relX: vertical ? 0.89 : position, relY: vertical ? position : 0.12, overFufu: false });
    await page.clock.runFor(40);
  }
}

test('dizziness needs sustained fast gaze reversals rather than a mouse path around the pet', async ({ desktop }) => {
  await sweepGaze(desktop, 6, 280, 0.19, false, 1.28);
  expect((await pose(desktop)).dizzy, 'cursor movement on one side keeps the gaze nearly still').toBeUndefined();
  await desktop.clock.runFor(360);
  await sweepGaze(desktop, 6, 280, 0.025);
  expect((await pose(desktop)).dizzy, 'small gaze corrections are insufficient').toBeUndefined();
  await desktop.clock.runFor(360);
  await sweepGaze(desktop, 6, 760);
  expect((await pose(desktop)).dizzy, 'slow tracking does not count').toBeUndefined();
  await desktop.clock.runFor(360);
  for (let pass = 0; pass < 2; pass++) {
    await sweepGaze(desktop, 3);
    expect((await pose(desktop)).dizzy, 'a short burst or a pause does not complete the sequence').toBeUndefined();
    await desktop.clock.runFor(360);
  }
  await sweepGaze(desktop, 6);
  await desktop.clock.runFor(195);
  const dizzy = await pose(desktop);
  expect(dizzy.dizzy).toMatchObject({ expression: 1, strength: 0, brace: 0, sway: 0, nod: 0 });
  expect(dizzy.dizzy!.eyeRotation / dizzy.dizzy!.elapsed).toBeCloseTo(2 * Math.PI / 1.4);
  expect(dizzy.starEyes).toBe(0);
  expect(dizzy.sweat).toBeUndefined();

  await desktop.clock.runFor(2450 - Math.round(dizzy.dizzy!.elapsed * 1000));
  expect((await pose(desktop)).dizzy?.expression).toBe(1);
  await desktop.clock.runFor(350);
  const fading = (await pose(desktop)).dizzy!.expression;
  expect(fading).toBeGreaterThan(0);
  expect(fading).toBeLessThan(1);
  await desktop.clock.runFor(280);
  expect((await pose(desktop)).dizzy).toBeUndefined();
  await sweepGaze(desktop, 6);
  expect((await pose(desktop)).dizzy, 'continuous sweeps during cooldown do not immediately replay').toBeUndefined();
});

test('fast vertical gaze tracking can also trigger facial dizziness through the click-through lock', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ clickThroughLocked: true }));
  await sweepGaze(desktop, 6, 280, 0.49, true);
  await desktop.clock.runFor(195);
  expect((await pose(desktop)).dizzy).toMatchObject({ expression: 1, strength: 0, sway: 0, nod: 0 });
});

test('petting needs repeated strokes over the head', async ({ desktop }) => {
  const stroke = async (positions: number[]) => {
    for (const relX of positions) {
      await emit(desktop, 'kuro-cursor', { relX, relY: 0.37, overFufu: true });
      await desktop.clock.runFor(34);
    }
  };
  await stroke([0.37, 0.43, 0.49, 0.55]);
  expect((await pose(desktop)).happy, 'passing over the head once is not petting').toBe(false);

  await desktop.clock.runFor(700);
  await stroke([0.45, 0.49, 0.45, 0.49, 0.45, 0.49, 0.45]);
  expect((await pose(desktop)).happy, 'small cursor corrections are not petting').toBe(false);

  await desktop.clock.runFor(700);
  await stroke([0.4, 0.52, 0.4, 0.52]);
  expect((await pose(desktop)).happy, 'two reversals are not enough').toBe(false);
  await stroke([0.4]);
  await desktop.clock.runFor(200);
  const petted = await pose(desktop);
  expect(petted.happy, 'repeated head strokes trigger petting').toBe(true);
  expect(petted.eyeSmile).toBeGreaterThan(0.7);
});

test('an idle desktop pet falls asleep and wakes on input', async ({ desktop }) => {
  expect((await pose(desktop)).sleep).toBeLessThan(0.05);
  await desktop.clock.fastForward(28_500);
  await desktop.clock.runFor(1500);
  expect((await pose(desktop)).sleep).toBeGreaterThan(0.75);

  await emit(desktop, 'kuro-input', { kind: 'keyDown', vk: 65, repeat: false });
  await desktop.clock.runFor(600);
  expect((await pose(desktop)).sleep, 'a key press wakes the sleeping pet').toBeLessThan(0.1);
});

test('low quota skips pointer dizziness but keeps gaze, mouse movement and petting', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.quota = { epoch: 1, provider: 'codex', windows: [
      { minutes: 300, remaining: 20, resetsAt: Math.floor(Date.now() / 1000) + 3600 },
    ] };
    window.desktopTest.patchSettings({ companionEnabled: true, allowCodexQuotaHttp: true });
  });
  await desktop.clock.runFor(200);
  expect((await pose(desktop)).quota?.fatigue).toBe(1);
  await sweepGaze(desktop, 6);
  const tracked = await pose(desktop);
  expect(tracked.lookPointer).not.toBeNull();
  expect(tracked.dizzy).toBeUndefined();
  expect(tracked.quota).toMatchObject({ alarm: 1, fatigue: 1, hair: 1 });
  await movePointer(desktop, [.35, .65, .35, .65]);
  expect((await pose(desktop)).mouseReach).toBeGreaterThan(.8);
  await sweepGaze(desktop, 6, 280, .49, true);
  expect((await pose(desktop)).dizzy).toBeUndefined();
  expect((await pose(desktop)).quota).toMatchObject({ fatigue: 1, hair: 1 });
  for (const relX of [.4, .52, .4, .52, .4, .52]) {
    await emit(desktop, 'kuro-cursor', { relX, relY: .37, overFufu: true });
    await desktop.clock.runFor(45);
  }
  expect(await pose(desktop)).toMatchObject({ happy: true, quota: { alarm: 1, fatigue: 0, hair: 0 } });
});
