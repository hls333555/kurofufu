import { expect, type Page } from '@playwright/test';
import { emit, pose, test } from './desktopFixture';

async function movePointer(page: Page, positions: number[]) {
  for (const nx of positions) {
    await emit(page, 'kuro-input', { kind: 'mouseMove', nx, ny: 0.5 });
    await page.clock.runFor(24);
  }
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

test('only a back-and-forth shake triggers star eyes and an open mouth', async ({ desktop }) => {
  await movePointer(desktop, [0.23, 0.29, 0.35, 0.41, 0.47, 0.53, 0.59, 0.65]);
  await desktop.clock.runFor(220);
  expect((await pose(desktop)).starEyes, 'fast travel in one direction is not a shake').toBe(0);

  await movePointer(desktop, [0.4, 0.6, 0.4, 0.6, 0.4, 0.6, 0.4, 0.6, 0.4, 0.6]);
  await desktop.clock.runFor(460);
  const excited = await pose(desktop);
  expect(excited.starEyes, 'repeated reversals trigger star eyes').toBeGreaterThan(0.8);
  expect(excited.mouthOpen, 'the mouth opens with star eyes').toBeGreaterThan(1.2);

  await desktop.clock.runFor(2900);
  expect((await pose(desktop)).starEyes).toBeLessThan(0.05);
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

  await stroke([0.4, 0.52, 0.4, 0.52, 0.4]);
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
