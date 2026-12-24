import { expect } from '@playwright/test';
import { calls, emit, pose, test } from './desktopFixture';

test('download progress updates the toast without reopening it after dismissal', async ({ desktop }) => {
  const toast = desktop.locator('#update-toast');
  const text = desktop.locator('#update-toast-text');
  await emit(desktop, 'kuro-update-status', {
    stage: 'downloading', message: '正在连接 GitHub 下载 v1.3.0…', info: null,
  });
  await expect(toast).toBeVisible();

  await emit(desktop, 'kuro-update-status', {
    stage: 'download_progress', message: '30% · 34 KiB/s', info: null,
  });
  await expect(text).toHaveText('⏳ 30% · 34 KiB/s');

  await desktop.locator('#btn-toast-close').click();
  await emit(desktop, 'kuro-update-status', {
    stage: 'download_progress', message: '下载中断，正在续传…', info: null,
  });
  await expect(toast).toBeHidden();
});

test('a download handed to the browser clears the busy message', async ({ desktop }) => {
  await emit(desktop, 'kuro-update-status', {
    stage: 'downloading', message: '正在下载…', info: null,
  });
  await emit(desktop, 'kuro-update-status', {
    stage: 'browser_download', message: '已在浏览器打开 v1.3.0 下载', info: null,
  });
  await expect(desktop.locator('#update-toast-text')).toHaveText('已在浏览器打开 v1.3.0 下载');
});

test('a downloaded Linux package is shown as ready for manual installation', async ({ desktop }) => {
  await emit(desktop, 'kuro-update-status', {
    stage: 'downloading', message: '正在下载…', info: null,
  });
  await emit(desktop, 'kuro-update-status', {
    stage: 'downloaded', message: '安装包已保存到下载目录的 KuroFufu 文件夹', info: null,
  });
  await expect(desktop.locator('#update-toast-text')).toHaveText('安装包已保存到下载目录的 KuroFufu 文件夹');
});

test('the menu retries failed checks and only offers the release page for an unverified asset', async ({ desktop }) => {
  await desktop.goto('/menu.html');
  await desktop.evaluate(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const original = bridge.invoke;
    let attempt = 0;
    bridge.invoke = async (command: string, args: Record<string, unknown>) => {
      if (command === 'check_for_update') {
        if (!attempt++) throw new Error('both sources unreachable');
        return {
          currentVersion: '1.6.0', latestVersion: '1.7.0', hasUpdate: true, downloadUrl: null,
          releaseUrl: 'https://github.com/hls333555/kurofufu/releases/tag/v1.7.0',
        };
      }
      if (command === 'open_release_page' || command === 'install_update') {
        window.desktopTest.calls.push({ command, args });
      }
      return original(command, args);
    };
  });
  const button = desktop.locator('#btn-check-update');
  await button.click();
  await expect(button).toContainText('检查失败，点击重试');
  await button.click();
  await expect(button).toContainText('打开发布页 · v1.7.0');
  await button.click();
  const actions = await desktop.evaluate(() => window.desktopTest.calls.filter(
    c => c.command === 'open_release_page' || c.command === 'install_update'));
  expect(actions).toEqual([{
    command: 'open_release_page', args: { url: 'https://github.com/hls333555/kurofufu/releases/tag/v1.7.0' },
  }]);
});

test('finishing a Linux download or passing it to the browser releases the menu button', async ({ desktop }) => {
  await desktop.goto('/menu.html');
  const button = desktop.locator('#btn-check-update');
  await expect(button).toContainText('检查更新');
  await desktop.evaluate(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const original = bridge.invoke;
    bridge.invoke = async (name: string, args: unknown) => name === 'check_for_update'
      ? { currentVersion: '1.1.0', latestVersion: '1.1.0', hasUpdate: false }
      : original(name, args);
  });
  for (const stage of ['downloaded', 'browser_download']) {
    await emit(desktop, 'kuro-update-status', { stage: 'downloading', message: '正在下载' });
    await expect(button).toContainText('更新中');
    await emit(desktop, 'kuro-update-status', { stage, message: '完成' });
    await expect(button).toContainText('检查更新');
    await button.click();
    await expect(button).toContainText('✓ v1.1.0');
  }
});

const release = {
  hasUpdate: true, latestVersion: '2.0.0', currentVersion: '1.1.0', installKind: 'macos-app',
  assetSize: 1000, assetName: 'KuroFufu.app.tar.gz', downloadUrl: 'https://example.invalid/package',
};
const offer = { stage: 'available', info: release };

test('update banner resizes keep the last keyboard frame anchored between renders', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ scale: .66, companionEnabled: true }));
  const resize = async (height: number) => {
    await desktop.setViewportSize({ width: 277, height });
    await expect.poll(() => desktop.evaluate(() =>
      document.querySelector<HTMLCanvasElement>('#pet-canvas')!.height)).toBe(height);
  };
  const keyboard = () => desktop.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('#pet-canvas')!;
    const pixels = c.getContext('2d')!.getImageData(0, c.height - 80, c.width, 80).data;
    let opaque = 0;
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 200) opaque++;
    return opaque;
  });
  await resize(378);
  await emit(desktop, 'kuro-update-status', offer);
  await desktop.clock.runFor(900);
  await desktop.locator('#btn-toast-install').click();
  await desktop.clock.runFor(300);
  const before = await keyboard();
  expect(before).toBeGreaterThan(5000);
  // No RAF between the native resize and the next compositor paint.
  for (const height of [329, 378, 329]) {
    await resize(height);
    expect(await keyboard()).toBe(before);
  }
  await desktop.evaluate(() => window.dispatchEvent(new Event('resize')));
  expect(await keyboard()).toBe(before);
});
const reading = { status: 'reading', source: 'Codex', ttlMs: 90000, revision: 1 };

test('an invisible banner and a falling plug cannot start a download', async ({ desktop }) => {
  await emit(desktop, 'kuro-update-status', offer);
  const banner = desktop.locator('#update-toast');
  await banner.evaluate(el => {
    const animation = el.getAnimations()[0];
    animation.pause();
    animation.currentTime = 0;
  });
  await desktop.clock.runFor(80);
  const button = desktop.locator('#btn-toast-install');
  const box = await button.boundingBox();
  expect(await desktop.locator('#update-toast').evaluate(el => getComputedStyle(el).opacity)).toBe('0');
  await desktop.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await desktop.mouse.click(48, 115);
  expect(await calls(desktop, 'install_update')).toHaveLength(0);
  await desktop.clock.runFor(750);
  await expect(desktop.locator('#update-plug')).toBeHidden();
  expect((await calls(desktop, 'set_update_plug')).some(call => call.args.bounds)).toBe(false);
  await banner.evaluate(el => el.getAnimations()[0].play());
  await desktop.clock.runFor(500);
  await expect(desktop.locator('#update-plug')).toBeVisible();
  expect((await calls(desktop, 'set_update_plug')).some(call => call.args.bounds)).toBe(true);
  await button.click();
  expect(await calls(desktop, 'install_update')).toHaveLength(1);
});

test('reopening the menu preserves a busy transfer until a terminal event', async ({ desktop }) => {
  await desktop.goto('/menu.html');
  const button = desktop.locator('#btn-check-update');
  await expect(button).toContainText('检查更新');
  for (const stage of ['downloading', 'verifying', 'installing']) {
    await emit(desktop, 'kuro-update-status', { stage, info: release });
    await emit(desktop, 'kuro-menu-opened', null);
    await emit(desktop, 'kuro-update-status', offer);
    await expect(button).toContainText('更新中');
    await expect(button).toBeDisabled();
  }
  await emit(desktop, 'kuro-update-status', { stage: 'error', message: 'tray check failed' });
  await expect(button).toBeDisabled();
  await emit(desktop, 'kuro-update-status', { stage: 'install_error' });
  await expect(button).toBeEnabled();
  await expect(button).toContainText('升级 v2.0.0');
});

test('a newly created menu recovers an ongoing download from the native lock', async ({ desktop }) => {
  await desktop.goto('/menu.html?installing=1');
  const button = desktop.locator('#btn-check-update');
  await expect(button).toBeDisabled();
  await expect(button).toContainText('更新中');
  await emit(desktop, 'kuro-update-status', { stage: 'downloaded' });
  await expect(button).toBeEnabled();
});

test('a fast verified download still pulls, lights, celebrates and retracts before the single release', async ({ desktop }) => {
  await emit(desktop, 'kuro-update-status', offer);
  await desktop.clock.runFor(1200);
  expect((await pose(desktop)).update?.elapsed).toBe(-1);
  expect(await calls(desktop, 'install_update')).toHaveLength(0);
  await desktop.locator('#btn-toast-install').click();
  await emit(desktop, 'kuro-install-request', release);
  await emit(desktop, 'kuro-update-status', { stage: 'downloading', info: release });
  await emit(desktop, 'kuro-update-ready', 72);
  await desktop.clock.runFor(1550);
  expect(await calls(desktop, 'install_update')).toHaveLength(1);
  expect((await pose(desktop)).update).toMatchObject({ level: 0, exclusive: true });
  await desktop.clock.runFor(2200);
  const charge = (await pose(desktop)).update!.level;
  expect(charge).toBeGreaterThan(.2);
  expect(charge).toBeLessThan(.95);
  await desktop.clock.runFor(1300);
  expect(await pose(desktop)).toMatchObject({ eyeSmile: 1, update: { level: 1 } });
  await desktop.clock.runFor(1480);
  expect((await pose(desktop)).update?.exit).toBeGreaterThan(.25);
  expect(await calls(desktop, 'finish_update_animation')).toHaveLength(0);
  await desktop.clock.runFor(850);
  expect((await pose(desktop)).update).toBeUndefined();
  expect(await calls(desktop, 'finish_update_animation')).toEqual([{ command: 'finish_update_animation', args: { id: 72 } }]);
});

test('a manual request can reoffer a dismissed release and the hanging plug starts a real progress track', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-companion', [reading]);
  await desktop.clock.runFor(1200);
  await emit(desktop, 'kuro-update-status', offer);
  await desktop.clock.runFor(1100);
  expect((await pose(desktop)).reading?.reach).toBe(1);
  await desktop.locator('#btn-toast-close').click();
  await desktop.clock.runFor(950);
  await emit(desktop, 'kuro-update-status', offer);
  await expect(desktop.locator('#update-toast')).toBeHidden();
  await emit(desktop, 'kuro-update-status', { ...offer, stage: 'manual_available' });
  await desktop.clock.runFor(1300);
  await desktop.locator('#update-plug').click();
  await emit(desktop, 'kuro-update-status', { stage: 'download_progress', fraction: .34 });
  await desktop.clock.runFor(1400);
  expect((await pose(desktop)).reading).toBeUndefined();
  await desktop.clock.runFor(3900);
  expect(await pose(desktop)).toMatchObject({ reading: { reach: 1 }, update: { level: .34, exclusive: false } });
  await emit(desktop, 'kuro-input', { kind: 'keyDown', vk: 65, repeat: false });
  await desktop.clock.runFor(120);
  expect((await pose(desktop)).reading).toBeUndefined();
  await emit(desktop, 'kuro-input', { kind: 'keyUp', vk: 65 });
  await emit(desktop, 'kuro-update-status', { stage: 'verifying' });
  await desktop.clock.runFor(800);
  expect((await pose(desktop)).update).toMatchObject({ level: 1, verifying: true, finish: -1 });
  expect(await calls(desktop, 'finish_update_animation')).toHaveLength(0);
});

test('update prompts sit above the native list and leave its expanded state alone', async ({ desktop }) => {
  await desktop.setViewportSize({ width: 420, height: 620 });
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-codex-threads', ['a', 'b', 'c'].map(id => ({ id, title: id, status: 'running' })));
  await emit(desktop, 'kuro-update-status', offer);
  await desktop.clock.runFor(400);
  for (const selector of ['#update-toast', '#btn-toast-install']) {
    expect(await desktop.locator(selector).evaluate(el =>
      parseFloat(getComputedStyle(el).borderTopLeftRadius) >= el.offsetHeight / 2)).toBe(true);
  }
  const panel = desktop.locator('.codex-stack-panel');
  const banner = await desktop.locator('#update-toast').evaluate(el => ({ y: el.offsetTop, height: el.offsetHeight }));
  expect((await panel.boundingBox())!.y - banner.y - banner.height).toBeCloseTo(9);
  await desktop.locator('.codex-stack-toggle').click();
  expect((await panel.boundingBox())!.y - banner.y - banner.height).toBeCloseTo(9 + 90 + 6);
  await desktop.locator('#btn-toast-install').click();
  await expect(desktop.locator('.codex-stack-toggle')).toHaveAttribute('aria-expanded', 'true');
  await desktop.clock.runFor(450);
  await expect.poll(async () => (await panel.boundingBox())!.y).toBe(1);
});

test('sleep and password privacy defer an automatic offer without waking Fufu', async ({ desktop }) => {
  await desktop.clock.fastForward(30000);
  await desktop.clock.runFor(1500);
  await emit(desktop, 'kuro-update-status', offer);
  await desktop.clock.runFor(800);
  expect((await pose(desktop)).sleep).toBeGreaterThan(.75);
  await expect(desktop.locator('#update-toast')).toBeHidden();
  await emit(desktop, 'kuro-privacy', true);
  await desktop.clock.runFor(1200);
  await expect(desktop.locator('#update-plug')).toBeHidden();
  await emit(desktop, 'kuro-privacy', false);
  await desktop.clock.runFor(1250);
  await expect(desktop.locator('#update-toast')).toBeVisible();
});

test('an install error never releases the installer or plays the happy finish', async ({ desktop }) => {
  await desktop.evaluate(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const orig = bridge.invoke;
    bridge.invoke = (cmd: string, args: unknown) => cmd === 'install_update'
      ? Promise.reject('checksum mismatch') : orig(cmd, args);
  });
  await emit(desktop, 'kuro-install-request', release);
  await desktop.clock.runFor(3300);
  expect((await pose(desktop)).update).toMatchObject({ failed: true, level: 0 });
  await expect(desktop.locator('#update-toast')).toContainText('checksum mismatch');
  await desktop.clock.runFor(2000);
  expect((await pose(desktop)).update).toBeUndefined();
  expect(await calls(desktop, 'finish_update_animation')).toHaveLength(0);
});

test('the minimized offer can be reopened from the plug and stays dismissed across privacy', async ({ desktop }) => {
  await emit(desktop, 'kuro-update-status', offer);
  await desktop.clock.runFor(1300);
  await desktop.clock.fastForward(15100);
  const plug = desktop.locator('#update-plug');
  const toast = desktop.locator('#update-toast');
  await expect(plug).toBeVisible();
  await expect(toast).toBeHidden();
  await emit(desktop, 'kuro-privacy', true);
  await expect(plug).toBeHidden();
  await emit(desktop, 'kuro-privacy', false);
  await expect(plug).toBeVisible();
  await plug.hover();
  await expect(toast).toBeVisible();
  expect(await calls(desktop, 'install_update')).toHaveLength(0);
});

test('a protected result finishes its protected interval before the pull, privacy pauses release', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-companion', [{ ...reading, status: 'done' }]);
  await desktop.clock.runFor(350);
  expect((await pose(desktop)).completionLight).toBe(1);
  await emit(desktop, 'kuro-install-request', release);
  await emit(desktop, 'kuro-update-ready', 14);
  await desktop.clock.runFor(430);
  expect(await pose(desktop)).toMatchObject({ completionLight: 1, update: { exclusive: false } });
  await desktop.clock.runFor(1200);
  expect((await pose(desktop)).update?.exclusive).toBe(true);
  await emit(desktop, 'kuro-privacy', true);
  await desktop.clock.runFor(500);
  expect((await pose(desktop)).update).toBeUndefined();
  await desktop.clock.fastForward(9000);
  expect(await calls(desktop, 'finish_update_animation')).toHaveLength(0);
  await emit(desktop, 'kuro-privacy', false);
  await desktop.clock.runFor(1000);
  expect((await pose(desktop)).update?.elapsed).toBeLessThan(2.3);
  expect(await calls(desktop, 'finish_update_animation')).toHaveLength(0);
});

test('an active quota alarm survives the update and returns without replaying the warning', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.quota = { provider: 'codex', epoch: 1, windows: [
      { minutes: 300, remaining: 19, resetsAt: 4000000000 },
    ] };
    window.desktopTest.patchSettings({ companionEnabled: true, allowCodexQuotaHttp: true });
  });
  await desktop.clock.runFor(500);
  expect((await pose(desktop)).quota?.alarm).toBe(1);
  await emit(desktop, 'kuro-install-request', { ...release, installKind: 'linux-deb-amd64', assetName: 'file.deb' });
  await desktop.clock.runFor(3000);
  expect((await pose(desktop)).quota).toBeUndefined();
  await emit(desktop, 'kuro-update-ready', 7);
  await desktop.clock.runFor(4500);
  await emit(desktop, 'kuro-update-status', { stage: 'downloaded', message: '手动安装' });
  expect((await pose(desktop)).quota).toMatchObject({ alarm: 1, battery: 0 });
  expect(await desktop.evaluate(() => localStorage.getItem('kurofufu_installing_version'))).toBeNull();
});

test('the detached menu leaves notification to the native worker and forwards only confirmed installs', async ({ desktop }) => {
  await desktop.goto('/menu.html');
  await desktop.evaluate(info => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const original = bridge.invoke;
    bridge.invoke = (cmd: string, args: unknown) =>
      cmd === 'check_for_update' ? Promise.resolve(info) : original(cmd, args);
  }, release);
  const button = desktop.locator('#btn-check-update');
  await button.click();
  const messages = () => calls(desktop, 'plugin:event|emit_to');
  await expect(button).toContainText('升级 v2.0.0');
  expect(await messages()).toHaveLength(0);
  await button.evaluate(el => el.click());
  expect(await messages()).toContainEqual(expect.objectContaining({
    args: expect.objectContaining({ event: 'kuro-install-request', payload: release }),
  }));
  expect(await calls(desktop, 'install_update')).toHaveLength(0);
});

test('late fallback results cannot downgrade a working offer or its minimized plug', async ({ desktop }) => {
  const good = { ...release, assetPriority: 3 };
  const missing = { ...release, downloadUrl: null, assetName: null, assetPriority: 0 };
  const dmg = { ...release, assetName: 'KuroFufu-v2.0.0-macos-arm64.dmg', assetPriority: 1 };
  const plug = desktop.locator('#update-plug');
  const install = desktop.locator('#btn-toast-install');
  await emit(desktop, 'kuro-update-status', { stage: 'manual_available', info: good });
  await desktop.clock.runFor(1300);
  for (const info of [missing, dmg]) {
    await emit(desktop, 'kuro-update-status', { stage: 'available', info });
    await expect(install).toBeVisible();
    await expect(plug).toBeVisible();
  }
  await desktop.clock.fastForward(15100);
  await expect(install).toBeHidden();
  await emit(desktop, 'kuro-update-status', { stage: 'available', info: missing });
  await plug.hover();
  await expect(install).toBeVisible();
  await expect(plug).toBeVisible();
  await emit(desktop, 'kuro-update-status', { stage: 'available', info: { ...missing, latestVersion: '2.1.0' } });
  await expect(plug).toBeHidden();
  await expect(desktop.locator('#btn-toast-open')).toBeVisible();
});

test('a stale menu snapshot cannot replace the preferred installer', async ({ desktop }) => {
  await desktop.goto('/menu.html');
  const button = desktop.locator('#btn-check-update');
  await expect(button).toContainText('检查更新');
  await emit(desktop, 'kuro-update-status', offer);
  await emit(desktop, 'kuro-update-status', { ...offer, info: { ...release, assetName: null, downloadUrl: null } });
  await expect(button).toContainText('升级 v2.0.0');
  await button.click();
  expect(await calls(desktop, 'plugin:event|emit_to')).toContainEqual(expect.objectContaining({
    args: expect.objectContaining({ event: 'kuro-install-request', payload: release }),
  }));
});

test('update restart waits for saved settings before showing the first frame', async ({ desktop }) => {
  await desktop.evaluate(() => localStorage.setItem('kurofufu_installing_version', '1.1.0'));
  await desktop.addInitScript(() => {
    document.addEventListener('readystatechange', () => {
      if (document.readyState !== 'interactive') return;
      const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
      const invoke = bridge.invoke.bind(bridge);
      bridge.invoke = async (command: string, args: unknown) => {
        if (command !== 'get_settings') return invoke(command, args);
        const settings = await invoke(command, args);
        await new Promise<void>(resolve => { bridge.resumeSettings = resolve; });
        return { ...settings, scale: .66 };
      };
    });
  });
  await desktop.reload();
  await expect.poll(() => desktop.evaluate(() =>
    typeof Reflect.get(window, '__TAURI_INTERNALS__').resumeSettings)).toBe('function');
  await desktop.clock.runFor(250);
  expect(await desktop.evaluate(() => document.body.style.opacity)).toBe('0');
  expect(await desktop.evaluate(() => window.desktopFrames ?? 0)).toBe(0);
  await desktop.evaluate(() => Reflect.get(window, '__TAURI_INTERNALS__').resumeSettings());
  await expect(desktop.locator('#update-toast')).toHaveText(/已更新至 v1.1.0/);
  await desktop.clock.runFor(250);
  expect(await desktop.evaluate(() => window.desktopFrames ?? 0)).toBeGreaterThan(0);
});

test('only a matching installed version produces a one-shot receipt on the next launch', async ({ desktop }) => {
  const banner = desktop.locator('#update-toast');
  await desktop.evaluate(() => localStorage.setItem('kurofufu_installing_version', '2.0.0'));
  await desktop.reload();
  await expect.poll(() => desktop.evaluate(() => localStorage.getItem('kurofufu_installing_version'))).toBeNull();
  await expect(banner).toBeHidden();
  await desktop.evaluate(() => localStorage.setItem('kurofufu_installing_version', '1.1.0'));
  await desktop.reload();
  await expect(banner).toHaveText(/已更新至 v1.1.0/);
  expect(await banner.evaluate(el =>
    parseFloat(getComputedStyle(el).borderTopLeftRadius) >= el.offsetHeight / 2)).toBe(true);
  await desktop.reload();
  await expect(banner).toBeHidden();
  expect(await desktop.evaluate(() => localStorage.getItem('kurofufu_installing_version'))).toBeNull();
});

test('browser-only packages do not simulate a cable transfer', async ({ desktop }) => {
  await emit(desktop, 'kuro-update-status', { stage: 'available', info: {
    ...release, assetName: 'KuroFufu-Win7.zip', installKind: 'windows-win7',
  } });
  await desktop.clock.runFor(1100);
  await expect(desktop.locator('#update-plug')).toBeHidden();
  await desktop.locator('#btn-toast-install').click();
  await emit(desktop, 'kuro-update-status', { stage: 'browser_download', message: '浏览器下载' });
  await desktop.clock.runFor(300);
  expect((await pose(desktop)).update).toBeUndefined();
  await expect(desktop.locator('#update-toast-text')).toHaveText('浏览器下载');
});

test('the cable emerges inside the flat edge of the session card and the plug stays clickable', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.quota = { provider: 'codex', epoch: 1, windows: [
      { minutes: 300, remaining: 72, resetsAt: 4000000000 },
      { minutes: 10080, remaining: 54, resetsAt: 4000000000 },
    ] };
    window.desktopTest.patchSettings({ companionEnabled: true, allowCodexQuotaHttp: true, scale: .81 });
  });
  await emit(desktop, 'kuro-codex-threads', ['a', 'b', 'c'].map(id => ({ id, title: id, status: 'running' })));
  await desktop.setViewportSize({ width: 340, height: 437 });
  await emit(desktop, 'kuro-update-status', offer);
  await desktop.clock.runFor(1550);
  for (const [layout, scale] of [['65', .81], ['65', .85], ['65', 1], ['65', 1.5], ['108', 1], ['108', 1.5]] as const) {
    const wide = layout === '108';
    await desktop.evaluate(({ layout, scale }) => window.desktopTest.patchSettings({ keyboardLayout: layout, scale }), { layout, scale });
    await desktop.setViewportSize({
      width: Math.round((wide ? 540 : 420) * scale),
      height: Math.round((wide ? 402 : 386) * scale + 124),
    });
    // The browser posts resize asynchronously. Wait for the backing store
    // to be resized before advancing the paused render clock.
    await expect.poll(() => desktop.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('#pet-canvas')!;
      return canvas.width === innerWidth && canvas.height === innerHeight;
    })).toBe(true);
    await desktop.clock.runFor(350);
    const result = await desktop.evaluate(() => {
      const panel = document.querySelector('.codex-stack-panel')!.getBoundingClientRect();
      const target = document.querySelector('#update-plug')!.getBoundingClientRect();
      const canvas = document.querySelector<HTMLCanvasElement>('#pet-canvas')!;
      const ctx = canvas.getContext('2d')!;
      const row = ctx.getImageData(0, Math.ceil(panel.bottom) + 1, canvas.width, 1).data;
      const pixels: number[] = [];
      for (let x = 0; x < canvas.width; x++) if (row[4 * x + 3] > 170) pixels.push(x);
      const x = target.left + target.width / 2, y = target.top + target.height / 2;
      return {
        inset: (pixels[0] + pixels[pixels.length - 1]) / 2 - panel.left,
        plugAlpha: ctx.getImageData(x, y, 1, 1).data[3],
        targetX: x - panel.left,
      };
    });
    expect(result.inset, layout + ' @ ' + scale).toBeGreaterThan(16);
    expect(result.plugAlpha).toBeGreaterThan(180);
    if (scale === .81) {
      // The 356px-wide reference places the lead 22px from the left
      // and the swinging connector about 29px inside the card.
      expect(Math.abs(result.inset - 22)).toBeLessThan(3);
      expect(Math.abs(result.targetX - 29)).toBeLessThan(3);
    }
  }
});
