import { expect } from '@playwright/test';
import { calls, emit, pose, test } from './desktopFixture';

const status = (status: string, revision = 1, ttlMs = 9000, source = 'Codex') => ({ status, revision, ttlMs, source });
const integrationModeName = 'AI 联动模式';
const betaModeName = `${integrationModeName} 测试版`;
const supportScope = '目前仅验证 Codex，其他 Agent 尚未测试。';
const portInUseMessage = `无法开启 ${integrationModeName}。端口 27422 已被占用。`;

test('menu copies a complete AI setup request for the selected client', async ({ desktop }) => {
  await desktop.goto('/menu.html');
  await desktop.getByRole('tab', { name: '⚙️ 系统设置', exact: true }).click();
  await desktop.getByRole('button', { name: integrationModeName }).click();
  const copy = desktop.getByRole('button', { name: '发给 AI 自动配置' });
  const hook = desktop.locator('#companion-hook-status');
  await expect(hook).toContainText('等待 Codex Hook');
  await copy.click();
  await expect(hook).toContainText('等待 Codex Hook');

  const clipboard = () => desktop.evaluate(() => window.desktopTest.clipboardText);
  const codex = await clipboard();
  expect(codex).toContain('请直接在这台电脑为 Codex');
  expect(codex).toContain(`KuroFufu 的「${integrationModeName}」`);
  expect(codex).toContain(`开启 Fufu 的「${integrationModeName}」`);
  expect(codex).toContain('~/.codex/hooks.json');
  expect(codex).toContain('保留已有设置、其他 hook 和现有顺序');
  expect(codex).toContain('跳过等价的 KuroFufu 命令');
  expect(codex).toContain('审核并信任');
  expect(codex).toContain('HTTP 测试只检查本机监听');
  expect(codex).toContain('CODEX_HOME');
  expect(codex).toContain('127.0.0.1:27422/agent/event');
  const jsonBlock = codex.split('```')[1].replace(/^json\n/, '');
  expect(JSON.parse(jsonBlock).hooks.Stop[0].hooks[0].command).toContain('--hook codex Stop');
  await expect(desktop.locator('#companion-copy-status')).toHaveText('已复制，粘贴到所选 AI 的聊天');
  await emit(desktop, 'kuro-codex-hook-verified', true);
  await expect(hook).toHaveText('已收到 Codex Hook。');

  await desktop.locator('#companion-provider').selectOption('doubao');
  await expect(hook).toBeHidden();
  await copy.click();
  const doubao = await clipboard();
  expect(doubao).toContain('请直接在这台电脑为 豆包工作版');
  expect(doubao).toContain(`KuroFufu 的「${integrationModeName}」`);
  expect(doubao).toContain('POST http://127.0.0.1:27422/agent/event');
  expect(doubao).not.toContain('~/.codex/hooks.json');
});

test.describe('Windows Codex setup', () => {
  test.use({ quickLaunchTarget: { platform: 'Win32', path: 'C:\\Program Files\\KuroFufu\\KuroFufu.exe' } });

  test('copied setup replaces older KuroFufu handlers and asks to trust the new ones', async ({ desktop }) => {
    await desktop.goto('/menu.html');
    await desktop.getByRole('tab', { name: '⚙️ 系统设置', exact: true }).click();
    await desktop.getByRole('button', { name: integrationModeName }).click();
    await desktop.getByRole('button', { name: '发给 AI 自动配置' }).click();
    const copied = await desktop.evaluate(() => window.desktopTest.clipboardText);
    expect(copied).toContain('替换同一事件的旧 KuroFufu handler');
    expect(copied).toContain('已经用 & 调用同一安装路径和事件的条目可以保留');
    expect(copied).toContain('其他 Hook 原样保留');
    expect(copied).toContain('审核并信任');
    const setup = JSON.parse(copied.split('```')[1].replace(/^json\n/, ''));
    expect(setup.hooks.Stop[0].hooks[0].command).toBe("&'C:\\Program Files\\KuroFufu\\KuroFufu.exe' --hook codex Stop");
  });
});

test('companion status follows the setting and password privacy, including events received during privacy', async ({ desktop }) => {
  const live = desktop.locator('#companion-live');
  await emit(desktop, 'kuro-companion', [status('reading')]);
  await expect(live).toBeEmpty();

  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-companion', [status('reading')]);
  await expect(live).toHaveText('Codex · 读代码');

  await emit(desktop, 'kuro-privacy', true);
  await emit(desktop, 'kuro-companion', [status('done', 2, 500)]);
  await expect(live).toBeEmpty();
  await emit(desktop, 'kuro-privacy', false);
  await expect(live).toHaveText('Codex · 任务完成');

  await desktop.clock.runFor(550);
  await expect(live).toBeEmpty();
  await emit(desktop, 'kuro-companion', [status('waiting', 3, 9000, 'Claude Code')]);
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: false }));
  await expect(live).toBeEmpty();
});

test('unsupported phases leave the pose alone and completion lights up the star-eye expression', async ({ desktop }) => {
  await desktop.evaluate(() => {
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (value, ...args: number[]) {
      if (value.startsWith('Codex · ') || value.startsWith('Claude Code · ')) {
        document.documentElement.dataset.floatingAgentStatus = value;
      }
      Reflect.apply(fillText, this, [value, ...args]);
    };
    const stroke = CanvasRenderingContext2D.prototype.stroke;
    CanvasRenderingContext2D.prototype.stroke = function () {
      if (this.strokeStyle === '#dd943f' && this.globalAlpha > 0.95) {
        document.documentElement.dataset.fullCompletionStar = 'true';
      }
      Reflect.apply(stroke, this, Array.from(arguments));
    };
    window.desktopTest.patchSettings({ companionEnabled: true });
  });
  await emit(desktop, 'kuro-companion', [status('waiting', 1, 9000, 'Claude Code'), status('running', 2)]);
  await desktop.clock.runFor(215);
  const waiting = await pose(desktop);
  expect(waiting.mouthOpen).toBeLessThan(0.62);
  expect(waiting.left).toBeNull();
  expect(waiting.running).toBeUndefined();

  await emit(desktop, 'kuro-companion', [status('error', 3, 9000, 'Claude Code')]);
  await desktop.clock.runFor(215);
  expect((await pose(desktop)).annoyed).toBe(0);
  expect((await pose(desktop)).errorTrouble).toBeUndefined();

  await emit(desktop, 'kuro-companion', [status('done', 4)]);
  await desktop.clock.runFor(1050);
  expect(await pose(desktop)).toMatchObject({ completionLight: 1, starEyes: 0, eyeClose: 0, mouthOpen: 1.65 });
  await expect(desktop.locator('html')).toHaveAttribute('data-full-completion-star', 'true');
  await desktop.clock.runFor(1260);
  expect(await pose(desktop)).toMatchObject({ completionLight: 1, mouthOpen: 1.65 });
  await desktop.clock.runFor(440);
  expect((await pose(desktop)).completionLight).toBeGreaterThan(0);
  expect((await pose(desktop)).completionLight).toBeLessThan(1);
  await desktop.clock.runFor(330);
  expect((await pose(desktop)).completionLight).toBeUndefined();
  expect(await desktop.locator('html').getAttribute('data-floating-agent-status')).toBeNull();
});

test('a completed turn cannot light up again after a burst of other sessions', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const done = { ...status('done', 1, 7000), sessionKey: 1 };
  await emit(desktop, 'kuro-companion', [done]);
  await desktop.clock.runFor(350);
  expect((await pose(desktop)).completionLight).toBe(1);
  await desktop.clock.runFor(2800);
  await desktop.evaluate(({ done, reading }) => {
    for (let revision = 2; revision < 70; revision++) {
      window.desktopTest.emit('kuro-companion', [{ ...reading, revision, sessionKey: 2 }, done]);
    }
  }, { done, reading: status('reading', 2) });
  await desktop.clock.runFor(350);
  expect((await pose(desktop)).completionLight).toBeUndefined();
  await emit(desktop, 'kuro-companion', [{ ...done, revision: 70, sessionKey: 2 }]);
  await desktop.clock.runFor(350);
  expect((await pose(desktop)).completionLight).toBe(1);
});

test('completion survives subsequent work and each completion revision plays once', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const done = { ...status('done', 2), sessionKey: 41 };
  await emit(desktop, 'kuro-companion', [done]);
  await desktop.clock.runFor(310);
  expect((await pose(desktop)).completionLight).toBe(1);

  await emit(desktop, 'kuro-companion', [{ ...status('reading', 3), sessionKey: 42 }, done]);
  await desktop.clock.runFor(850);
  expect(await pose(desktop)).toMatchObject({ completionLight: 1, reading: { reach: 1 } });
  await emit(desktop, 'kuro-input', { kind: 'mouseMove', nx: 0.6, ny: 0.5 });
  await desktop.clock.runFor(180);
  expect((await pose(desktop)).completionLight).toBe(1);

  await emit(desktop, 'kuro-companion', [{ ...status('done', 4), sessionKey: 42 }, done]);
  await desktop.clock.runFor(980);
  expect((await pose(desktop)).completionLight).toBe(1);
  await desktop.clock.runFor(960);
  expect((await pose(desktop)).completionLight).toBe(1);
  await desktop.clock.runFor(2850);
  expect((await pose(desktop)).completionLight).toBeUndefined();
  await emit(desktop, 'kuro-companion', []);
  await emit(desktop, 'kuro-companion', [done]);
  await desktop.clock.runFor(350);
  expect((await pose(desktop)).completionLight).toBeUndefined();
});

for (const [phase, detail] of [['done', 'completionLight'], ['error', 'errorTrouble']] as const) {
  test(`${phase} hands control back to another working session when the result animation ends`, async ({ desktop }) => {
    await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
    const reading = { ...status('reading', 1, 180_000), sessionKey: 41 };
    await emit(desktop, 'kuro-companion', [reading]);
    await desktop.clock.runFor(900);
    expect((await pose(desktop)).reading?.reach).toBe(1);

    await emit(desktop, 'kuro-companion', [{ ...status(phase, 2, 7000), sessionKey: 42 }, reading]);
    await desktop.clock.runFor(900);
    expect((await pose(desktop))[detail]).toBe(1);
    expect((await pose(desktop)).reading).toBeUndefined();

    await desktop.clock.runFor(2700);
    const resumed = await pose(desktop);
    expect(resumed[detail]).toBeUndefined();
    expect(resumed.reading?.reach).toBe(1);
    await expect(desktop.locator('#companion-live')).toHaveAttribute('data-phase', phase);
  });

  test(`${phase} ignores protected keyboard and mouse input, then ends on a later keypress`, async ({ desktop }) => {
    await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
    async function tap() {
      await emit(desktop, 'kuro-input', { kind: 'keyDown', vk: 65, repeat: false });
      await desktop.clock.runFor(50);
      await emit(desktop, 'kuro-input', { kind: 'keyUp', vk: 65 });
    }

    await tap();
    await emit(desktop, 'kuro-companion', [status(phase, 2, 700)]);
    await desktop.clock.runFor(2100);
    expect((await pose(desktop))[detail]).toBeUndefined();
    await desktop.clock.runFor(640);
    expect((await pose(desktop))[detail]).toBe(1);

    await emit(desktop, 'kuro-input', { kind: 'keyDown', vk: 65, repeat: false });
    await emit(desktop, 'kuro-input', { kind: 'mouseMove', nx: 0.7, ny: 0.6 });
    await emit(desktop, 'kuro-input', { kind: 'mouseDown', button: 'left' });
    await emit(desktop, 'kuro-input', { kind: 'mouseWheel', delta: 1 });
    await desktop.clock.runFor(200);
    expect(await pose(desktop)).toMatchObject({ [detail]: 1, left: null, right: null, mouseReach: 0, mouseHeld: false });
    await emit(desktop, 'kuro-input', { kind: 'keyUp', vk: 65 });
    await emit(desktop, 'kuro-input', { kind: 'mouseUp', button: 'left' });
    await desktop.clock.runFor(1050);
    expect((await pose(desktop))[detail]).toBe(1);

    await tap();
    await desktop.clock.runFor(150);
    expect((await pose(desktop))[detail]).toBeUndefined();
    await desktop.clock.runFor(2700);
    expect((await pose(desktop))[detail]).toBeUndefined();
  });
}

test('petting is ignored during protection and ends a completion afterward', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-companion', [status('done')]);
  await desktop.clock.runFor(270);
  async function stroke() {
    for (const relX of [0.4, 0.52, 0.4, 0.52, 0.4, 0.52]) {
      await emit(desktop, 'kuro-cursor', { relX, relY: 0.37, overFufu: true });
      await desktop.clock.runFor(45);
    }
  }
  await stroke();
  expect(await pose(desktop)).toMatchObject({ happy: false, completionLight: 1 });
  await desktop.clock.runFor(880);
  expect((await pose(desktop)).completionLight).toBe(1);
  await stroke();
  expect(await pose(desktop)).toMatchObject({ happy: true });
  expect((await pose(desktop)).completionLight).toBeUndefined();
  await emit(desktop, 'kuro-cursor', { relX: 0.7, relY: 0.4, overFufu: false });
  await desktop.clock.runFor(2700);
  expect((await pose(desktop)).completionLight).toBeUndefined();
});

test('privacy immediately clears a protected result and its queued successor', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-companion', [status('done')]);
  await desktop.clock.runFor(270);
  await emit(desktop, 'kuro-companion', [{ ...status('error', 2), sessionKey: 2 }]);
  expect((await pose(desktop)).completionLight).toBe(1);
  await emit(desktop, 'kuro-privacy', true);
  await desktop.clock.runFor(190);
  expect((await pose(desktop)).completionLight).toBeUndefined();
  await emit(desktop, 'kuro-privacy', false);
  await desktop.clock.runFor(3000);
  expect((await pose(desktop)).errorTrouble).toBeUndefined();
});

test('Codex failure shows round eyes and a moving scribble through resumed work', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.patchSettings({ companionEnabled: true });
    const errorStrokes = new Set<Path2D>();
    const errorScalesAndAngles = new Set<string>();
    const fill = CanvasRenderingContext2D.prototype.fill;
    CanvasRenderingContext2D.prototype.fill = function (...args: unknown[]) {
      if (this.fillStyle === '#fff2e9' && this.globalAlpha > 0.9) {
        document.documentElement.dataset.errorRoundEyes = 'drawn';
      }
      Reflect.apply(fill, this, args);
    };
    const stroke = CanvasRenderingContext2D.prototype.stroke;
    CanvasRenderingContext2D.prototype.stroke = function (path?: Path2D) {
      if (this.canvas.id === 'pet-canvas' && this.strokeStyle === '#050608') {
        document.documentElement.dataset.errorMark = this.globalAlpha > 0.9 ? 'held' : 'fading';
        if (path && this.globalAlpha > 0.98) {
          const { a, b, c, d } = this.getTransform();
          errorStrokes.add(path);
          errorScalesAndAngles.add(JSON.stringify([a, b, c, d]));
          document.documentElement.dataset.errorInkFrames = String(errorStrokes.size);
          document.documentElement.dataset.errorMarkTransforms = String(errorScalesAndAngles.size);
        }
      }
      if (this.strokeStyle === '#513238' && Math.abs(this.lineWidth - 0.075) < 0.001 && this.globalAlpha > 0.9) {
        document.documentElement.dataset.errorOpenMouth = 'drawn';
      }
      if (path) stroke.call(this, path);
      else stroke.call(this);
    };
  });
  const headSize = () => desktop.evaluate(() => window.desktopTest.mask?.width);
  await expect.poll(headSize).toBe(621);
  const chat = { id: 'codex-error-preview', title: '构建桌宠预览', status: 'running' };
  await emit(desktop, 'kuro-codex-threads', [chat, { id: 'other', title: '另一个会话', status: 'completed' }]);
  await emit(desktop, 'kuro-companion', [status('running')]);
  await desktop.clock.runFor(1150);
  await emit(desktop, 'kuro-codex-threads', [{ ...chat, status: 'error' }, { id: 'other', title: '另一个会话', status: 'completed' }]);
  await emit(desktop, 'kuro-companion', [status('error', 2)]);
  const header = desktop.locator('.codex-stack-latest button');
  await expect(header.getByRole('img', { name: '执行出错' })).toHaveText('!');
  await expect(header.locator('.codex-stack-title')).toHaveCSS('color', 'rgb(255, 139, 145)');
  await expect(header.locator('.codex-stack-title')).toHaveCSS('animation-name', 'none');

  await desktop.clock.runFor(190);
  const held = await pose(desktop);
  expect(held.errorTrouble).toBe(1);
  expect(held.errorLean).toBeGreaterThan(0);
  expect(held.errorLean).toBeLessThan(0.6);
  expect(held.annoyed).toBe(0);
  await expect.poll(headSize).toBe(621);
  await expect(desktop.locator('html')).toHaveAttribute('data-error-mark', 'held');
  await expect(desktop.locator('html')).toHaveAttribute('data-error-round-eyes', 'drawn');
  await expect(desktop.locator('html')).toHaveAttribute('data-error-open-mouth', 'drawn');
  await emit(desktop, 'kuro-companion', [status('reading', 3)]);
  await desktop.clock.runFor(1200);
  await emit(desktop, 'kuro-companion', [status('error', 4)]);
  await emit(desktop, 'kuro-companion', [status('reading', 5)]);
  await desktop.clock.runFor(900);
  const still = await pose(desktop);
  expect(still.errorTrouble).toBe(1);
  expect(still.errorFace).toBe(1);
  expect(still.errorLean).toBeGreaterThan(0.9);
  expect(Math.abs(still.bob - held.bob)).toBeGreaterThan(0.01);
  expect(still.reading).toBeUndefined();
  const inkFrames = await desktop.locator('html').getAttribute('data-error-ink-frames');
  expect(Number(inkFrames)).toBe(9);
  await expect(desktop.locator('html')).toHaveAttribute('data-error-mark-transforms', '1');
  await desktop.clock.runFor(290);
  expect((await pose(desktop)).errorTrouble).toBeLessThan(1);
  expect((await pose(desktop)).errorTrouble).toBeGreaterThan(0);
  expect((await pose(desktop)).eyeClose).toBeGreaterThan(0.8);
  await expect(desktop.locator('html')).toHaveAttribute('data-error-mark', 'fading');
  await desktop.clock.runFor(470);
  await emit(desktop, 'kuro-codex-threads', [chat]);
  expect((await pose(desktop)).errorTrouble).toBeUndefined();
  await expect.poll(headSize).toBe(621);
  await expect(header.getByRole('img', { name: '执行出错' })).toHaveCount(0);
  await desktop.clock.runFor(600);
  expect((await pose(desktop)).reading?.reach).toBeGreaterThan(0.85);
});

test('the error reaction slows both tails without stopping their motion', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const tailPhase = async () => {
    const { leftWag, rightWag } = await pose(desktop);
    const sin = rightWag / 0.095;
    const cos = (leftWag / 0.075 - sin * Math.cos(1.5)) / Math.sin(1.5);
    return Math.atan2(sin, cos);
  };
  const phaseAdvance = async () => {
    const before = await tailPhase();
    await desktop.clock.runFor(500);
    const angle = await tailPhase() - before;
    return Math.atan2(Math.sin(angle), Math.cos(angle));
  };
  const idleAdvance = await phaseAdvance();
  await emit(desktop, 'kuro-companion', [status('error')]);
  await desktop.clock.runFor(800);
  expect((await pose(desktop)).errorTrouble).toBe(1);
  const errorAdvance = await phaseAdvance();
  expect(errorAdvance).toBeGreaterThan(idleAdvance * 0.35);
  expect(errorAdvance).toBeLessThan(idleAdvance * 0.7);
});


test('reading swaps the code, file and image boards without lowering the magnifier', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-companion', [status('reading')]);
  await desktop.clock.runFor(750);
  const code = (await pose(desktop)).reading!;
  expect(code).toMatchObject({ kind: 'code', reach: 1 });

  await emit(desktop, 'kuro-companion', [{ ...status('reading', 2), readingKind: 'image' }]);
  await desktop.clock.runFor(75);
  const image = (await pose(desktop)).reading!;
  expect(image).toMatchObject({ kind: 'image', reach: 1 });
  expect(image.scan).toBeGreaterThan(code.scan);

  await emit(desktop, 'kuro-companion', [{ ...status('reading', 3), readingKind: 'file' }]);
  await desktop.clock.runFor(75);
  expect((await pose(desktop)).reading).toMatchObject({ kind: 'file', reach: 1 });

  await emit(desktop, 'kuro-companion', [status('done', 4)]);
  await desktop.clock.runFor(230);
  expect((await pose(desktop)).reading?.kind).toBe('file');
  await desktop.clock.runFor(320);
  expect((await pose(desktop)).reading).toBeUndefined();
});

test('reading raises and sweeps a magnifier, real input preempts it, and changing status lowers it', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-companion', [status('reading')]);
  await desktop.clock.runFor(500);
  const left = (await pose(desktop)).reading;
  expect(left?.reach).toBe(1);
  expect(left?.scan).toBeLessThan(-0.7);
  await desktop.clock.runFor(1500);
  expect((await pose(desktop)).reading?.scan).toBeGreaterThan(0.7);

  await emit(desktop, 'kuro-input', { kind: 'keyDown', vk: 65, repeat: false });
  await desktop.clock.runFor(175);
  const typing = await pose(desktop);
  expect(typing.reading).toBeUndefined();
  expect([typing.left, typing.right]).toContainEqual(expect.objectContaining({ id: 'a', reach: 1 }));
  await emit(desktop, 'kuro-input', { kind: 'keyUp', vk: 65 });
  await desktop.clock.runFor(2950);
  expect((await pose(desktop)).reading?.reach).toBe(1);

  await emit(desktop, 'kuro-companion', []);
  await desktop.clock.runFor(210);
  expect((await pose(desktop)).reading?.reach).toBeLessThan(1);
  expect((await pose(desktop)).reading?.reach).toBeGreaterThan(0);
  await desktop.clock.runFor(250);
  expect((await pose(desktop)).reading).toBeUndefined();
});

for (const phase of ['reading', 'running'] as const) {
  test(`${phase} recovers from pointer input without star eyes`, async ({ desktop }) => {
    await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
    await emit(desktop, 'kuro-companion', [status(phase, 1, 20_000)]);
    await desktop.clock.runFor(950);
    const progress = (frame: Awaited<ReturnType<typeof pose>>) => phase === 'reading'
      ? frame.reading?.reach ?? 0 : frame.running?.opacity ?? 0;
    const active = await pose(desktop);
    expect(progress(active)).toBe(1);

    for (const nx of [0.4, 0.6, 0.4, 0.6, 0.4, 0.6, 0.4, 0.6, 0.4, 0.6]) {
      await emit(desktop, 'kuro-input', { kind: 'mouseMove', nx, ny: 0.5 });
      await desktop.clock.runFor(24);
      expect((await pose(desktop)).starEyes).toBe(0);
    }
    await desktop.clock.runFor(450);
    expect((await pose(desktop)).mouseReach).toBeGreaterThan(0.8);
    expect((await pose(desktop)).starEyes).toBe(0);
    await desktop.clock.runFor(2500);
    const after = await pose(desktop);
    expect(after.starEyes).toBe(0);
    expect(progress(after)).toBe(1);
    if (phase === 'running') expect(after.running!.elapsed).toBeGreaterThan(active.running!.elapsed);
  });
}

test('working taps keys, defers to real keys and resumes after the user stops', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-companion', [status('working')]);
  await desktop.clock.runFor(285);
  const autoTyping = await pose(desktop);
  expect([autoTyping.left, autoTyping.right]).toContainEqual(expect.objectContaining({ id: 'n', reach: 1 }));

  await emit(desktop, 'kuro-input', { kind: 'keyDown', vk: 0x5a, repeat: false });
  await desktop.clock.runFor(175);
  const realTyping = await pose(desktop);
  expect([realTyping.left, realTyping.right].filter(Boolean)).toEqual([expect.objectContaining({ id: 'z', reach: 1 })]);

  await emit(desktop, 'kuro-input', { kind: 'keyUp', vk: 0x5a });
  await desktop.clock.runFor(1900);
  const quiet = await pose(desktop);
  expect([quiet.left, quiet.right]).toEqual([null, null]);

  await desktop.clock.runFor(650);
  const resumed = await pose(desktop);
  expect([resumed.left, resumed.right].filter(Boolean).length).toBeGreaterThan(0);

  await emit(desktop, 'kuro-privacy', true);
  await desktop.clock.runFor(600);
  const paused = await pose(desktop);
  expect([paused.left, paused.right]).toEqual([null, null]);
});


test('writing pauses after both spaces and reviews the completed line', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-companion', [status('working')]);
  const taps: number[] = [];
  for (let ms = 20; ms <= 3000 && taps.length < 10; ms += 20) {
    await desktop.clock.runFor(20);
    const { writing } = await pose(desktop);
    if (writing) expect(writing.reviewing).toBe(false);
    if (writing && writing.count > taps.length) {
      expect(writing).toMatchObject({ count: taps.length + 1, variant: 'negi' });
      taps.push(ms);
    }
  }
  expect(taps).toHaveLength(10);
  for (const [index, tap] of taps.slice(0, -1).entries()) {
    const gap = taps[index + 1] - tap;
    const isSpace = 'negi += 1;'[index] === ' ';
    expect(gap).toBeGreaterThanOrEqual(isSpace ? 520 : 130);
    expect(gap).toBeLessThanOrEqual(isSpace ? 580 : 220);
  }

  await desktop.clock.runFor(1320);
  const reviewing = await pose(desktop);
  expect([reviewing.left, reviewing.right]).toEqual([null, null]);
  expect(reviewing.lookKey).toBeNull();
  expect(reviewing.writing).toMatchObject({ count: 10, reviewing: true });
});

test('companion writing draws smaller keycap bubbles and follows the global setting', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.patchSettings({ companionEnabled: true, showKeyBubbles: true });
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (label, x, y) {
      if (this.canvas.id === 'pet-canvas' && x === 0 && y === -0.5 && this.fillStyle === '#1e2025') {
        const data = document.documentElement.dataset;
        data.writingKeyBubbles += label;
        if (label === 'N') {
          const { a, b } = this.getTransform();
          data.nBubbleScale = String(Math.max(Number(data.nBubbleScale ?? 0), Math.hypot(a, b)));
        }
      }
      Reflect.apply(fillText, this, Array.from(arguments));
    };
    const stroke = CanvasRenderingContext2D.prototype.stroke;
    CanvasRenderingContext2D.prototype.stroke = function () {
      if (this.canvas.id === 'pet-canvas' && this.strokeStyle === '#222429') {
        document.documentElement.dataset.writingKeyBubbles += '␣';
      }
      Reflect.apply(stroke, this, Array.from(arguments));
    };
    document.documentElement.dataset.writingKeyBubbles = '';
  });
  await emit(desktop, 'kuro-companion', [status('working')]);
  await desktop.clock.runFor(1525);
  const root = desktop.locator('html');
  const shown = await root.getAttribute('data-writing-key-bubbles');
  for (const label of ['N', '␣', '⇧', '=']) expect(shown).toContain(label);
  const automaticScale = Number(await root.getAttribute('data-n-bubble-scale'));

  const count = (await pose(desktop)).writing!.count;
  await desktop.evaluate(() => {
    window.desktopTest.patchSettings({ showKeyBubbles: false });
    document.documentElement.dataset.writingKeyBubbles = '';
  });
  await desktop.clock.runFor(460);
  expect((await pose(desktop)).writing!.count).toBeGreaterThan(count);
  await expect(root).toHaveAttribute('data-writing-key-bubbles', '');

  await desktop.evaluate(() => window.desktopTest.patchSettings({ showKeyBubbles: true }));
  await desktop.clock.runFor(715);
  await expect(root).toHaveAttribute('data-writing-key-bubbles', /;/);

  await desktop.evaluate(() => {
    window.desktopTest.patchSettings({ companionEnabled: false });
    document.documentElement.dataset.nBubbleScale = '0';
  });
  await emit(desktop, 'kuro-input', { kind: 'keyDown', vk: 0x4e, repeat: false });
  await desktop.clock.runFor(220);
  await emit(desktop, 'kuro-input', { kind: 'keyUp', vk: 0x4e });
  const manualScale = Number(await root.getAttribute('data-n-bubble-scale'));
  expect(manualScale).toBeGreaterThan(0);
  expect(automaticScale / manualScale).toBeCloseTo(0.75, 1);
});

for (const [variant, chance, panelWidth] of [['negi', 0.75, 186], ['princess', 0.5, 168]] as const) {
  test(`automatic keycaps clear the right panel while typing ${variant}`, async ({ desktop }) => {
    await desktop.evaluate(({ chance, panelWidth }) => {
      Math.random = () => chance;
      window.desktopTest.patchSettings({ companionEnabled: true, showKeyBubbles: true });
      const edges = { count: 0, smallestGap: Infinity };
      Reflect.set(window, 'bubblePanelEdges', edges);
      let panelLeft = Infinity;
      const drawImage = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (image, ...args: number[]) {
        if (this.canvas.id === 'pet-canvas' && image instanceof HTMLCanvasElement && args[2] === panelWidth) {
          panelLeft = this.getTransform().e;
        }
        Reflect.apply(drawImage, this, [image, ...args]);
      };
      const arcTo = CanvasRenderingContext2D.prototype.arcTo;
      CanvasRenderingContext2D.prototype.arcTo = function (x1, y1, x2, y2, radius) {
        if (this.canvas.id === 'pet-canvas' && this.fillStyle === '#c8cac6' && Number.isFinite(panelLeft)) {
          const { a, c, e } = this.getTransform();
          const right = Math.max(a * x1 + c * y1, a * x2 + c * y2) + e;
          edges.count++;
          edges.smallestGap = Math.min(edges.smallestGap, panelLeft - right);
        }
        arcTo.call(this, x1, y1, x2, y2, radius);
      };
    }, { chance, panelWidth });
    await emit(desktop, 'kuro-companion', [status('working')]);
    await desktop.clock.runFor(2200);
    const edges = await desktop.evaluate(() => Reflect.get(window, 'bubblePanelEdges'));
    expect((await pose(desktop)).writing?.variant).toBe(variant);
    expect(edges.count).toBeGreaterThan(30);
    expect(edges.smallestGap).toBeGreaterThan(5);
  });
}


test('writing editor fades in and out and follows the current agent', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-companion', [status('working')]);
  await desktop.clock.runFor(90);
  const entering = (await pose(desktop)).writing;
  expect(entering?.source).toBe('Codex');
  expect(entering?.opacity).toBeGreaterThan(0);
  expect(entering?.opacity).toBeLessThan(1);

  await desktop.clock.runFor(230);
  await emit(desktop, 'kuro-companion', [status('working', 2, 9000, 'Claude Code')]);
  await desktop.clock.runFor(50);
  expect((await pose(desktop)).writing?.source).toBe('Codex');
  await desktop.clock.runFor(830);
  expect((await pose(desktop)).writing).toMatchObject({ source: 'Claude Code', opacity: 1 });

  await emit(desktop, 'kuro-companion', []);
  await desktop.clock.runFor(250);
  expect((await pose(desktop)).writing?.opacity).toBe(1);
  await desktop.clock.runFor(200);
  const leaving = (await pose(desktop)).writing;
  expect(leaving?.source).toBe('Claude Code');
  expect(leaving?.opacity).toBeGreaterThan(0);
  expect(leaving?.opacity).toBeLessThan(1);
  await desktop.clock.runFor(190);
  expect((await pose(desktop)).writing).toBeUndefined();
});

test('writing editor draws the matching bundled icon and falls back for an unknown agent', async ({ desktop }) => {
  await desktop.evaluate(() => {
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.drawImage = function (image, ...args: number[]) {
      if (image instanceof HTMLImageElement && args.length === 4 && args[2] === 14 && args[3] === 14) {
        document.documentElement.dataset.editorIcon = new URL(image.src).pathname;
      }
      Reflect.apply(drawImage, this, [image, ...args]);
    };
    CanvasRenderingContext2D.prototype.fillText = function (value, x, y, maxWidth) {
      if (x === 11 && y === 8.5) document.documentElement.dataset.editorIcon = value;
      Reflect.apply(fillText, this, Array.from(arguments));
    };
  });
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const root = desktop.locator('html');
  const agents = [
    ['Codex', 'codex.png'],
    ['Claude Code', 'claude.png'],
    ['Cursor', 'cursor.png'],
    ['Qwen Code', 'qwen.png'],
    ['WorkBuddy', 'workbuddy.svg'],
    ['DeepSeek Harness', 'deepseek.png'],
    ['Antigravity', 'antigravity.svg'],
    ['Doubao', 'doubao.png'],
  ];
  for (const [index, [source, filename]] of agents.entries()) {
    await desktop.evaluate((index) => { Math.random = () => index % 2 === 0 ? 0.75 : 0.1; }, index);
    await emit(desktop, 'kuro-companion', [status('working', index * 2 + 1, 9000, source)]);
    await desktop.clock.runFor(1050);
    await expect(root).toHaveAttribute('data-editor-icon', '/src/assets/agents/' + filename);
    await emit(desktop, 'kuro-companion', [status('done', index * 2 + 2, 9000, source)]);
    await desktop.clock.runFor(550);
  }
  await desktop.evaluate(() => { Math.random = () => 0.75; });
  await emit(desktop, 'kuro-companion', [status('working', agents.length * 2 + 1, 9000, 'AI')]);
  await desktop.clock.runFor(1050);
  await expect(root).toHaveAttribute('data-editor-icon', 'A');
});

test('running uses the left hand for Enter, with independent session indicators', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-companion', [status('running'), status('waiting', 2, 9000, 'Claude Code')]);
  await desktop.clock.runFor(215);
  const running = await pose(desktop);
  expect(running.left).toMatchObject({ id: 'enter', reach: 1 });
  expect([running.leftPonytail, running.rightPonytail]).toEqual([null, null]);
  expect(running.mouthOpen).toBeGreaterThanOrEqual(0.42);
  expect(running.running?.opacity).toBeGreaterThan(0.95);
  expect(running.running?.elapsed).toBeLessThan(0.36);
  await expect(desktop.locator('#companion-live')).toHaveText('Codex · 运行命令, Claude Code · 等你确认');

  await desktop.clock.runFor(1000);
  expect((await pose(desktop)).running?.elapsed).toBeGreaterThan(0.8);
  await emit(desktop, 'kuro-companion', [status('running'), status('waiting', 2, 9000, 'Claude Code')]);
  await desktop.clock.runFor(360);
  expect((await pose(desktop)).left).toBeNull();
});

test('running waits for the editor to fade and hides the terminal during privacy', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-companion', [status('working')]);
  await desktop.clock.runFor(410);
  await emit(desktop, 'kuro-companion', [status('running', 2)]);
  await desktop.clock.runFor(100);
  expect((await pose(desktop)).writing?.opacity).toBe(1);
  await desktop.clock.runFor(210);
  const transition = await pose(desktop);
  expect(transition.writing?.opacity).toBeGreaterThan(0);
  expect(transition.writing?.opacity).toBeLessThan(1);
  expect(transition.running).toBeUndefined();
  await desktop.clock.runFor(420);
  expect((await pose(desktop)).running?.opacity).toBe(1);
  await emit(desktop, 'kuro-privacy', true);
  await desktop.clock.runFor(30);
  expect((await pose(desktop)).running).toBeUndefined();
});

test('settled terminal reuses its painted panel at a lower frame rate and wakes on input', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.patchSettings({ companionEnabled: true });
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (value, ...args: number[]) {
      if (value === 'Terminal') {
        const { dataset } = document.documentElement;
        dataset.terminalPaints = String(Number(dataset.terminalPaints ?? 0) + 1);
      }
      Reflect.apply(fillText, this, [value, ...args]);
    };
  });
  await emit(desktop, 'kuro-companion', [status('running')]);
  await desktop.clock.runFor(3600);
  const measurements = () => desktop.evaluate(() => ({
    frames: window.desktopFrames!, paints: Number(document.documentElement.dataset.terminalPaints),
  }));
  const before = await measurements();
  expect(before.paints).toBeGreaterThan(0);
  await desktop.clock.runFor(1000);
  const quiet = await measurements();
  expect(quiet.paints).toBe(before.paints);
  expect(quiet.frames - before.frames).toBeGreaterThan(10);
  expect(quiet.frames - before.frames).toBeLessThanOrEqual(16);
  expect((await pose(desktop)).running?.opacity).toBe(1);

  await emit(desktop, 'kuro-input', { kind: 'keyDown', vk: 65, repeat: false });
  await desktop.clock.runFor(200);
  expect((await measurements()).frames - quiet.frames).toBeGreaterThan(5);
  const typing = await pose(desktop);
  expect([typing.left?.id, typing.right?.id, typing.leftPonytail?.id, typing.rightPonytail?.id]).toContain('a');
});

test('successive simulated keystrokes reuse the editor heading and fixed code lines', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.patchSettings({ companionEnabled: true });
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (value, ...args: number[]) {
      if (value === '#include') {
        const { dataset } = document.documentElement;
        dataset.editorPaints = String(Number(dataset.editorPaints ?? 0) + 1);
      }
      Reflect.apply(fillText, this, [value, ...args]);
    };
  });
  await emit(desktop, 'kuro-companion', [status('working')]);
  await desktop.clock.runFor(700);
  const root = desktop.locator('html');
  const basePaints = await root.getAttribute('data-editor-paints');
  const typed = (await pose(desktop)).writing!.count;
  expect(Number(basePaints)).toBeGreaterThan(0);
  await desktop.clock.runFor(950);
  expect((await pose(desktop)).writing!.count).toBeGreaterThan(typed);
  await expect(root).toHaveAttribute('data-editor-paints', basePaints!);

  const frames = () => desktop.evaluate(() => window.desktopFrames!);
  await desktop.clock.runFor(1500);
  expect((await pose(desktop)).writing).toMatchObject({ count: 10, reviewing: true });
  const reviewStart = await frames();
  await desktop.clock.runFor(700);
  expect(await frames() - reviewStart).toBeLessThanOrEqual(15);
});

test('a complete C++ example runs once when the same session transitions directly to running', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const sessionKey = 41;
  await emit(desktop, 'kuro-companion', [{ ...status('working'), sessionKey }]);
  await desktop.clock.runFor(2700);
  expect((await pose(desktop)).writing).toMatchObject({ count: 10, variant: 'negi' });
  await emit(desktop, 'kuro-companion', [{ ...status('running', 2), sessionKey }]);
  await desktop.clock.runFor(1200);
  expect((await pose(desktop)).running).toMatchObject({ command: './fufu', lines: ['ネギ補給、完了！'] });

  await emit(desktop, 'kuro-companion', [{ ...status('done', 3), sessionKey }]);
  await desktop.clock.runFor(700);
  await emit(desktop, 'kuro-companion', [{ ...status('running', 4), sessionKey }]);
  await desktop.clock.runFor(850);
  expect((await pose(desktop)).running).toMatchObject({ command: './fufu --check-assets' });
});

for (const scenario of ['unfinished phrase', 'different session', 'intervening reading', 'expired handoff'] as const) {
  test(`running uses an independent example after ${scenario}`, async ({ desktop }) => {
    await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
    const sessionKey = 41;
    await emit(desktop, 'kuro-companion', [{ ...status('working'), sessionKey }]);
    await desktop.clock.runFor(scenario === 'unfinished phrase' ? 900 : scenario === 'expired handoff' ? 6600 : 2800);
    const count = (await pose(desktop)).writing!.count;
    if (scenario === 'unfinished phrase') expect(count).toBeLessThan(10);
    else expect(count).toBe(10);
    if (scenario === 'intervening reading') {
      await emit(desktop, 'kuro-companion', [{ ...status('reading', 2), sessionKey }]);
      await desktop.clock.runFor(1000);
      expect((await pose(desktop)).reading).toBeDefined();
    }
    await emit(desktop, 'kuro-companion', [{ ...status('running', 3), sessionKey: scenario === 'different session' ? 42 : sessionKey }]);
    await desktop.clock.runFor(1300);
    expect((await pose(desktop)).running).toMatchObject({
      command: './fufu --check-assets', lines: ['Loading sprites…', 'Checking layers…'],
    });
  });
}

test('long-running AI sessions keep Fufu awake even when the latest session finishes', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const background = status('running', 1, 90_000, 'Claude Code');
  await emit(desktop, 'kuro-companion', [status('running', 2, 90_000), background]);
  await desktop.clock.runFor(1000);
  await desktop.clock.fastForward(30_000);
  await desktop.clock.runFor(1500);
  expect((await pose(desktop)).sleep).toBeLessThan(0.05);
  expect((await pose(desktop)).running).toBeDefined();

  await emit(desktop, 'kuro-companion', [status('done', 3), background]);
  await desktop.clock.runFor(1500);
  await expect(desktop.locator('#companion-live')).toHaveAttribute('data-phase', 'done');
  expect((await pose(desktop)).sleep).toBeLessThan(0.05);
  await desktop.clock.fastForward(30_000);
  await desktop.clock.runFor(1500);
  expect((await pose(desktop)).sleep).toBeLessThan(0.05);

  await emit(desktop, 'kuro-companion', []);
  await desktop.clock.runFor(1500);
  expect((await pose(desktop)).sleep).toBeLessThan(0.05);
  await desktop.clock.fastForward(28_000);
  await desktop.clock.runFor(1500);
  expect((await pose(desktop)).sleep).toBeGreaterThan(0.75);
});

test('running Codex chats wake Fufu without fresh hooks or a visible session list', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true, showAgentSessions: false }));
  await desktop.clock.fastForward(30_000);
  await desktop.clock.runFor(1500);
  expect((await pose(desktop)).sleep).toBeGreaterThan(0.75);

  const thread = { id: 'chat-one', title: '会话一', status: 'running' };
  await emit(desktop, 'kuro-codex-threads', [thread]);
  await desktop.clock.runFor(1000);
  expect((await pose(desktop)).sleep).toBeLessThan(0.05);
  await desktop.clock.fastForward(30_000);
  await desktop.clock.runFor(1500);
  expect((await pose(desktop)).sleep).toBeLessThan(0.05);
  await expect(desktop.locator('#codex-stack')).toBeHidden();

  await emit(desktop, 'kuro-codex-threads', [{ ...thread, status: 'completed' }]);
  await desktop.clock.fastForward(30_000);
  await desktop.clock.runFor(1500);
  expect((await pose(desktop)).sleep).toBeGreaterThan(0.75);
});

test('rapid intermediate phases are skipped and a visible run finishes its opening animation', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-companion', [status('reading')]);
  await desktop.clock.runFor(510);
  for (const [phase, revision] of [['working', 2], ['reading', 4]] as const) {
    await emit(desktop, 'kuro-companion', [status(phase, revision)]);
    await desktop.clock.runFor(55);
    const frame = await pose(desktop);
    expect(frame.reading?.reach).toBe(1);
    expect(frame.writing).toBeUndefined();
    expect(frame.running).toBeUndefined();
    expect(frame.left).toBeNull();
  }

  await emit(desktop, 'kuro-companion', [status('running', 5)]);
  await desktop.clock.runFor(220);
  const leaving = await pose(desktop);
  expect(leaving.reading?.reach).toBeGreaterThan(0);
  expect(leaving.reading?.reach).toBeLessThan(1);
  expect(leaving.running).toBeUndefined();
  await desktop.clock.runFor(380);
  const run = await pose(desktop);
  expect(run.reading).toBeUndefined();
  expect(run.running?.opacity).toBeGreaterThan(0.95);
  expect(run.left?.id).toBe('enter');

  await emit(desktop, 'kuro-companion', [status('reading', 6)]);
  await desktop.clock.runFor(680);
  expect((await pose(desktop)).running?.elapsed).toBeGreaterThan(0.8);
  expect((await pose(desktop)).reading).toBeUndefined();
  await desktop.clock.runFor(400);
  expect((await pose(desktop)).running).toBeUndefined();
  expect((await pose(desktop)).reading?.reach).toBeGreaterThan(0);
});

for (const phase of ['working', 'running'] as const) {
  test(`${phase} keeps its progress during a brief foreground session change`, async ({ desktop }) => {
    await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
    const first = { ...status(phase, 1), sessionKey: 41 };
    const other = { ...status(phase, 2), sessionKey: 42 };
    const progress = (frame: Awaited<ReturnType<typeof pose>>) => phase === 'working'
      ? frame.writing?.count ?? 0 : frame.running?.elapsed ?? 0;
    await emit(desktop, 'kuro-companion', [first]);
    await desktop.clock.runFor(1050);
    const original = progress(await pose(desktop));
    expect(original).toBeGreaterThan(0);

    await emit(desktop, 'kuro-companion', [other, first]);
    await desktop.clock.runFor(75);
    expect(progress(await pose(desktop))).toBeGreaterThanOrEqual(original);
    await emit(desktop, 'kuro-companion', [first, other]);
    await desktop.clock.runFor(425);
    expect(progress(await pose(desktop))).toBeGreaterThan(original);

    await emit(desktop, 'kuro-companion', [other, first]);
    await desktop.clock.runFor(220);
    const leaving = await pose(desktop);
    const opacity = phase === 'working' ? leaving.writing?.opacity : leaving.running?.opacity;
    expect(opacity).toBeGreaterThan(0);
    expect(opacity).toBeLessThan(1);
    await desktop.clock.runFor(420);
    const switched = await pose(desktop);
    expect(progress(switched)).toBeGreaterThan(0);
    expect(progress(switched)).toBeLessThan(original);
  });
}

test('short completion and empty updates do not keep restarting the reading animation', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-companion', [status('reading')]);
  await desktop.clock.runFor(160);
  const opening = (await pose(desktop)).reading?.reach ?? 0;
  expect(opening).toBeGreaterThan(0);
  await emit(desktop, 'kuro-companion', [status('done', 2)]);
  await desktop.clock.runFor(100);
  expect((await pose(desktop)).reading?.reach).toBeGreaterThan(opening);

  await emit(desktop, 'kuro-companion', [status('reading', 3)]);
  await desktop.clock.runFor(640);
  const steady = (await pose(desktop)).reading;
  expect(steady?.reach).toBe(1);

  await emit(desktop, 'kuro-companion', []);
  await desktop.clock.runFor(90);
  expect((await pose(desktop)).reading?.reach).toBe(1);
  await emit(desktop, 'kuro-companion', [status('reading', 4)]);
  await desktop.clock.runFor(260);
  const continued = (await pose(desktop)).reading;
  expect(continued?.reach).toBe(1);
  expect(continued?.scan).toBeGreaterThan(steady!.scan);

  await emit(desktop, 'kuro-companion', []);
  await desktop.clock.runFor(520);
  expect((await pose(desktop)).reading).toBeUndefined();
});

test('an empty snapshot does not cancel a keystroke in a writing animation that continues', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const writing = { ...status('working'), sessionKey: 41 };
  await emit(desktop, 'kuro-companion', [writing]);
  await desktop.clock.runFor(250);
  const hasFirstKey = (frame: Awaited<ReturnType<typeof pose>>) => [frame.left?.id, frame.right?.id].includes('n');
  expect(hasFirstKey(await pose(desktop))).toBe(true);

  await emit(desktop, 'kuro-companion', []);
  await desktop.clock.runFor(32);
  expect(hasFirstKey(await pose(desktop))).toBe(true);
  await emit(desktop, 'kuro-companion', [writing]);
  await desktop.clock.runFor(400);
  expect((await pose(desktop)).writing!.count).toBeGreaterThan(1);
});

async function playSweatSequence(desktop: Parameters<typeof emit>[0], phases = 4, firstRevision = 10, sessionKey?: number) {
  const sequence = [['running', 1350], ['reading', 1050], ['working', 1650], ['reading', 1050]] as const;
  for (const [index, [phase, duration]] of sequence.slice(0, phases).entries()) {
    await emit(desktop, 'kuro-companion', [{ ...status(phase, index + firstRevision), sessionKey }]);
    await desktop.clock.runFor(duration);
  }
}

test('sweat starts with three bursts, continues through review, and expires without a new phase', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.patchSettings({ companionEnabled: true });
    Math.random = () => 0.45;
    const stroke = CanvasRenderingContext2D.prototype.stroke;
    CanvasRenderingContext2D.prototype.stroke = function (path?: Path2D) {
      if (this.strokeStyle === '#3c2a32' && this.globalAlpha > 0.95) {
        const side = this.getTransform().a > 0 ? 'Right' : 'Left';
        document.documentElement.dataset[`sweatEye${side}`] = 'drawn';
      }
      if (path) stroke.call(this, path);
      else stroke.call(this);
    };
  });
  await playSweatSequence(desktop, 2);
  await emit(desktop, 'kuro-companion', [status('working', 12)]);
  let appearances = 0;
  let dropsVisible = false;
  let typingHandsVisible = false;
  let sweatingDuringReview = false;
  const typedWithSweat = new Set<number>();
  const directions = new Set<number>();
  for (let step = 0; step < 100; step++) {
    await desktop.clock.runFor(40);
    const { sweat, writing, left, right } = await pose(desktop);
    const visible = (sweat?.dropOpacity ?? 0) > 0.6;
    if (visible && !dropsVisible) {
      appearances++;
      if (appearances <= 3) directions.add(Math.sign(sweat!.focus));
    }
    if (sweat) {
      expect(writing).toBeDefined();
      sweatingDuringReview ||= Boolean(writing?.reviewing && sweat.dropOpacity > 0.2);
      if (!writing?.reviewing) {
        typedWithSweat.add(writing!.count);
        typingHandsVisible ||= Boolean(left || right);
      }
    }
    dropsVisible = visible;
  }
  expect(appearances).toBeGreaterThan(3);
  expect(directions).toEqual(new Set([1, -1]));
  await expect(desktop.locator('html')).toHaveAttribute('data-sweat-eye-right', 'drawn');
  await expect(desktop.locator('html')).toHaveAttribute('data-sweat-eye-left', 'drawn');
  expect(typedWithSweat.size).toBeGreaterThan(2);
  expect(typingHandsVisible).toBe(true);
  expect(sweatingDuringReview).toBe(true);
  const reviewing = await pose(desktop);
  expect(reviewing.sweat).toBeUndefined();
  expect(reviewing.writing?.reviewing).toBe(true);
});

test('all three sweat bursts clear the stacked session card and the window edge', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-codex-threads', ['one', 'two', 'three'].map(id => ({ id, title: id, status: 'running' })));
  await expect(desktop.locator('.codex-stack')).toHaveAttribute('data-depth', '3');
  await desktop.addStyleTag({ content: '.codex-stack { top: 26px; }' });
  await desktop.evaluate(() => {
    const card = document.querySelector('.codex-stack-panel')!;
    const samples: number[] = [];
    const stroke = CanvasRenderingContext2D.prototype.stroke;
    Object.assign(window, { sweatClearances: samples });
    CanvasRenderingContext2D.prototype.stroke = function (path?: Path2D) {
      if (this.canvas.id === 'pet-canvas' && this.strokeStyle === '#294e62' && this.globalAlpha > 0.1) {
        const { a, b, c, d, e, f } = this.getTransform();
        const top = f - Math.abs(b) * 0.314 + Math.min(-0.034 * d, 1.114 * d);
        const right = e + Math.abs(a) * 0.314 + Math.max(-0.034 * c, 1.114 * c);
        const canvas = this.canvas.getBoundingClientRect();
        const cardGap = canvas.top + top * canvas.height / this.canvas.height - card.getBoundingClientRect().bottom;
        const windowGap = canvas.width - right * canvas.width / this.canvas.width;
        samples.push(Math.min(cardGap - 10, windowGap - 4));
      }
      if (path) stroke.call(this, path);
      else stroke.call(this);
    };
  });
  await playSweatSequence(desktop, 3);
  const clearances = await desktop.evaluate(() => (window as Window & { sweatClearances: number[] }).sweatClearances);
  expect(clearances.length).toBeGreaterThan(45);
  expect(Math.min(...clearances)).toBeGreaterThan(0);
});

test('only visible phases count and a long running phase expires the sweat chain', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  for (const [index, phase] of ['reading', 'working', 'reading', 'working', 'running'].entries()) {
    await emit(desktop, 'kuro-companion', [status(phase, index + 1)]);
    await desktop.clock.runFor(75);
  }
  await desktop.clock.runFor(2700);
  expect((await pose(desktop)).sweat).toBeUndefined();
  expect((await pose(desktop)).dizzy).toBeUndefined();

  await emit(desktop, 'kuro-companion', [status('done', 7)]);
  await desktop.clock.runFor(2400);
  for (const [index, phase] of ['reading', 'working', 'running', 'reading'].entries()) {
    await emit(desktop, 'kuro-companion', [status(phase, 10 + index)]);
    await desktop.clock.runFor(1100);
    const current = await pose(desktop);
    expect(current.sweat).toBeUndefined();
    expect(current.dizzy).toBeUndefined();
  }
  await emit(desktop, 'kuro-companion', [status('working', 14)]);
  await desktop.clock.runFor(1050);
  const sweating = await pose(desktop);
  expect(sweating.sweat?.strength).toBe(1);
  expect(sweating.writing?.count).toBeGreaterThan(1);
  expect(sweating.dizzy).toBeUndefined();

  await emit(desktop, 'kuro-companion', [status('running', 15)]);
  await desktop.clock.runFor(800);
  expect((await pose(desktop)).sweat?.strength).toBe(1);
  expect((await pose(desktop)).running).toBeDefined();
  await desktop.clock.runFor(2900);
  const settled = await pose(desktop);
  expect(settled.sweat).toBeUndefined();
  expect(settled.dizzy).toBeUndefined();
  expect(settled.running).toBeDefined();
});

test('a confirmed edit finishes the princess example before sweat turns into dizziness', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await playSweatSequence(desktop);
  expect((await pose(desktop)).sweat?.strength).toBe(1);
  expect((await pose(desktop)).dizzy).toBeUndefined();

  await emit(desktop, 'kuro-companion', [{ ...status('working', 14), writeCompleted: true }]);
  await desktop.clock.runFor(1050);
  const writing = await pose(desktop);
  expect(writing.writing?.opacity).toBe(1);
  expect(writing.writing?.count).toBeGreaterThan(1);
  expect(writing.sweat?.strength).toBe(1);
  expect(writing.dizzy).toBeUndefined();
  await desktop.clock.runFor(800);
  expect((await pose(desktop)).writing).toMatchObject({ count: 6, variant: 'princess' });
  await desktop.clock.runFor(1100);
  expect((await pose(desktop)).writing).toBeUndefined();
  expect((await pose(desktop)).dizzy?.strength).toBe(1);
});

test('two visible phases after sweat start a two-circle dizzy animation that turns through the fade', async ({ desktop }) => {
  await desktop.evaluate(async () => {
    const modulePath = '/src/fufuEngine.ts';
    const { KuroFufuEngine } = await import(modulePath);
    const set = KuroFufuEngine.prototype.setCompanionDizzy;
    KuroFufuEngine.prototype.setCompanionDizzy = function (at: number | null) {
      Reflect.set(window, 'dizzyStart', at);
      set.call(this, at);
    };
    window.desktopTest.patchSettings({ companionEnabled: true });
  });
  await playSweatSequence(desktop);
  expect((await pose(desktop)).sweat?.strength).toBe(1);
  expect((await pose(desktop)).dizzy).toBeUndefined();
  await emit(desktop, 'kuro-companion', [status('working', 14)]);
  const sinceDizzyStart = () => desktop.evaluate(() => {
    const start = Reflect.get(window, 'dizzyStart');
    return typeof start === 'number' ? performance.now() - start : null;
  });
  for (let i = 0; i < 65 && await sinceDizzyStart() === null; i++) await desktop.clock.runFor(20);
  const sinceStart = await sinceDizzyStart();
  expect(sinceStart).not.toBeNull();
  const headTilt = () => desktop.evaluate(() => window.desktopTest.transform![1]);
  const projectedHeadHeight = () => desktop.evaluate(() => {
    const [, , x, y] = window.desktopTest.transform!;
    return Math.hypot(x * innerWidth, y * innerHeight);
  });
  const projectedCrownY = () => desktop.evaluate(() => {
    const [, b, , d, , f] = window.desktopTest.transform!;
    return (b * 0.5 + d * 0.03 + f) * innerHeight;
  });
  const renderedParts = () => desktop.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#pet-canvas')!;
    const context = canvas.getContext('2d')!;
    const scaleX = canvas.width / canvas.clientWidth;
    const scaleY = canvas.height / canvas.clientHeight;
    const strip = (y: number) => context.getImageData(130 * scaleX, y * scaleY, 120 * scaleX, 8 * scaleY)
      .data.reduce((hash, channel) => (Math.imul(hash, 31) + channel) | 0, 0);
    return { torso: strip(285), keyboard: strip(365) };
  });
  await desktop.clock.runFor(160 - sinceStart!);
  const handoff = await pose(desktop);
  expect(handoff.sweat?.strength).toBe(1);
  expect(handoff.dizzy?.expression).toBeGreaterThan(0.15);
  expect(handoff.dizzy?.brace).toBeGreaterThan(0.7);
  expect(handoff.dizzy?.strength).toBe(0);
  await desktop.clock.runFor(190);
  expect((await pose(desktop)).dizzy?.expression).toBeGreaterThan(0.85);
  const centeredHeadTilt = await headTilt();
  const centeredHeight = await projectedHeadHeight();
  const centeredCrownY = await projectedCrownY();
  await desktop.clock.runFor(180);
  expect((await pose(desktop)).dizzy?.nod).toBeGreaterThan(0.5);
  const forwardHeight = await projectedHeadHeight();
  await desktop.clock.runFor(230);
  const first = await pose(desktop);
  const firstHeadTilt = await headTilt();
  const firstParts = await renderedParts();
  expect(first.dizzy?.strength).toBe(1);
  expect(first.dizzy!.eyeRotation / first.dizzy!.elapsed).toBeCloseTo(0.85);
  expect(first.dizzy?.sway).toBeLessThan(-0.9);
  expect(first.writing).toBeUndefined();
  await desktop.clock.runFor(375);
  expect((await pose(desktop)).dizzy?.nod).toBeLessThan(-0.9);
  const backHeight = await projectedHeadHeight();
  const backCrownY = await projectedCrownY();
  await desktop.clock.runFor(395);
  const otherSide = await pose(desktop);
  const otherHeadTilt = await headTilt();
  const otherParts = await renderedParts();
  expect(otherSide.dizzy?.sway).toBeGreaterThan(0.9);
  expect(otherParts.torso).not.toBe(firstParts.torso);
  expect(otherParts.keyboard).toBe(firstParts.keyboard);
  await desktop.clock.runFor(170);
  const returning = await pose(desktop);
  expect(returning.dizzy?.strength).toBe(1);
  expect(returning.dizzy?.nod).toBeGreaterThan(0.5);
  expect(returning.dizzy?.sway).toBeGreaterThan(0.5);
  expect(firstHeadTilt - centeredHeadTilt).toBeLessThan(-0.02);
  expect(otherHeadTilt - centeredHeadTilt).toBeGreaterThan(0.02);
  expect(forwardHeight / centeredHeight).toBeGreaterThan(0.91);
  expect(forwardHeight / centeredHeight).toBeLessThan(0.97);
  expect(backHeight / centeredHeight).toBeGreaterThan(0.98);
  expect(backHeight / centeredHeight).toBeLessThan(1.05);
  expect(centeredCrownY - backCrownY).toBeLessThan(centeredHeight * 0.085);
  for (const part of ['shift', 'bob', 'tilt', 'leftWag', 'rightWag', 'handSway'] as const) {
    expect(otherSide[part]).toBeCloseTo(first[part], 6);
    expect(returning[part]).toBeCloseTo(first[part], 6);
  }
  await desktop.clock.runFor(150);
  const firstFinish = (await pose(desktop)).dizzy;
  expect(firstFinish?.strength).toBe(1);
  expect(firstFinish?.nod).toBeGreaterThan(0.9);
  expect(firstFinish?.sway).toBeGreaterThan(0.1);
  await desktop.clock.runFor(120);
  const secondStart = (await pose(desktop)).dizzy;
  expect(secondStart?.strength).toBe(1);
  expect(secondStart?.nod).toBeGreaterThan(0.9);
  expect(secondStart?.sway).toBeLessThan(-0.1);
  await desktop.clock.runFor(340);
  expect((await pose(desktop)).dizzy?.sway).toBeLessThan(-0.9);
  await desktop.clock.runFor(375);
  expect((await pose(desktop)).dizzy?.nod).toBeLessThan(-0.9);
  await desktop.clock.runFor(395);
  expect((await pose(desktop)).dizzy?.sway).toBeGreaterThan(0.9);
  await desktop.clock.runFor(170);
  expect((await pose(desktop)).dizzy?.strength).toBe(1);
  await desktop.clock.runFor(80);
  const fading = (await pose(desktop)).dizzy;
  expect(fading?.strength).toBeLessThan(0.9);
  expect(fading?.nod).toBeGreaterThan(0.3);
  expect(fading?.sway).toBeGreaterThan(0.1);
  await desktop.clock.runFor(80);
  const settling = (await pose(desktop)).dizzy;
  expect(settling?.nod).toBeGreaterThan(0);
  expect(settling?.nod).toBeLessThan(fading!.nod);
  expect(settling?.sway).toBeLessThan(fading!.sway);
  const fadedAngle = Math.atan2(fading!.sway, fading!.nod);
  const settlingAngle = Math.atan2(settling!.sway, settling!.nod);
  expect(fadedAngle - settlingAngle).toBeCloseTo((settling!.elapsed - fading!.elapsed) * Math.PI * 2 / 1.55, 4);
  await desktop.clock.runFor(190);
  expect((await pose(desktop)).dizzy).toBeUndefined();

  await playSweatSequence(desktop, 3, 20);
  expect((await pose(desktop)).sweat).toBeUndefined();
  expect((await pose(desktop)).dizzy).toBeUndefined();
});

test('another session completing does not hide an active sweat chain', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await playSweatSequence(desktop, 3, 10, 1);
  expect((await pose(desktop)).sweat?.strength).toBe(1);
  await emit(desktop, 'kuro-companion', [
    { ...status('done', 50), sessionKey: 2 },
    { ...status('working', 12), sessionKey: 1 },
  ]);
  await desktop.clock.runFor(150);
  expect((await pose(desktop)).sweat?.strength).toBe(1);
  expect((await pose(desktop)).completionLight).toBeUndefined();
  await emit(desktop, 'kuro-companion', [
    { ...status('reading', 13), sessionKey: 1 },
    { ...status('done', 50), sessionKey: 2 },
  ]);
  await desktop.clock.runFor(1050);
  const reading = await pose(desktop);
  expect(reading.reading?.reach).toBeGreaterThan(0.9);
  expect(reading.sweat?.strength).toBe(1);
  expect(reading.completionLight).toBeUndefined();
  await emit(desktop, 'kuro-companion', [status('working', 14)]);
  await desktop.clock.runFor(1200);
  const dizzy = await pose(desktop);
  expect(dizzy.dizzy?.expression).toBeGreaterThan(0.85);
  expect(dizzy.completionLight).toBeUndefined();
  await desktop.clock.runFor(3300);
  const completed = await pose(desktop);
  expect(completed.dizzy).toBeUndefined();
  expect(completed.completionLight).toBe(1);
});

test('finishing the current session breaks the sweat chain', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await playSweatSequence(desktop, 3, 10, 1);
  expect((await pose(desktop)).sweat?.strength).toBe(1);
  await emit(desktop, 'kuro-companion', [
    { ...status('done', 13), sessionKey: 1 },
    { ...status('running', 50), sessionKey: 2 },
  ]);
  await desktop.clock.runFor(500);
  const finished = await pose(desktop);
  expect(finished.completionLight).toBe(1);
  expect(finished.sweat).toBeUndefined();
  expect(finished.dizzy).toBeUndefined();
});

test('a completion already playing cannot create an invisible sweat stage', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.patchSettings({ companionEnabled: true });
    Math.random = () => 0.45;
  });
  await playSweatSequence(desktop, 2);
  await emit(desktop, 'kuro-companion', [
    status('working', 12),
    { ...status('done', 50), sessionKey: 2 },
  ]);
  await desktop.clock.runFor(1650);
  expect((await pose(desktop)).completionLight).toBe(1);
  expect((await pose(desktop)).sweat).toBeUndefined();
  await emit(desktop, 'kuro-companion', [status('reading', 13)]);
  await desktop.clock.runFor(1050);
  await emit(desktop, 'kuro-companion', [status('working', 14)]);
  await desktop.clock.runFor(1200);
  const writing = await pose(desktop);
  expect(writing.writing?.count).toBeGreaterThan(1);
  expect(writing.dizzy).toBeUndefined();
});

test('returning immediately to the same writing pose keeps the typed preview', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-companion', [status('working')]);
  await desktop.clock.runFor(490);
  const before = (await pose(desktop)).writing;
  expect(before?.count).toBeGreaterThan(1);

  await emit(desktop, 'kuro-companion', [status('reading', 2)]);
  await desktop.clock.runFor(45);
  await emit(desktop, 'kuro-companion', [status('working', 3)]);
  await desktop.clock.runFor(75);
  const after = await pose(desktop);
  expect(after.reading).toBeUndefined();
  expect(after.writing?.opacity).toBe(1);
  expect(after.writing?.count).toBeGreaterThanOrEqual(before!.count);
});

test('running still uses the left hand when the keyboard faces the viewer', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true, keyboardOrientation: 'viewer' }));
  await emit(desktop, 'kuro-companion', [status('running')]);
  await desktop.clock.runFor(215);
  const running = await pose(desktop);
  expect(running.left).toMatchObject({ id: 'enter', reach: 1 });
  expect(running.right).toBeNull();
  expect([running.leftPonytail, running.rightPonytail]).toEqual([null, null]);
});

for (const example of [
  { variant: 'startup', chance: 0.1, row: 4, command: './fufu', typed: 'std::cout << boot_msg;', output: 'ミク、起動！',
    keys: 's t d semi semi c o u t space comma comma space b o o t minus m s g semi', shifted: [3, 4, 10, 11, 17] },
  { variant: 'princess', chance: 0.5, row: null, command: 'whoami', typed: 'whoami', output: '世界で一番おひめさま！',
    keys: 'w h o a m i', shifted: [] },
  { variant: 'negi', chance: 0.75, row: 3, command: './fufu', typed: 'negi += 1;', output: 'ネギ補給、完了！',
    keys: 'n e g i space equal equal space 1 semi', shifted: [5] },
]) {
  test(`the ${example.variant} example types its code with real key positions and runs the matching output`, async ({ desktop }) => {
    await desktop.evaluate(({ chance, row, output }) => {
      Math.random = () => chance;
      const fillText = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (value, x, y) {
        const { dataset } = document.documentElement;
        if (value === 'Terminal') dataset.exampleTerminal = value;
        if (value === 'main.cpp') dataset.exampleEditor = value;
        if (row === null && x === 17 && y === 24) dataset.exampleCode = value;
        if (row !== null && y === 22 + row * 9 && x >= 22) {
          dataset.exampleCode = (x === 22 ? '' : dataset.exampleCode ?? '') + value;
        }
        if (value === output) dataset.exampleOutput = value;
        Reflect.apply(fillText, this, Array.from(arguments));
      };
      window.desktopTest.patchSettings({ companionEnabled: true });
    }, example);
    await emit(desktop, 'kuro-companion', [{ ...status('working'), sessionKey: 41 }]);
    const keys: string[] = [];
    const shifted = new Set<number>();
    for (let step = 0; step < 245; step++) {
      await desktop.clock.runFor(20);
      const frame = await pose(desktop);
      const count = frame.writing?.count ?? 0;
      if (count > keys.length) keys.push(frame.lookKey ?? '');
      const hands = [frame.left?.id, frame.right?.id];
      if (hands.some((id) => id === 'lshift' || id === 'rshift') && hands.includes(keys[count - 1])) shifted.add(count - 1);
      if (count === example.typed.length && step * 20 > 200) break;
    }
    expect(keys).toEqual(example.keys.split(' '));
    for (const step of example.shifted) expect(shifted.has(step)).toBe(true);
    const root = desktop.locator('html');
    expect((await root.getAttribute('data-example-code'))?.trim()).toBe(example.typed);
    await expect(root).not.toHaveAttribute('data-example-output', example.output);
    if (example.row === null) {
      await expect(root).toHaveAttribute('data-example-terminal', 'Terminal');
      await expect(root).not.toHaveAttribute('data-example-editor', 'main.cpp');
    }
    await emit(desktop, 'kuro-companion', [{ ...status('running', 2), sessionKey: 41 }]);
    if (example.row === null) {
      const opacities: number[] = [];
      let pressedEnter = false;
      for (let step = 0; step < 35; step++) {
        await desktop.clock.runFor(16);
        const frame = await pose(desktop);
        pressedEnter ||= frame.left?.id === 'enter' && frame.left.reach === 1;
        opacities.push(frame.writing?.opacity ?? frame.running?.opacity ?? 0);
      }
      expect(Math.min(...opacities)).toBe(1);
      expect(pressedEnter).toBe(true);
      expect((await pose(desktop)).running?.command).toBe('whoami');
    }
    await desktop.clock.runFor(1300);
    await expect(root).toHaveAttribute('data-example-output', example.output);
    expect((await pose(desktop)).running).toMatchObject({ command: example.command, lines: [example.output] });
  });
}

test('continuous writing keeps the finished line and the next writing stage picks a different example', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const sessionKey = 41;
  await emit(desktop, 'kuro-companion', [{ ...status('working', 1, 30000), sessionKey }]);
  await desktop.clock.runFor(3300);
  const finished = await pose(desktop);
  expect(finished.writing).toMatchObject({ count: 10, variant: 'negi', reviewing: true });

  await emit(desktop, 'kuro-companion', [{ ...status('working', 2, 30000), sessionKey, writeCompleted: true }]);
  for (let second = 0; second < 10; second++) {
    await desktop.clock.runFor(1000);
    const frame = await pose(desktop);
    expect(frame.writing).toEqual(finished.writing);
    expect([frame.left, frame.right]).toEqual([null, null]);
  }

  await emit(desktop, 'kuro-companion', [{ ...status('reading', 3), sessionKey }]);
  await desktop.clock.runFor(1200);
  expect((await pose(desktop)).reading).toBeDefined();
  await emit(desktop, 'kuro-companion', [{ ...status('working', 4), sessionKey }]);
  await desktop.clock.runFor(1000);
  const next = (await pose(desktop)).writing;
  expect(next?.variant).toBe('princess');
  expect(next?.count).toBeGreaterThan(0);
});

test('the session visibility setting closes the upper list and preserves activity while hidden', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const threads = [
    { id: 'chat-one', title: '会话一', status: 'running' },
    { id: 'chat-two', title: '会话二', status: 'running' },
  ];
  await emit(desktop, 'kuro-codex-threads', threads);
  const stack = desktop.locator('#codex-stack');
  await stack.locator('.codex-stack-toggle').click();
  expect((await calls(desktop, 'set_codex_popup')).at(-1)?.args.content).toMatchObject({ threads: threads.slice(1) });

  await desktop.evaluate(() => window.desktopTest.patchSettings({ showAgentSessions: false }));
  await expect(stack).toBeHidden();
  expect((await calls(desktop, 'set_codex_popup')).at(-1)?.args).toEqual({ content: null });
  expect((await calls(desktop, 'set_codex_stack_bounds')).at(-1)?.args).toEqual({ bounds: null, sessionVisible: false, quotaVisible: false, promptHeight: 0 });
  await emit(desktop, 'kuro-privacy', true);
  await emit(desktop, 'kuro-privacy', false);
  await emit(desktop, 'kuro-codex-threads', [{ ...threads[0], status: 'completed' }, threads[1]]);
  await emit(desktop, 'kuro-companion', [status('reading')]);
  await expect(stack).toBeHidden();
  await expect(desktop.locator('#companion-live')).toHaveText('Codex · 读代码');

  await desktop.locator('#pet-canvas').dispatchEvent('contextmenu');
  await expect(desktop.getByRole('button', { name: betaModeName, exact: true })).toBeVisible();
  await expect(desktop.locator('#companion-support-scope')).toHaveText(supportScope);
  const setting = desktop.locator('#companion-options #toggle-agent-sessions');
  await expect(setting).toBeVisible();
  await expect(setting).toHaveAccessibleName('显示 AI 会话列表');
  await expect(setting).toHaveAttribute('aria-pressed', 'false');
  await setting.evaluate((button: HTMLButtonElement) => button.click());
  await expect(setting).toHaveAttribute('aria-pressed', 'true');
  await expect(stack).toBeVisible();
  await expect(stack.getByRole('img', { name: '已完成' })).toBeVisible();
  await expect(stack.locator('.codex-stack-toggle')).toHaveAttribute('aria-expanded', 'false');
});

test('AI integration options appear only while the mode is enabled', async ({ desktop }) => {
  await desktop.goto('/menu.html');
  await expect(desktop.getByRole('button', { name: '悬浮按键气泡' })).toBeVisible();
  await expect(desktop.getByRole('button', { name: '显示 AI 会话列表' })).toHaveCount(0);
  await desktop.getByRole('tab', { name: '⚙️ 系统设置', exact: true }).click();
  const options = desktop.locator('#companion-options');
  const mode = desktop.getByRole('button', { name: betaModeName, exact: true });
  const setting = options.locator('#toggle-agent-sessions');
  const compactions = options.locator('#toggle-codex-compactions');
  const quota = options.locator('#toggle-agent-quota');
  const provider = options.getByRole('combobox');
  const scope = options.locator('#companion-support-scope');
  await expect(mode).toHaveAttribute('aria-expanded', 'false');
  await expect(scope).toBeHidden();
  await expect(compactions).toBeHidden();
  await mode.click();
  expect(await calls(desktop, 'toggle_companion')).toHaveLength(1);
  await expect(mode).toHaveAttribute('aria-expanded', 'true');
  await expect(options.getByRole('button', { name: 'AI 状态提示音' })).toBeVisible();
  await expect(scope).toBeVisible();
  await expect(provider).toHaveAccessibleDescription(supportScope);
  await expect(options.getByRole('button', { name: '发给 AI 自动配置' })).toBeVisible();
  await expect(setting).toBeVisible();
  await expect(setting).toHaveAccessibleName('显示 AI 会话列表');
  await expect(setting).toHaveAttribute('aria-pressed', 'true');
  await expect(compactions).toBeVisible();
  await expect(compactions).toHaveAccessibleName('显示会话压缩次数');
  await expect(compactions).toHaveAttribute('aria-pressed', 'true');
  await expect(quota).toHaveAccessibleName('显示剩余额度');
  await expect(options.locator('#toggle-codex-compactions + #toggle-agent-quota')).toBeVisible();
  await expect(quota).toHaveAttribute('aria-pressed', 'true');
  const allow = options.locator('#allow-quota-http');
  await expect(allow).toBeVisible();
  await provider.selectOption('claude');
  await expect(options.locator('#quota-access')).toBeHidden();
  await provider.selectOption('codex');
  await allow.click();
  await expect(allow).toBeHidden();
  await expect(options.locator('#quota-access-note')).toContainText('撤销授权');
  await quota.click();
  await expect(options.locator('#quota-access')).toBeHidden();
  await expect(quota).toHaveAttribute('aria-pressed', 'false');
  await compactions.click();
  await expect(compactions).toHaveAttribute('aria-pressed', 'false');
  await provider.selectOption('claude');
  await expect(quota).toBeHidden();
  await expect(compactions).toBeHidden();
  await expect(setting).toBeVisible();
  await provider.selectOption('codex');
  await expect(quota).toHaveAttribute('aria-pressed', 'false');
  await expect(compactions).toBeVisible();
  await expect(compactions).toHaveAttribute('aria-pressed', 'false');
  await setting.click();
  await expect(setting).toHaveAttribute('aria-pressed', 'false');
  await mode.click();
  await expect(options).toBeHidden();
  await mode.click();
  await expect(setting).toHaveAttribute('aria-pressed', 'false');
  await expect(compactions).toHaveAttribute('aria-pressed', 'false');
});

test('a pending shutdown does not block other settings or replay the old mode', async ({ desktop }) => {
  await desktop.goto('/menu.html');
  await desktop.getByRole('tab', { name: '⚙️ 系统设置', exact: true }).click();
  const mode = desktop.getByRole('button', { name: integrationModeName });
  await mode.click();
  await expect(mode).toHaveAttribute('aria-expanded', 'true');
  await desktop.evaluate(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const original = bridge.invoke;
    const pending = new Promise<void>(resolve => { bridge.finishStop = resolve; });
    bridge.invoke = async (name: string, args: unknown) => {
      if (name === 'toggle_companion') await pending;
      return original(name, args);
    };
  });
  await mode.click();
  const counts = desktop.locator('#toggle-codex-compactions');
  await counts.click();
  await expect(counts).toHaveAttribute('aria-pressed', 'false');
  const patch = (await calls(desktop, 'update_settings')).at(-1)!.args.patch;
  expect(patch).not.toHaveProperty('companionEnabled');
  await desktop.evaluate(() => Reflect.get(window, '__TAURI_INTERNALS__').finishStop());
  await expect(mode).toHaveAttribute('aria-expanded', 'false');
  await mode.click();
  await expect(counts).toBeVisible();
  await expect(counts).toHaveAttribute('aria-pressed', 'false');
});

test('editing another setting cannot replay stale ponytail keys or mode', async ({ desktop }) => {
  await desktop.goto('/menu.html');
  await desktop.getByRole('tab', { name: '⚙️ 系统设置', exact: true }).click();
  const off = desktop.locator('[data-twin-tail-mode="off"]');
  await off.click();
  await expect(off).toHaveClass(/active/);
  const args = (await calls(desktop, 'update_settings')).at(-1)!.args;
  expect(args.tailMode).toBe('off');
  expect(args.patch).not.toHaveProperty('twinTailKeyIds');
  await desktop.getByRole('tab').first().click();
  await desktop.locator('[data-action="toggle-bubbles"]').click();
  expect((await calls(desktop, 'update_settings')).at(-1)!.args.tailMode).toBeUndefined();
  await expect(off).toHaveClass(/active/);
});

test('autostart uses a dedicated toggle without changing unrelated preferences', async ({ desktop }) => {
  await desktop.goto('/menu.html');
  const toggle = desktop.locator('[data-action="toggle-autostart"]');
  const check = desktop.locator('#chk-autostart');
  await toggle.click();
  await expect(check).toHaveText('✓');
  expect(await calls(desktop, 'update_settings')).toHaveLength(0);
  await desktop.locator('[data-action="toggle-bubbles"]').click();
  await expect(check).toHaveText('✓');
  await toggle.click();
  await expect(check).toHaveText('');
  await expect(desktop.locator('#chk-bubbles')).toHaveText('');
  expect(await calls(desktop, 'toggle_autostart')).toHaveLength(2);
});

test('a failed companion start leaves the switch off and can be retried', async ({ desktop }) => {
  await desktop.goto('/menu.html');
  await desktop.getByRole('tab', { name: '⚙️ 系统设置', exact: true }).click();
  const mode = desktop.getByRole('button', { name: integrationModeName });
  const alert = desktop.locator('#companion-start-error');
  await desktop.evaluate(() => window.desktopTest.setCompanionPortBusy(true));
  await mode.click();
  await expect(alert).toBeVisible();
  await expect(alert).toHaveText(portInUseMessage);
  await expect(mode).toHaveAttribute('aria-expanded', 'false');
  await expect(desktop.locator('#companion-options')).toBeHidden();

  await desktop.evaluate(() => window.desktopTest.setCompanionPortBusy(false));
  await mode.click();
  await expect(mode).toHaveAttribute('aria-expanded', 'true');
  await expect(alert).toBeHidden();
});

test.describe('companion failed to start before the interface loaded', () => {
  test.use({ companionPortBusyAtStartup: true });

  test('restores the startup error in the notification and both settings menus', async ({ desktop }) => {
    const toast = desktop.locator('#update-toast-text');
    await expect(toast).toBeVisible();
    await expect(toast).toHaveText(portInUseMessage);

    await desktop.locator('#pet-canvas').dispatchEvent('contextmenu');
    await expect(desktop.locator('#companion-start-error')).toBeVisible();
    await expect(desktop.getByRole('button', { name: integrationModeName })).toHaveAttribute('aria-expanded', 'false');

    await desktop.goto('/menu.html');
    await desktop.getByRole('tab', { name: '⚙️ 系统设置', exact: true }).click();
    await expect(desktop.locator('#companion-start-error')).toBeVisible();
    await expect(desktop.getByRole('button', { name: integrationModeName })).toHaveAttribute('aria-expanded', 'false');
  });
});

test('a session with a new status becomes the header while other open rows stay in place', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const sessions = ['one', 'two', 'three', 'four'].map(id => ({ id, title: id, status: 'running' }));
  await emit(desktop, 'kuro-codex-threads', sessions);
  const header = desktop.locator('.codex-stack-latest button');
  const toggle = desktop.locator('.codex-stack-toggle');
  await expect(header).toHaveText('one');
  const second = { ...sessions[1], status: 'completed' };
  await emit(desktop, 'kuro-codex-threads', [sessions[0], second, ...sessions.slice(2)]);
  await expect(header).toHaveAttribute('data-id', 'two');
  await expect(header.getByRole('img', { name: '已完成' })).toBeVisible();

  await toggle.click();
  const before = (await calls(desktop, 'set_codex_popup')).at(-1)?.args.content;
  expect(before).toMatchObject({ threads: [sessions[0], sessions[2], sessions[3]] });
  const finished = { ...sessions[2], status: 'completed' };
  await desktop.mouse.move(...await header.evaluate(row => {
    const bounds = row.getBoundingClientRect();
    return [bounds.left + bounds.width / 2, bounds.top + bounds.height / 2] as const;
  }));
  await desktop.mouse.down();
  await emit(desktop, 'kuro-codex-threads', [sessions[0], second, finished, sessions[3]]);
  await expect(header).toHaveAttribute('data-id', 'three');
  await expect(header.getByRole('img', { name: '已完成' })).toBeVisible();
  await desktop.mouse.up();
  expect((await calls(desktop, 'open_codex_thread')).at(-1)?.args).toEqual({ id: 'two' });
  expect((await calls(desktop, 'set_codex_popup')).at(-1)?.args.content).toMatchObject({
    threads: [sessions[0], second, sessions[3]],
  });

  await emit(desktop, 'kuro-codex-threads', [sessions[3], sessions[0], second, finished]);
  await expect(header).toHaveAttribute('data-id', 'three');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
});

for (const [phase, detail] of [['done', 'completionLight'], ['error', 'errorTrouble']] as const) {
  test(`the toggle still opens the updated list when a session switches to ${phase} during the press`, async ({ desktop }) => {
    await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
    const sessions = ['a', 'b', 'c'].map(id => ({ id, title: id, status: 'running', effort: 'persistent', fast: true }));
    await emit(desktop, 'kuro-codex-threads', sessions);
    const toggle = desktop.locator('.codex-stack-toggle');
    const number = await toggle.locator('.codex-stack-count').boundingBox();
    if (!number) throw new Error('Missing session count');
    await desktop.mouse.move(number.x + number.width / 2, number.y + number.height / 2);
    await desktop.mouse.down();
    await emit(desktop, 'kuro-codex-threads', [
      sessions[0], { ...sessions[1], status: phase === 'done' ? 'completed' : 'failed' }, sessions[2],
    ]);
    await emit(desktop, 'kuro-companion', [status(phase)]);
    await desktop.clock.runFor(500);
    expect((await pose(desktop))[detail]).toBe(1);
    await expect(desktop.locator('.codex-stack-latest button')).toHaveAttribute('data-id', 'b');
    await emit(desktop, 'kuro-input', { kind: 'mouseUp', button: 'left' });
    await desktop.mouse.up();
    const openings = await calls(desktop, 'set_codex_popup');
    expect(openings).toHaveLength(1);
    expect(openings[0].args.content).toMatchObject({ threads: [sessions[0], sessions[2]] });
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await toggle.click();
    expect((await calls(desktop, 'set_codex_popup')).at(-1)?.args.content).toBeNull();
  });
}

test('the toggle owns the hit target when the count changes during a press', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const chats = Array.from({ length: 10 }, (_, i) => ({ id: String(i), title: String(i), status: 'running' }));
  await emit(desktop, 'kuro-codex-threads', chats.slice(0, 8));
  const toggle = desktop.locator('.codex-stack-toggle');
  const number = toggle.locator('.codex-stack-count');
  const point = await number.evaluate(el => {
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  const hitsToggle = () => toggle.evaluate((el, p) => document.elementFromPoint(p.x, p.y) === el, point);
  await desktop.mouse.move(point.x, point.y);
  expect(await hitsToggle()).toBe(true);
  await desktop.mouse.down();
  await emit(desktop, 'kuro-codex-threads', chats);
  await expect(toggle).toHaveText('10');
  expect(await hitsToggle()).toBe(true);
  await desktop.mouse.up();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(await calls(desktop, 'set_codex_popup')).toHaveLength(1);
  expect(await calls(desktop, 'open_codex_thread')).toEqual([]);
});

test('pinned presses use the mode color without moving the hit target', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const toggle = desktop.locator('.codex-stack-toggle');
  const face = toggle.locator('.codex-toggle-face');
  const title = desktop.locator('.codex-stack-latest button');
  for (const [effort, color] of [
    [undefined, 'rgb(27, 51, 59)'], ['ultra', 'rgb(36, 41, 83)'], ['persistent', 'rgb(52, 36, 72)'],
  ] as const) {
    await emit(desktop, 'kuro-codex-threads', [
      { id: 'one', title: '第一条', status: 'running', effort },
      { id: 'two', title: '第二条', status: 'running' },
    ]);
    await title.hover();
    await desktop.mouse.down();
    await expect.poll(() => title.evaluate(el => getComputedStyle(el, '::before').backgroundColor))
      .toBe('rgba(6, 16, 36, 0.26)');
    await desktop.mouse.up();
    await toggle.hover();
    const box = await toggle.boundingBox();
    await desktop.mouse.down();
    await desktop.clock.runFor(100);
    await expect(face).toHaveCSS('background-color', color);
    await expect(face).not.toHaveCSS('transform', 'none');
    expect(await toggle.boundingBox()).toEqual(box);
    await desktop.mouse.up();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await desktop.clock.runFor(90);
    await expect(face).toHaveCSS('transform', 'none');
  }
  await desktop.emulateMedia({ reducedMotion: 'reduce' });
  await desktop.mouse.down();
  await expect(face).toHaveCSS('background-color', 'rgb(52, 36, 72)');
  await expect(face).toHaveCSS('transform', 'none');
  await desktop.mouse.up();
});

test('the left edge stays clickable when the count drops from 7 to 6 during a press', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const chats = Array.from({ length: 7 }, (_, i) => ({ id: String(i), title: String(i), status: 'running' }));
  await emit(desktop, 'kuro-codex-threads', chats);
  const toggle = desktop.locator('.codex-stack-toggle');
  await expect(toggle).toHaveText('7');
  const rect = await toggle.boundingBox();
  if (!rect) throw new Error('Missing session toggle');
  const digit = await toggle.locator('.codex-stack-count').evaluateHandle(el => el.firstChild!);
  await desktop.mouse.move(rect.x + 1, rect.y + rect.height / 2);
  await desktop.mouse.down();
  await emit(desktop, 'kuro-codex-threads', chats.slice(1));
  await expect(toggle).toHaveText('6');
  expect(await toggle.boundingBox()).toEqual(rect);
  expect(await digit.evaluate(node => node.isConnected && node.textContent === '6')).toBe(true);
  await desktop.mouse.up();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(desktop.locator('.codex-stack-latest button')).toHaveAttribute('data-id', '1');
  const openings = await calls(desktop, 'set_codex_popup');
  expect(openings).toHaveLength(1);
  expect(openings[0].args.content).toMatchObject({ threads: chats.slice(2) });
  expect(await calls(desktop, 'open_codex_thread')).toEqual([]);
});

test('a completion takes the header and a manual unread mark yields it', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const unread = { id: 'one', title: 'First chat', status: 'unread' };
  const running = { id: 'two', title: 'Second chat', status: 'running' };
  const header = desktop.locator('.codex-stack-latest button');
  await emit(desktop, 'kuro-codex-threads', [unread]);
  await expect(header).toHaveAttribute('data-id', 'one');
  await expect(header.getByRole('img', { name: '已完成' })).toBeVisible();
  await emit(desktop, 'kuro-codex-threads', [unread, running]);
  await expect(header).toHaveAttribute('data-id', 'two');

  await desktop.locator('.codex-stack-toggle').click();
  const finished = { ...unread, status: 'completed' };
  await emit(desktop, 'kuro-codex-threads', [{ ...running, status: 'error' }, finished]);
  await expect(header).toHaveAttribute('data-id', 'one');
  await emit(desktop, 'kuro-codex-threads', [unread, { ...running, status: 'error' }]);
  await expect(header).toHaveAttribute('data-id', 'two');
  await expect(desktop.locator('.codex-stack-toggle')).toHaveAttribute('aria-expanded', 'true');
  expect((await calls(desktop, 'set_codex_popup')).at(-1)?.args.content).toMatchObject({ threads: [unread] });
});

test('a completion read directly in Codex leaves the header without closing the list', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const sessions = ['one', 'two', 'three'].map(id => ({ id, title: id, status: 'running' }));
  await emit(desktop, 'kuro-codex-threads', [{ ...sessions[0], status: 'completed' }, ...sessions.slice(1)]);
  const header = desktop.locator('.codex-stack-latest button');
  const toggle = desktop.locator('.codex-stack-toggle');
  await expect(header).toHaveAttribute('data-id', 'one');
  await toggle.click();

  await emit(desktop, 'kuro-codex-threads', sessions.slice(1));
  await expect(header).toHaveAttribute('data-id', 'two');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect((await calls(desktop, 'set_codex_popup')).at(-1)?.args.content).toMatchObject({ threads: sessions.slice(2) });
  expect(await calls(desktop, 'open_codex_thread')).toEqual([]);
});

test('a restored Codex failure stays red after opening the chat', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const failed = { id: 'failed', title: 'Failed chat', status: 'failed' };
  await emit(desktop, 'kuro-codex-threads', [failed]);
  const header = desktop.locator('.codex-stack-latest button');
  const errorBadge = header.getByRole('img', { name: '执行出错' });
  await expect(errorBadge).toBeVisible();
  await header.click();
  await desktop.clock.runFor(7000);
  expect((await calls(desktop, 'open_codex_thread')).at(-1)?.args).toEqual({ id: failed.id });
  await expect(errorBadge).toBeVisible();

  await emit(desktop, 'kuro-codex-threads', [{ ...failed, status: 'running' }]);
  await expect(errorBadge).toHaveCount(0);
});

test('restored Codex failures outrank running and unread chats until they are archived', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const running = { id: 'running', title: 'Running chat', status: 'running' };
  const unread = { id: 'unread', title: 'Unread chat', status: 'unread' };
  const failed = { id: 'failed', title: 'Failed chat', status: 'failed' };
  const olderFailure = { id: 'older-failure', title: 'Older failure', status: 'failed' };
  const newRun = { id: 'new-run', title: 'New run', status: 'running' };
  const header = desktop.locator('.codex-stack-latest button');
  const toggle = desktop.locator('.codex-stack-toggle');

  await emit(desktop, 'kuro-codex-threads', [running, unread, failed, olderFailure]);
  await expect(header).toHaveAttribute('data-id', failed.id);
  await expect(header.getByRole('img', { name: '执行出错' })).toBeVisible();
  await toggle.click();

  await emit(desktop, 'kuro-codex-threads', [newRun, running, unread, failed, olderFailure]);
  await expect(header).toHaveAttribute('data-id', failed.id);
  await emit(desktop, 'kuro-codex-threads', [newRun, running, unread, olderFailure]);
  await expect(header).toHaveAttribute('data-id', olderFailure.id);
  await expect(toggle).toHaveText('4');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const popup = (await calls(desktop, 'set_codex_popup')).at(-1)?.args.content;
  expect(popup).toMatchObject({ threads: [running, unread, newRun] });

  const completed = { ...newRun, status: 'completed' };
  await emit(desktop, 'kuro-codex-threads', [completed, running, unread, olderFailure]);
  await expect(header).toHaveAttribute('data-id', completed.id);
});

test('collapsed session layers clear the idle head at regular and small scales', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-codex-threads', ['one', 'two', 'three'].map(id => ({ id, title: id, status: 'running' })));
  const stack = desktop.locator('#codex-stack');
  for (const { width, height, scale, gap } of [
    { width: 420, height: 444, scale: 1, gap: 8 },
    { width: 210, height: 251, scale: .5, gap: 3 },
    { width: 105, height: 155, scale: .25, gap: 3 },
  ]) {
    await desktop.setViewportSize({ width, height });
    await desktop.evaluate((scale) => {
      window.dispatchEvent(new Event('resize'));
      window.desktopTest.patchSettings({ scale });
    }, scale);
    for (let sample = 0; sample < 4; sample++) {
      await desktop.clock.runFor(250);
      await expect(stack.locator('.codex-stack-panel')).toHaveCSS('height', '44px');
      const clearance = await stack.evaluate(el => {
        const [, skewY, , height, , top] = window.desktopTest.transform!;
        const headTop = (top + Math.min(0, skewY) + Math.min(0, height)) * innerHeight;
        const back = getComputedStyle(el, '::before');
        const stackBottom = el.getBoundingClientRect().top + parseFloat(back.top) + parseFloat(back.height);
        return headTop - stackBottom;
      });
      expect(clearance, `idle head clearance at scale ${scale}`).toBeGreaterThan(gap);
    }
  }
});

test('the Codex stack opens the upper list and preserves order and expansion after a click', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const longTitle = '核对 Codex 会话叠层在并行任务、窄窗口和快速状态切换时的行为并记录回归测试'.repeat(3);
  const threads = Array.from({ length: 14 }, (_, i) => ({
    id: `codex-test-${i}`, title: i < 2 ? longTitle + i : `项目会话 ${i}`,
    status: i < 2 ? 'running' : 'completed',
  }));
  await emit(desktop, 'kuro-codex-threads', threads);
  const stack = desktop.locator('#codex-stack');
  const latest = stack.locator('.codex-stack-latest button');
  const toggle = stack.locator('.codex-stack-toggle');
  await expect(toggle).toHaveText('14');
  await expect(stack).toHaveCSS('top', '1px');
  await expect(stack.locator('.codex-stack-panel')).toHaveCSS('z-index', '1');
  expect(await stack.evaluate(el => getComputedStyle(el, '::after').zIndex)).toBe('0');
  await expect(latest.locator('.codex-title-sweep-band')).toHaveCSS('animation-name', 'codex-thread-sweep');
  await expect(latest.locator('.codex-title-sweep-band')).toHaveCSS('animation-timing-function', 'steps(46)');
  await expect(latest.locator('.codex-title-highlight')).toHaveAttribute('data-title', threads[0].title);
  await expect(latest.locator('.codex-title-highlight')).toHaveCSS('animation-name', 'codex-thread-sweep-highlight');
  await latest.hover();
  const cardHover = () => latest.evaluate(row => {
    const style = getComputedStyle(row, '::before');
    return { background: style.backgroundColor, inset: style.inset };
  });
  await expect.poll(cardHover).toEqual({ background: 'rgb(35, 55, 63)', inset: '0px' });
  await desktop.clock.runFor(410);
  await expect(stack.getByRole('tooltip')).toHaveText(longTitle + '0');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect((await calls(desktop, 'set_codex_popup')).at(-1)?.args.content).toMatchObject({
    threads: threads.slice(1),
  });
  await latest.hover();
  await desktop.clock.runFor(410);
  await expect(stack.getByRole('tooltip')).toHaveText(longTitle + '0');
  const renamed = { ...threads[0], title: '更新后的标题 ' + longTitle };
  await emit(desktop, 'kuro-codex-threads', [renamed, ...threads.slice(1)]);
  await desktop.clock.runFor(410);
  await expect(stack.getByRole('tooltip')).toHaveText(renamed.title);
  await emit(desktop, 'kuro-codex-threads', threads);
  await desktop.mouse.move(2, 80);
  await expect(stack.getByRole('tooltip')).toBeHidden();
  await emit(desktop, 'kuro-codex-popup-title', threads[1].id);
  await expect(stack.getByRole('tooltip')).toHaveText(longTitle + '1');
  await expect(stack.getByRole('tooltip')).toHaveCSS('background-color', 'rgb(28, 42, 51)');
  await emit(desktop, 'kuro-codex-popup-title', null);
  await expect(stack.getByRole('tooltip')).toBeHidden();
  await expect(latest).toHaveAttribute('data-status', 'running');
  await expect(latest.getByRole('img')).toHaveCount(0);
  const finished = { ...threads[0], status: 'completed' };
  await emit(desktop, 'kuro-codex-threads', [...threads.slice(1)].reverse().concat(finished));
  await expect(latest).toContainText(longTitle + '0');
  await expect(latest.getByRole('img', { name: '已完成' })).toBeVisible();
  await expect(latest.locator('.codex-stack-title')).toHaveCSS('color', 'rgb(77, 221, 152)');
  await expect(latest.locator('.codex-stack-title')).toHaveCSS('animation-name', 'none');
  await latest.click();
  await expect.poll(cardHover).toEqual({ background: 'rgba(0, 0, 0, 0)', inset: '0px' });
  expect(await calls(desktop, 'open_codex_thread')).toEqual([{ command: 'open_codex_thread', args: { id: threads[0].id } }]);
  await emit(desktop, 'kuro-codex-threads', [...threads.slice(1)].reverse());
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(latest).toContainText(longTitle + '1');
  expect((await calls(desktop, 'set_codex_popup')).at(-1)?.args.content).toMatchObject({
    threads: threads.slice(2),
  });

  const unread = { ...finished, status: 'unread' };
  await emit(desktop, 'kuro-codex-threads', [unread, ...threads.slice(1)]);
  await expect(latest).toContainText(longTitle + '1');
  expect((await calls(desktop, 'set_codex_popup')).at(-1)?.args.content).toMatchObject({
    threads: [...threads.slice(2), unread],
  });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');

  await emit(desktop, 'kuro-privacy', true);
  await expect(stack).toBeHidden();
  expect((await calls(desktop, 'set_codex_popup')).at(-1)?.args).toEqual({ content: null });
  expect((await calls(desktop, 'set_codex_stack_bounds')).at(-1)?.args).toEqual({ bounds: null, sessionVisible: false, quotaVisible: false, promptHeight: 0 });
  await emit(desktop, 'kuro-privacy', false);
  await expect(latest).toBeVisible();
  await emit(desktop, 'kuro-codex-threads', threads.slice(0, 2));
  expect(await stack.evaluate(el => getComputedStyle(el, '::before').display)).toBe('none');
  expect(await stack.evaluate(el => getComputedStyle(el, '::after').display)).toBe('block');
  await emit(desktop, 'kuro-codex-threads', threads.slice(2, 4));
  await latest.hover();
  await desktop.clock.runFor(410);
  await expect(stack.getByRole('tooltip')).toBeHidden();
});

test('the full title follows the hovered session mode even for identical titles', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const title = '核对桌宠会话标题和不同模式下的悬停样式是否保持一致';
  const ultra = { id: 'u', title, status: 'running', effort: 'ultra', fast: true };
  const persistent = { ...ultra, id: 'p', effort: 'persistent' };
  const normal = { id: 'n', title, status: 'running' };
  const tip = desktop.locator('.codex-stack-tooltip');
  await emit(desktop, 'kuro-codex-threads', [ultra, persistent, normal]);
  await desktop.locator('.codex-stack-latest button').hover();
  await desktop.clock.runFor(400);
  await expect(tip).toHaveText(title);
  await expect(tip).toHaveCSS('border-top-color', 'rgb(64, 73, 112)');
  await expect(tip).toHaveCSS('background-image', 'none');
  await expect(tip).toHaveCSS('background-color', 'rgb(32, 38, 64)');
  await desktop.locator('.codex-stack-toggle').click();
  await emit(desktop, 'kuro-codex-popup-title', persistent.id);
  await expect(tip).toHaveCSS('border-top-color', 'rgb(83, 67, 102)');
  await expect(tip).toHaveCSS('background-image', 'none');
  await expect(tip).toHaveCSS('background-color', 'rgb(44, 35, 59)');
  await emit(desktop, 'kuro-codex-threads', [ultra, { ...persistent, effort: 'ultra' }, normal]);
  await expect(tip).toHaveAttribute('data-effort', 'ultra');
  await expect(tip).toHaveCSS('background-color', 'rgb(32, 38, 64)');
  await emit(desktop, 'kuro-codex-popup-title', normal.id);
  await expect(tip).toHaveCSS('background-image', 'none');
  await expect(tip).toHaveCSS('background-color', 'rgb(28, 42, 51)');
  await emit(desktop, 'kuro-codex-threads', [{ ...ultra, status: 'completed' }, persistent, normal]);
  await desktop.locator('.codex-stack-latest button').hover();
  await desktop.clock.runFor(400);
  await expect(tip).toHaveCSS('background-image', 'none');
  await emit(desktop, 'kuro-privacy', true);
  await expect(tip).toBeHidden();
  await expect(tip).toHaveText('');
});

test('expanded session titles are single-line and only truncated rows send a tooltip', async ({ desktop }) => {
  await desktop.goto('/codex-threads.html');
  await desktop.setViewportSize({ width: 294, height: 90 });
  const long = { id: 'long-chat', title: '一个会话标题需要足够长才能超出展开列表的一行显示宽度'.repeat(3), status: 'running' };
  const short = { id: 'short-chat', title: '短会话', status: 'running' };
  await emit(desktop, 'kuro-codex-popup', { threads: [long, short], language: 'zh-CN' });
  await desktop.clock.runFor(230);
  const longRow = desktop.getByRole('button', { name: long.title });
  const shortRow = desktop.getByRole('button', { name: short.title });
  const title = longRow.locator('.codex-stack-title');
  await expect(title).toHaveCSS('white-space', 'nowrap');
  await expect(title).toHaveCSS('text-overflow', 'ellipsis');
  await expect(title).toHaveCSS('height', '16px');
  await expect(longRow).not.toHaveAttribute('title', /.+/);
  await expect(shortRow).not.toHaveAttribute('title', /.+/);

  const tooltipEvents = async () => (await calls(desktop, 'plugin:event|emit_to'))
    .filter(call => call.args.event === 'kuro-codex-popup-title');
  await shortRow.hover();
  await desktop.clock.runFor(430);
  expect(await tooltipEvents()).toHaveLength(0);
  await longRow.hover();
  await desktop.clock.runFor(430);
  expect((await tooltipEvents()).at(-1)?.args).toMatchObject({
    target: { label: 'main' }, event: 'kuro-codex-popup-title', payload: long.id,
  });
  await shortRow.hover();
  await desktop.clock.runFor(430);
  expect((await tooltipEvents()).map(({ args }) => args.payload)).toEqual([long.id, null]);

  await emit(desktop, 'kuro-codex-popup-hover', [0.25, 0.25]);
  await desktop.clock.runFor(430);
  expect((await tooltipEvents()).at(-1)?.args.payload).toBe(long.id);
  await emit(desktop, 'kuro-codex-popup-hover', null);
  await desktop.clock.runFor(40);
  expect((await tooltipEvents()).at(-1)?.args.payload).toBeNull();
});

test('Codex mode effects follow the running thread and Fast stays independent', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.quota = { provider: 'codex', epoch: 1, windows: [
      { minutes: 300, remaining: 68, resetsAt: Date.now() / 1000 + 500 },
    ] };
    window.desktopTest.patchSettings({ companionEnabled: true, allowCodexQuotaHttp: true });
  });
  const first = { id: 'a', title: '优化桌宠会话列表', status: 'running', compactionCount: 3 };
  const second = { id: 'b', title: '整理模型', status: 'running', effort: 'persistent', fast: true };
  const third = { id: 'c', title: '检查布局', status: 'running', effort: 'ultra' };
  const update = (change: Record<string, unknown>) =>
    emit(desktop, 'kuro-codex-threads', [{ ...first, ...change }, second, third]);
  const stack = desktop.locator('#codex-stack');
  const header = stack.locator('.codex-stack-header');
  const row = header.locator('.codex-stack-thread');
  const bg = row.locator('.codex-mode-bg');
  await update({});
  await expect(stack).toHaveAttribute('data-behind-persistent', '');
  await expect(stack).toHaveAttribute('data-behind-ultra', '');
  await expect(bg).toBeHidden();
  await expect(row.locator('.codex-fast')).toBeHidden();
  await update({ effort: 'ultra', fast: true });
  await expect(stack.locator('.codex-stack-panel')).toHaveCSS('height', '60px');
  await expect(row).toHaveAttribute('data-id', 'a');
  await expect(row.getByRole('img', { name: 'Fast' })).toBeVisible();
  await expect(bg).toBeVisible();
  expect(await bg.boundingBox()).toEqual(await header.boundingBox());
  const track = (await stack.locator('.quota-track').boundingBox())!;
  const titleRow = (await header.boundingBox())!;
  expect(track.y - titleRow.y - titleRow.height).toBe(8);
  await expect(bg).toHaveCSS('mask-image', 'none');
  const effects = () => bg.evaluate(el => el.getAnimations({ subtree: true })
    .map(a => (a as CSSAnimation).animationName));
  expect(await effects()).toContain('codex-lilac');
  expect(await effects()).not.toContain('codex-stars');
  expect((await effects()).filter(name => name === 'codex-dust')).toHaveLength(2);
  await expect(row).toHaveCSS('column-gap', '3px');
  const fastEffects = await row.locator('.codex-fast').evaluate(el =>
    el.getAnimations({ subtree: true }).map(a => (a.effect as KeyframeEffect).getKeyframes()));
  expect(fastEffects).toHaveLength(2);
  expect(fastEffects.flat().some(frame => 'color' in frame || 'backgroundColor' in frame)).toBe(false);
  await expect(row.locator('.codex-title-sweep')).toBeHidden();
  await expect(row.locator('.codex-compaction-count')).toHaveText('3');
  await update({ effort: 'persistent' });
  const icon = row.locator('.codex-mode-icon');
  await expect(icon).toHaveAccessibleName('Persistent');
  await expect(icon.locator('svg')).toBeVisible();
  await expect(icon.locator('svg')).toHaveCSS('width', '17px');
  await expect(icon.locator('svg')).toHaveCSS('filter', /drop-shadow.*4px/);
  const aspect = await icon.locator('path').first().evaluate(el => {
    const box = (el as SVGPathElement).getBBox();
    const stroke = parseFloat(getComputedStyle(el).strokeWidth);
    return (box.width + stroke) / (box.height + stroke);
  });
  expect(aspect).toBeCloseTo(30 / 13.5, 2);
  await expect(icon.locator('.codex-fast')).toBeHidden();
  const loop = icon.locator('.codex-loop-track');
  await expect(loop).toHaveCSS('animation-duration', '2.8s');
  const checkLoop = async (samples: number) => {
    const timings = await icon.evaluate(el => el.getAnimations({ subtree: true }).map(a => ({
      duration: Number(a.effect!.getTiming().duration),
      keys: [...new Set((a.effect as KeyframeEffect).getKeyframes()
        .flatMap(frame => Object.keys(frame)))],
    })));
    expect(timings).toHaveLength(2);
    expect(timings.map(t => t.duration).sort((a, b) => a - b))
      .toEqual([expect.closeTo(16000 / 120, 1), expect.closeTo(samples * 1000 / 120, 1)]);
    for (const { keys } of timings) {
      expect(keys).toContain('transform');
      expect(keys).not.toContain('strokeDashoffset');
      expect(keys).not.toContain('filter');
    }
  };
  await checkLoop(336);
  const titleX = (await row.locator('.codex-stack-title').boundingBox())!.x;
  await update({ effort: 'persistent', fast: true });
  await expect(icon).toHaveAccessibleName('Persistent + Fast');
  expect((await row.locator('.codex-stack-title').boundingBox())!.x).toBe(titleX);
  const lightning = icon.locator('.codex-fast');
  await expect(lightning).toBeHidden();
  await expect(icon.locator('path').first()).toHaveCSS('stroke', /url\(.*#codex-loop-/);
  await checkLoop(224);
  expect(await effects()).toContain('codex-stars');
  expect(await effects()).not.toContain('codex-dust');
  await expect(bg).toHaveCSS('mask-image', 'none');
  await header.locator('.codex-stack-toggle').click();
  expect((await calls(desktop, 'set_codex_popup')).at(-1)?.args.content).toMatchObject({ threads: [second, third] });
  await update({ fast: true });
  await expect(bg).toBeHidden();
  await expect(icon.locator('svg')).toBeHidden();
  await expect(loop).toBeHidden();
  await expect(icon).toHaveAccessibleName('Fast');
  await expect(lightning).toHaveCSS('height', '17px');
  await expect(row.locator('.codex-fast')).toBeVisible();
  await expect(row.locator('.codex-title-sweep')).toBeVisible();
  const sweep = row.locator('.codex-title-sweep-band');
  expect(await sweep.evaluate(el => el.getAnimations()[0].effect!.getTiming().duration))
    .toBeCloseTo(1850 / 1.5, 1);
  await update({ status: 'completed', effort: 'persistent', fast: true });
  await expect(icon).toBeHidden();
  await expect(row.locator('.codex-fast')).toBeHidden();
  await expect(bg).toBeHidden();
  await expect(row.locator('.codex-thread-badge')).toHaveText('✓');
  await expect(stack.locator('.agent-quota')).toBeVisible();
});

test('Persistent highlights advance one cell at a time and stay aligned across wraps', async ({ desktop }) => {
  await desktop.goto('/codex-threads.html');
  await desktop.setViewportSize({ width: 294, height: 134 });
  const threads = [false, true, true].map((fast, i) => ({
    id: String(i), title: '测试', status: 'running', effort: 'persistent', fast,
  }));
  await emit(desktop, 'kuro-codex-popup', { language: 'zh-CN', threads });
  const tracks = desktop.locator('.codex-loop-track');
  await expect(tracks).toHaveCount(3);
  const images = await tracks.evaluateAll(els => els.map(el => getComputedStyle(el, '::before').backgroundImage));
  expect(images[0]).toContain('data:image/svg+xml');
  expect(images[1]).toEqual(images[2]);
  expect(images[0]).not.toEqual(images[1]);
  for (const [index, count] of [336, 224].entries()) {
    const mismatch = await tracks.nth(index).evaluate((el, total) => {
      const animations = el.getAnimations({ subtree: true });
      for (const a of animations) a.pause();
      for (const i of [...Array.from({ length: total + 1 }, (_, i) => i), total * 1000 - 1, total * 1000]) {
        for (const a of animations) a.currentTime = i * 1000 / 120;
        const x = new DOMMatrix(getComputedStyle(el, '::before').transform).m41;
        const y = new DOMMatrix(getComputedStyle(el).transform).m42;
        if (x !== -(i % 16) * 17 || y !== -Math.floor((i % total) / 16) * 17) return { i, x, y };
      }
      return null;
    }, count);
    expect(mismatch).toBeNull();
  }
});

test('Codex mode effects in the popup clear on error and respect reduced motion', async ({ desktop }) => {
  await desktop.goto('/codex-threads.html');
  await desktop.setViewportSize({ width: 294, height: 134 });
  const first = { id: 'a', title: '检查材质', status: 'running', effort: 'persistent', fast: true };
  const second = { id: 'b', title: '整理模型', status: 'running', effort: 'ultra', fast: true };
  const update = (status: string) => emit(desktop, 'kuro-codex-popup', { language: 'zh-CN', threads: [
    { ...first, status }, second, { id: 'c', title: '检查布局', status: 'running' },
  ] });
  await update('running');
  const rows = desktop.locator('.codex-stack-thread');
  await expect(rows.locator('.codex-fast:visible')).toHaveCount(1);
  await expect(rows.locator('.codex-mode-icon svg:visible')).toHaveCount(1);
  await expect(rows.first().locator('.codex-mode-icon')).toHaveAccessibleName('Persistent + Fast');
  const bg = rows.first().locator('.codex-mode-bg');
  await expect(rows.locator('.codex-mode-bg:visible')).toHaveCount(0);
  await expect(rows.locator('.codex-title-sweep:visible')).toHaveCount(3);
  const ink = await rows.locator('.codex-stack-title').evaluateAll(labels =>
    labels.map(label => getComputedStyle(label).backgroundImage));
  expect(ink[0]).toContain('linear-gradient');
  expect(ink[1]).toContain('linear-gradient');
  expect(ink[0]).not.toBe(ink[1]);
  expect(ink[2]).toBe('none');
  await update('failed');
  await expect(bg).toBeHidden();
  await expect(rows.first().locator('.codex-mode-icon')).toBeHidden();
  await expect(rows.first().locator('.codex-thread-badge')).toHaveText('!');
  await expect(rows.locator('.codex-fast:visible')).toHaveCount(1);
  await desktop.emulateMedia({ reducedMotion: 'reduce' });
  await update('running');
  await expect(rows.locator('.codex-title-sweep:visible')).toHaveCount(0);
  await expect(rows.first().locator('.codex-mode-icon svg')).toBeVisible();
  await expect(rows.first().locator('.codex-loop-light')).toBeHidden();
  await expect(rows.first().locator('.codex-fast')).toBeHidden();
  await expect(rows.first().locator('.codex-mode-icon path').first()).toHaveCSS('stroke', /url\(.*#codex-loop-/);
  await expect(bg).toBeHidden();
  expect(await rows.first().evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  await rows.nth(1).click();
  expect((await calls(desktop, 'open_codex_thread')).at(-1)?.args.id).toBe('b');
});

test('Fast uses 1.5x title sweep speed for every running mode without changing the bolt pulse', async ({ desktop }) => {
  await desktop.goto('/codex-threads.html');
  await desktop.setViewportSize({ width: 294, height: 134 });
  const rows = desktop.locator('.codex-popup-list .codex-stack-thread');
  for (const fast of [false, true, false]) {
    const threads = [undefined, 'ultra', 'persistent'].map((effort, i) => ({
      id: 'mode-' + i, title: '检查会话联动 ' + i, status: 'running', effort, fast,
    }));
    await emit(desktop, 'kuro-codex-popup', { threads, language: 'zh-CN' });
    await expect(rows.locator('.codex-fast:visible')).toHaveCount(fast ? 2 : 0);
    if (!fast) await expect(rows.nth(2).locator('.codex-mode-icon path').first()).toHaveCSS('stroke', 'rgb(200, 151, 255)');
    await expect(rows.nth(2).locator('.codex-mode-icon svg')).toBeVisible();
    await expect(rows.nth(2).locator('.codex-mode-icon')).toHaveAccessibleName(fast ? 'Persistent + Fast' : 'Persistent');
    const periods = await rows.evaluateAll(els => els.map(el =>
      [...el.querySelectorAll('.codex-title-sweep-band, .codex-title-highlight')].map(node =>
        node.getAnimations()[0]?.effect?.getTiming().duration)));
    const expected = fast ? [1850 / 1.5, 1600, 1600] : [1850, 2400, 2400];
    expect(periods).toEqual(expected.map(ms => [expect.closeTo(ms, 1), expect.closeTo(ms, 1)]));
    if (fast) await expect(rows.first().locator('.codex-fast')).toHaveCSS('animation-duration', '1.6s');
  }
});

test('Codex popup runs effects only on visible rows and resumes after scrolling', async ({ desktop }) => {
  await desktop.goto('/codex-threads.html');
  await desktop.setViewportSize({ width: 294, height: 134 });
  const threads = Array.from({ length: 9 }, (_, i) => ({
    id: 'mode-' + i, title: '渲染测试 ' + i, status: 'running',
    effort: ['ultra', 'persistent', undefined][i % 3], fast: true,
  }));
  const show = () => emit(desktop, 'kuro-codex-popup', { threads, language: 'zh-CN' });
  await show();
  const list = desktop.locator('.codex-popup-list');
  const rows = list.locator('.codex-stack-thread');
  const moving = () => rows.evaluateAll(els => els.map(el =>
    el.getAnimations({ subtree: true }).some(a => a.playState === 'running')));
  await expect.poll(moving).toEqual([true, true, true, false, false, false, false, false, false]);
  await expect(rows.first()).toHaveCSS('column-gap', '3px');
  await list.evaluate(el => { el.scrollTop = 22; });
  await expect.poll(moving).toEqual([true, true, true, true, false, false, false, false, false]);
  await list.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await expect.poll(moving).toEqual([false, false, false, false, false, false, true, true, true]);
  await list.evaluate(el => { el.scrollTop = 0; });
  await expect.poll(moving).toEqual([true, true, true, false, false, false, false, false, false]);
  await emit(desktop, 'kuro-codex-popup', null);
  await expect(rows).toHaveCount(0);
  await show();
  await expect.poll(moving).toEqual([true, true, true, false, false, false, false, false, false]);
});

test('Codex session cards show and update each compaction count without changing the featured chat', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const first = { id: 'head-chat', title: '测试中的会话', status: 'running', compactionCount: 2 };
  const second = { id: 'other-chat', title: '另一条测试会话', status: 'unread' };
  await emit(desktop, 'kuro-codex-threads', [first, second]);
  const header = desktop.locator('.codex-stack-latest button');
  await expect(header).toHaveAccessibleName('压缩 2 次 测试中的会话');
  const counter = header.getByRole('img', { name: '压缩 2 次' });
  await expect(counter).toHaveText('2');
  const icon = (await header.locator('.codex-thread-icon').boundingBox())!;
  const circle = (await counter.boundingBox())!;
  expect(circle.width).toBe(circle.height);
  expect(circle.x + circle.width).toBeGreaterThan(icon.x + icon.width);
  expect(circle.y).toBeLessThan(icon.y);
  await desktop.locator('.codex-stack-toggle').click();

  const updated = { ...second, compactionCount: 12 };
  await emit(desktop, 'kuro-codex-threads', [{ ...first, compactionCount: 3 }, updated]);
  await expect(header).toHaveAccessibleName('压缩 3 次 测试中的会话');
  await expect(header.getByRole('img', { name: '压缩 3 次' })).toHaveText('3');
  const popup = (await calls(desktop, 'set_codex_popup')).at(-1)?.args.content;
  expect(popup).toMatchObject({ threads: [updated] });

  await desktop.locator('#pet-canvas').dispatchEvent('contextmenu');
  const switcher = desktop.getByRole('button', { name: '显示会话压缩次数' });
  await expect(switcher).toBeVisible();
  await switcher.evaluate((button: HTMLButtonElement) => button.click());
  await expect(switcher).toHaveAttribute('aria-pressed', 'false');
  await expect(header).toHaveAccessibleName('测试中的会话');
  const hiddenPopup = (await calls(desktop, 'set_codex_popup')).at(-1)?.args.content;
  expect(hiddenPopup).toMatchObject({
    threads: [{ id: updated.id, title: updated.title, status: updated.status }],
  });
  expect(JSON.stringify(hiddenPopup)).not.toContain('compactionCount');

  await switcher.evaluate((button: HTMLButtonElement) => button.click());
  await expect(switcher).toHaveAttribute('aria-pressed', 'true');
  await expect(header.getByRole('img', { name: '压缩 3 次' })).toHaveText('3');
  expect((await calls(desktop, 'set_codex_popup')).at(-1)?.args.content).toMatchObject({ threads: [updated] });

  await desktop.goto('/codex-threads.html');
  await emit(desktop, 'kuro-codex-popup', hiddenPopup as Record<string, unknown>);
  await expect(desktop.getByRole('img', { name: '已完成' })).toBeVisible();
  await expect(desktop.locator('.codex-compaction-count')).toBeHidden();
  await emit(desktop, 'kuro-codex-popup', { threads: [updated, { ...first, compactionCount: 0 }], language: 'zh-CN' });
  const popupCounter = desktop.getByRole('img', { name: '压缩 12 次' });
  await expect(popupCounter).toHaveText('12');
  const twoDigits = (await popupCounter.boundingBox())!;
  const completed = (await desktop.getByRole('img', { name: '已完成' }).boundingBox())!;
  expect(twoDigits.width).toBeGreaterThanOrEqual(circle.width);
  expect(twoDigits.y + twoDigits.height).toBeLessThan(completed.y);
  const uncompressed = desktop.getByRole('button', { name: '测试中的会话', exact: true });
  await expect(uncompressed).toBeVisible();
  await expect(uncompressed.locator('.codex-compaction-count')).toBeHidden();
});

test('the upper Codex window scrolls and launches chats without sending a close request', async ({ desktop }) => {
  await desktop.goto('/codex-threads.html');
  const list = desktop.locator('.codex-popup-list');
  await desktop.setViewportSize({ width: 294, height: 134 });
  const threads = Array.from({ length: 10 }, (_, i) => ({
    id: `codex-popup-${i}`, title: `Codex 会话 ${i}`, status: i === 9 ? 'unread' : 'running',
  }));
  await emit(desktop, 'kuro-codex-popup', { threads, language: 'zh-CN' });
  await expect(list.getByRole('button')).toHaveCount(10);
  await list.hover();
  await desktop.mouse.wheel(0, 800);
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(250);
  const running = list.getByRole('button').filter({ hasText: 'Codex 会话 8' });
  await expect(running.getByRole('img')).toHaveCount(0);
  await expect(running.locator('.codex-title-sweep-band')).toHaveCSS('animation-name', 'codex-thread-sweep');
  const finished = list.getByRole('button').filter({ hasText: 'Codex 会话 9' });
  await expect(finished.getByRole('img', { name: '已完成' })).toBeVisible();
  await expect(finished.locator('.codex-stack-title')).toHaveCSS('color', 'rgb(77, 221, 152)');
  await emit(desktop, 'kuro-codex-popup', { threads: [...threads.slice(0, 9), { ...threads[9], status: 'error' }], language: 'zh-CN' });
  await expect(finished.getByRole('img', { name: '执行出错' })).toHaveText('!');
  await expect(finished.locator('.codex-stack-title')).toHaveCSS('color', 'rgb(255, 139, 145)');
  await emit(desktop, 'kuro-codex-popup', { threads, language: 'zh-CN' });
  await finished.hover();
  await expect(finished).toHaveCSS('background-color', 'rgb(41, 67, 73)');
  await finished.click();
  await expect(finished).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await running.hover();
  await finished.hover();
  await expect(finished).toHaveCSS('background-color', 'rgb(41, 67, 73)');
  expect(await calls(desktop, 'open_codex_thread')).toEqual([{ command: 'open_codex_thread', args: { id: threads[9].id } }]);
  expect(await calls(desktop, 'close_codex_popup')).toEqual([]);
  await emit(desktop, 'kuro-codex-popup', { threads: threads.slice(0, -1), language: 'zh-CN' });
  await expect(list.getByRole('button')).toHaveCount(9);
});

test('the expanded list hovers and opens the next row after Codex takes focus', async ({ desktop }) => {
  await desktop.goto('/codex-threads.html');
  const viewport = { width: 294, height: 90 };
  await desktop.setViewportSize(viewport);
  const threads = [
    { id: 'first-session', title: '会话一', status: 'running' },
    { id: 'second-session', title: '会话二', status: 'running' },
  ];
  await emit(desktop, 'kuro-codex-popup', { threads, language: 'zh-CN' });
  const first = desktop.getByRole('button', { name: '会话一' });
  const second = desktop.getByRole('button', { name: '会话二' });
  await expect(first).toBeVisible();
  await desktop.clock.runFor(240);
  const hover = async (x: number, y: number) => {
    await emit(desktop, 'kuro-codex-popup-hover', [x / viewport.width, y / viewport.height]);
    await desktop.clock.runFor(35);
  };

  await hover(40, 22);
  await expect(first).toHaveCSS('background-color', 'rgb(41, 67, 73)');
  await first.click();
  await expect(first).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await desktop.evaluate(() => window.dispatchEvent(new Event('blur')));
  await desktop.evaluate(({ width, height }) => {
    const hitTest = document.elementFromPoint;
    let hitTests = 0;
    document.elementFromPoint = (x, y) => {
      hitTests++;
      return hitTest.call(document, x, y);
    };
    for (let y = 22; y <= 66; y++) window.desktopTest.emit('kuro-codex-popup-hover', [40 / width, y / height]);
    requestAnimationFrame(() => {
      document.elementFromPoint = hitTest;
      document.body.dataset.hoverHitTests = String(hitTests);
    });
  }, viewport);
  await desktop.clock.runFor(35);
  await expect(desktop.locator('body')).toHaveAttribute('data-hover-hit-tests', '1');
  await expect(second).toHaveCSS('background-color', 'rgb(41, 67, 73)');
  await expect(first).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await second.click();
  expect((await calls(desktop, 'open_codex_thread')).map(call => call.args.id)).toEqual(['first-session', 'second-session']);

  await hover(40, 22);
  await expect(first).toHaveCSS('background-color', 'rgb(41, 67, 73)');
  await emit(desktop, 'kuro-codex-popup-hover', null);
  await desktop.clock.runFor(35);
  await expect(first).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  expect(await calls(desktop, 'close_codex_popup')).toEqual([]);
});

test('the pinned session re-highlights and opens on the first click after Codex takes focus', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  const threads = [
    { id: 'pinned-first', title: '会话一', status: 'running' },
    { id: 'pinned-second', title: '会话二', status: 'running' },
  ];
  await emit(desktop, 'kuro-codex-threads', threads);
  const header = desktop.locator('.codex-stack-latest button');
  const toggle = desktop.locator('.codex-stack-toggle');
  const nativeCursor = async (button?: typeof header) => {
    const point = button ? await button.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return [(rect.left + rect.width / 2) / innerWidth, (rect.top + rect.height / 2) / innerHeight];
    }) : undefined;
    await emit(desktop, 'kuro-cursor', {
      relX: 0.5, relY: -0.1, insideWindow: false, overFufu: false,
      ...(point ? { codexHeaderPoint: point } : {}),
    });
  };
  await nativeCursor(header);
  await expect(header).toHaveAttribute('data-header-hover', '');
  await header.click();
  await expect(header).toHaveAttribute('data-pointer-activated', '');
  await desktop.evaluate(() => window.dispatchEvent(new Event('blur')));
  await emit(desktop, 'kuro-codex-threads', [threads[0], { ...threads[1], status: 'completed' }]);
  await nativeCursor(toggle);
  await expect(toggle).toHaveAttribute('data-header-hover', '');
  await nativeCursor(header);
  await expect(header).toHaveAttribute('data-header-hover', '');
  await expect(header).not.toHaveAttribute('data-pointer-activated', '');
  await header.click();
  expect((await calls(desktop, 'open_codex_thread')).map(call => call.args.id))
    .toEqual(['pinned-first', 'pinned-second']);
  await nativeCursor();
  await expect(header).not.toHaveAttribute('data-header-hover', '');
});

test('OBS consumes companion state and privacy from the event stream', async ({ page }) => {
  await page.addInitScript(() => {
    class CaptureStream extends EventTarget {
      constructor() {
        super();
        Object.defineProperty(window, 'captureObs', {
          value: (type: string, body: unknown) =>
            this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(body) })),
        });
      }
    }
    Object.defineProperty(window, 'EventSource', { value: CaptureStream });
  });
  await page.goto('/obs.html');
  const live = page.locator('#companion-live');
  await page.evaluate((companion) => Reflect.get(window, 'captureObs')('state', {
    settings: { companionEnabled: true, language: 'en-US' }, privacy: true, companion,
  }), [status('working')]);
  await expect(live).toBeEmpty();
  await page.evaluate(() => Reflect.get(window, 'captureObs')('privacy', false));
  await expect(live).toHaveText('Codex · Working');
  await page.evaluate((companion) => Reflect.get(window, 'captureObs')('companion', companion), [status('done', 2)]);
  await expect(live).toHaveText('Codex · Done');
});

test('quota grant and revocation failures require explicit retries', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.failQuotaSave = true;
    window.desktopTest.patchSettings({ companionEnabled: true });
  });
  await emit(desktop, 'kuro-codex-hook-verified', true);
  await desktop.locator('#quota-accept').click();
  await expect(desktop.locator('#quota-prompt-error')).toBeVisible();
  expect(await calls(desktop, 'get_agent_quota')).toHaveLength(0);
  await desktop.evaluate(() => { window.desktopTest.failQuotaSave = false; });
  await desktop.locator('#quota-accept').click();
  await expect(desktop.locator('#quota-prompt')).toBeHidden();
  expect(await calls(desktop, 'get_agent_quota')).toHaveLength(1);
  await desktop.evaluate(() => {
    window.desktopTest.failQuotaSave = true;
    document.getElementById('toggle-agent-quota')!.click();
  });
  const warning = desktop.locator('#quota-save-warning');
  await expect(warning).toHaveJSProperty('hidden', false);
  await expect(warning).toContainText('重启后可能恢复查询');
  await desktop.clock.fastForward(20000);
  expect(await calls(desktop, 'get_agent_quota')).toHaveLength(1);
  await desktop.evaluate(() => {
    window.desktopTest.failQuotaSave = false;
    document.getElementById('quota-retry')!.click();
  });
  await expect(warning).toHaveJSProperty('hidden', true);
  expect((await calls(desktop, 'set_quota_access')).map(call => call.args.action))
    .toEqual(['grant', 'grant', 'disable', 'disable']);
});

test('a late menu snapshot and unrelated settings cannot re-grant quota', async ({ desktop }) => {
  await desktop.goto('/menu.html');
  await desktop.getByRole('tab', { name: '⚙️ 系统设置', exact: true }).click();
  await desktop.evaluate(async () => {
    window.desktopTest.patchSettings({ companionEnabled: true, showAgentQuota: true, allowCodexQuotaHttp: true });
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const original = bridge.invoke;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    bridge.invoke = async (name: string, args: unknown) => {
      const response = await original(name, args);
      if (name === 'get_settings') await pending;
      return response;
    };
    window.desktopTest.emit('kuro-menu-opened', null);
    window.desktopTest.patchSettings({ showAgentQuota: false, allowCodexQuotaHttp: false });
    release();
  });
  await expect(desktop.locator('#toggle-agent-quota')).toHaveAttribute('aria-pressed', 'false');
  await desktop.locator('#toggle-codex-compactions').click();
  const patch = (await calls(desktop, 'update_settings')).at(-1)!.args.patch;
  for (const field of ['companionEnabled', 'twinTailKeyMode', 'twinTailKeyIds', 'showAgentQuota', 'allowCodexQuotaHttp', 'codexQuotaPromptDismissed', 'quotaSaveError']) {
    expect(patch).not.toHaveProperty(field);
  }
  await expect(desktop.locator('#toggle-agent-quota')).toHaveAttribute('aria-pressed', 'false');
});

test('first quota prompt waits for the hook and privacy, then remembers Not now', async ({ desktop }) => {
  const prompt = desktop.locator('#quota-prompt');
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await expect(prompt).toBeHidden();
  await emit(desktop, 'kuro-privacy', true);
  await emit(desktop, 'kuro-codex-hook-verified', true);
  await expect(prompt).toBeHidden();
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionProvider: 'claude' }));
  await emit(desktop, 'kuro-privacy', false);
  await expect(prompt).toBeHidden();
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionProvider: 'codex' }));
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText('chatgpt.com');
  await expect(prompt).toContainText('切换账号后授权仍有效');
  await desktop.setViewportSize({ width: 100, height: 100 });
  await expect(desktop.locator('#quota-later')).toBeInViewport();
  await desktop.locator('#quota-later').click();
  await expect(prompt).toBeHidden();
  await desktop.evaluate(() => {
    window.desktopTest.patchSettings({ companionEnabled: false });
    window.desktopTest.patchSettings({ companionEnabled: true });
  });
  await expect(prompt).toBeHidden();
  expect(await calls(desktop, 'get_agent_quota')).toHaveLength(0);
});

test('quota prompt grants access and the native layout tracks actual data with the list expanded', async ({ desktop }) => {
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true }));
  await emit(desktop, 'kuro-codex-hook-verified', true);
  await emit(desktop, 'kuro-codex-threads', [
    { id: 'a', title: '会话一', status: 'running' }, { id: 'b', title: '会话二', status: 'running' },
  ]);
  const prompt = desktop.locator('#quota-prompt');
  const panel = desktop.locator('.codex-stack-panel');
  const native = async () => (await calls(desktop, 'set_codex_stack_bounds')).at(-1)?.args;
  await expect(prompt).toBeVisible();
  expect(await calls(desktop, 'get_agent_quota')).toHaveLength(0);
  await desktop.evaluate(() => window.desktopTest.patchSettings({ scale: 0.66 }));
  await desktop.setViewportSize({ width: 277, height: 313 });
  await desktop.clock.runFor(100);
  const bottom = await prompt.evaluate(el => Math.ceil(el.getBoundingClientRect().bottom));
  // ResizeObserver may report the new line wrapping after the simulated clock tick.
  await expect.poll(async () => (await native())?.promptHeight).toBe(bottom);
  // Mirror the native resize, then check the rendered head pixels for overlap.
  await desktop.setViewportSize({ width: 277, height: Math.round((440 - 54) * .66 + bottom + 14) });
  await expect.poll(() => desktop.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#pet-canvas')!;
    return canvas.height === Math.round(innerHeight * devicePixelRatio);
  })).toBe(true);
  await desktop.clock.runFor(200);
  const gap = await desktop.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#pet-canvas')!;
    const ctx = canvas.getContext('2d')!;
    const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const first = rgba.findIndex((value, i) => i % 4 === 3 && value > 64);
    return Math.floor(first / (4 * canvas.width)) * innerHeight / canvas.height
      - document.getElementById('quota-prompt')!.getBoundingClientRect().bottom;
  });
  expect(gap).toBeGreaterThan(6);
  await desktop.locator('#quota-accept').click();
  await expect(prompt).toBeHidden();
  expect((await native())?.promptHeight).toBe(0);
  await expect(panel).toHaveCSS('height', '44px');
  expect(await native()).toMatchObject({ quotaVisible: false });
  await desktop.locator('.codex-stack-toggle').click();
  for (const visible of [true, false, true]) {
    await desktop.evaluate(show => {
      window.desktopTest.quota = show ? { provider: 'codex', epoch: 1, windows: [
        { minutes: 10080, remaining: 50, resetsAt: Date.now() / 1000 + 8000 },
      ] } : null;
    }, visible);
    await desktop.clock.fastForward(10_000);
    await expect(panel).toHaveCSS('height', visible ? '60px' : '44px');
    expect(await native()).toMatchObject({ quotaVisible: visible });
    await expect(desktop.locator('.codex-stack-toggle')).toHaveAttribute('aria-expanded', 'true');
  }
});

test('quota requires consent on upgrade and again after revocation, even with a verified hook', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.quota = { epoch: 5, provider: 'codex', windows: [
      { minutes: 10080, remaining: 19, resetsAt: Math.floor(Date.now() / 1000) + 3600 },
    ] };
    window.desktopTest.patchSettings({ companionEnabled: true, showAgentQuota: true });
  });
  await emit(desktop, 'kuro-codex-hook-verified', true);
  await emit(desktop, 'kuro-codex-threads', [{ id: 'one', title: '工作中', status: 'running' }]);
  await desktop.clock.fastForward(20_000);
  expect(await calls(desktop, 'get_agent_quota')).toHaveLength(0);
  const bar = desktop.locator('.agent-quota');
  await expect(bar).toBeHidden();
  await desktop.locator('#pet-canvas').dispatchEvent('contextmenu');
  const allow = desktop.locator('#allow-quota-http');
  const note = desktop.locator('#quota-access-note');
  await expect(allow).toHaveAccessibleDescription(/访问令牌和账号 ID.*chatgpt\.com/);
  const click = (button: HTMLButtonElement) => button.click();
  await allow.evaluate(click);
  await expect(bar).toBeVisible();
  await expect(allow).toBeHidden();
  await expect(note).toContainText('撤销授权');
  await desktop.clock.runFor(200);
  expect((await pose(desktop)).quota?.fatigue).toBe(1);
  await desktop.evaluate(() => { window.desktopTest.quota = null; });
  await desktop.clock.fastForward(10_000);
  await expect(bar).toBeHidden();
  await desktop.clock.runFor(200);
  expect((await pose(desktop)).quota).toBeUndefined();
  for (const [reason, expected] of [['apiKey', '当前使用 API 模式，暂不支持额度查询'], ['login', '登录'], ['temporary', '暂时中断'], ['rateLimited', '受限'], ['unavailable', '无法获取']]) {
    await emit(desktop, 'kuro-quota-error', reason);
    await expect(note).toContainText(expected);
  }
  await desktop.evaluate(() => {
    window.desktopTest.quota = { epoch: 7, provider: 'codex', windows: [
      { minutes: 10080, remaining: 97, resetsAt: Math.floor(Date.now() / 1000) + 3600 },
    ] };
  });
  await emit(desktop, 'kuro-quota-error', null);
  await desktop.clock.fastForward(10_000);
  await expect(bar).toHaveAccessibleName('Codex 剩余额度 · 每周 97%');
  await expect(bar.locator('.quota-refill')).toHaveCount(0);
  await expect(note).toContainText('撤销授权');
  const toggle = desktop.locator('#toggle-agent-quota');
  await toggle.evaluate(click);
  await expect(desktop.locator('#quota-access')).toBeHidden();
  await toggle.evaluate(click);
  await expect(allow).toHaveJSProperty('hidden', false);
  const count = (await calls(desktop, 'get_agent_quota')).length;
  await desktop.clock.fastForward(20_000);
  expect(await calls(desktop, 'get_agent_quota')).toHaveLength(count);
});

test('standalone quota survives the last session leaving and responds to hover without a title', async ({ desktop }) => {
  const stack = desktop.locator('#codex-stack');
  const panel = stack.locator('.codex-stack-panel');
  const bar = stack.locator('.agent-quota');
  const header = stack.locator('.codex-stack-header');
  const bounds = async () => (await calls(desktop, 'set_codex_stack_bounds')).at(-1)?.args;
  const threads = [{ id: 'a', title: '长期工作中的会话'.repeat(8), status: 'running' }];
  await desktop.evaluate(() => {
    window.desktopTest.quota = { provider: 'codex', epoch: 1, windows: [
      { minutes: 300, remaining: 20, resetsAt: Date.now() / 1000 + 500 },
      { minutes: 10080, remaining: 76, resetsAt: Date.now() / 1000 + 8000 },
    ] };
    window.desktopTest.patchSettings({ companionEnabled: true, allowCodexQuotaHttp: true });
  });
  await expect(bar).toBeVisible();
  await expect(header).toBeHidden();
  await expect(panel).toHaveCSS('height', '28px');
  await expect(bar).toHaveAccessibleName(/5 小时 20%.*每周 76%/);
  await expect(bar.locator('[data-low]')).toHaveCount(1);
  expect(await bounds()).toMatchObject({ sessionVisible: false, quotaVisible: true });
  expect(await stack.evaluate(el => getComputedStyle(el, '::after').display)).toBe('none');
  await emit(desktop, 'kuro-codex-threads', threads);
  await expect(header).toBeVisible();
  await expect(panel).toHaveCSS('height', '60px');
  expect(await bounds()).toMatchObject({ sessionVisible: true, quotaVisible: true });
  await stack.locator('.codex-stack-thread').hover();
  await desktop.clock.runFor(800);
  await expect(stack.locator('.codex-stack-tooltip')).toBeVisible();
  await emit(desktop, 'kuro-codex-threads', []);
  await expect(stack.locator('.codex-stack-tooltip')).toBeHidden();
  await expect(header).toBeHidden();
  await expect(panel).toHaveCSS('height', '28px');
  await bar.hover();
  await desktop.clock.runFor(120);
  await desktop.mouse.move(0, 100);
  await desktop.clock.runFor(300);
  expect(await calls(desktop, 'set_agent_quota_tip')).toHaveLength(0);
  await bar.hover();
  await desktop.clock.runFor(149);
  expect(await calls(desktop, 'set_agent_quota_tip')).toHaveLength(0);
  await desktop.clock.runFor(1);
  expect((await calls(desktop, 'set_agent_quota_tip')).at(-1)?.args.content).toMatchObject({
    quota: { windows: [{ minutes: 300 }, { minutes: 10080 }] },
  });
  expect(await calls(desktop, 'get_agent_quota')).toHaveLength(1);
  await desktop.evaluate(() => { window.desktopTest.quota = null; });
  await desktop.clock.fastForward(10_000);
  await expect(stack).toBeHidden();
  expect((await calls(desktop, 'set_agent_quota_tip')).at(-1)?.args.content).toBeNull();
  expect(await bounds()).toMatchObject({ bounds: null, sessionVisible: false, quotaVisible: false });
  await desktop.evaluate(() => {
    window.desktopTest.quota = { provider: 'codex', epoch: 1, windows: [
      { minutes: 10080, remaining: 74, resetsAt: Date.now() / 1000 + 8000 },
    ] };
  });
  await desktop.clock.fastForward(10_000);
  await expect(panel).toHaveCSS('height', '28px');
  await expect(bar).toHaveAccessibleName('Codex 剩余额度 · 每周 74%');
});

test('a standalone quota bar expires while a refresh is pending after wake', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.quota = { provider: 'codex', epoch: 1, cached: true, validUntilMs: Date.now() + 120000,
      windows: [{ minutes: 10080, remaining: 15, resetsAt: Date.now() / 1000 + 6000 }] };
    window.desktopTest.patchSettings({ companionEnabled: true, allowCodexQuotaHttp: true, showAgentSessions: false });
  });
  const bar = desktop.locator('.agent-quota');
  await expect(bar).toHaveAccessibleName(/上次剩余.*每周 15%/);
  await bar.hover();
  await desktop.clock.runFor(300);
  expect((await calls(desktop, 'set_agent_quota_tip')).at(-1)?.args.content).toBeTruthy();
  // Simulate a wall-clock jump without firing the scheduled expiry callback.
  await desktop.clock.setSystemTime(await desktop.evaluate(() => Date.now() + 3600000));
  await desktop.evaluate(() => {
    window.desktopTest.quota = new Promise<null>(resolve => window.setTimeout(() => resolve(null), 17000));
  });
  await desktop.clock.fastForward(10000);
  await expect(desktop.locator('#codex-stack')).toBeHidden();
  expect((await calls(desktop, 'set_agent_quota_tip')).at(-1)?.args.content).toBeNull();
  expect((await calls(desktop, 'set_codex_stack_bounds')).at(-1)?.args.bounds).toBeNull();
});

test('turning off the session list closes the popup but leaves quota data and controls independent', async ({ desktop }) => {
  const panel = desktop.locator('.codex-stack-panel');
  const header = panel.locator('.codex-stack-header');
  const bar = panel.locator('.agent-quota');
  const threads = [
    { id: 'a', title: '会话一', status: 'running' }, { id: 'b', title: '会话二', status: 'running' },
  ];
  await desktop.evaluate(() => {
    window.desktopTest.quota = { provider: 'codex', epoch: 1, windows: [
      { minutes: 10080, remaining: 40, resetsAt: Date.now() / 1000 + 8000 },
    ] };
    window.desktopTest.patchSettings({ companionEnabled: true, allowCodexQuotaHttp: true });
  });
  await emit(desktop, 'kuro-codex-threads', threads);
  await panel.locator('.codex-stack-toggle').click();
  await desktop.locator('#pet-canvas').dispatchEvent('contextmenu');
  const toggle = desktop.locator('#toggle-agent-sessions');
  const click = (el: HTMLButtonElement) => el.click();
  await toggle.evaluate(click);
  await expect(header).toBeHidden();
  await expect(bar).toBeVisible();
  await expect(panel).toHaveCSS('height', '28px');
  expect((await calls(desktop, 'set_codex_popup')).at(-1)?.args.content).toBeNull();
  await expect(desktop.locator('#toggle-agent-quota')).toHaveAttribute('aria-pressed', 'true');
  await bar.dispatchEvent('pointerenter');
  await desktop.clock.runFor(300);
  await emit(desktop, 'kuro-codex-threads', [{...threads[1], title: '最新会话'}]);
  await expect(header).toBeHidden();
  expect((await calls(desktop, 'set_agent_quota_tip')).at(-1)?.args.content).toMatchObject({ quota: { provider: 'codex' } });
  await toggle.evaluate(click);
  await expect(header).toContainText('最新会话');
  await expect(panel).toHaveCSS('height', '60px');
  expect(await calls(desktop, 'get_agent_quota')).toHaveLength(1);
  await toggle.evaluate(click);
  await desktop.locator('#toggle-agent-quota').evaluate(click);
  await expect(panel).toBeHidden();
  await desktop.clock.fastForward(20_000);
  expect(await calls(desktop, 'get_agent_quota')).toHaveLength(1);
  await toggle.evaluate(click);
  await expect(header).toBeVisible();
  await expect(panel).toHaveCSS('height', '44px');
  await expect(bar).toBeHidden();
});

test('agent quota switches windows and dismisses details on provider, visibility or privacy changes', async ({ desktop }) => {
  const reset = await desktop.evaluate(() => Math.floor(Date.now() / 1000) + 10000);
  const five = { minutes: 300, remaining: 76, resetsAt: reset };
  const week = { minutes: 10080, remaining: 43, resetsAt: reset + 20000 };
  await desktop.evaluate(windows => {
    window.desktopTest.quota = { provider: 'codex', windows };
    window.desktopTest.patchSettings({ companionEnabled: true, allowCodexQuotaHttp: true });
  }, [five, week]);
  await emit(desktop, 'kuro-codex-threads', [
    { id: 'active', title: '会话一', status: 'running' },
    { id: 'other', title: '会话二', status: 'completed' },
  ]);
  const bar = desktop.locator('.agent-quota');
  const tip = async () => (await calls(desktop, 'set_agent_quota_tip')).at(-1)?.args.content;
  await expect(bar).toBeVisible();
  await expect(bar.locator('.quota-track')).toHaveCount(2);
  await expect(bar).toHaveCSS('cursor', 'default');
  await expect(bar).toHaveAccessibleName(/5 小时 76%.*每周 43%/);
  await expect(desktop.locator('.codex-stack-panel')).toHaveCSS('height', '60px');
  await desktop.locator('.codex-stack-toggle').click();
  await bar.hover();
  await desktop.clock.runFor(150);
  expect(await tip()).toMatchObject({ quota: { provider: 'codex', windows: [five, week] } });
  await expect(desktop.locator('.codex-stack-toggle')).toHaveAttribute('aria-expanded', 'true');
  const fills = bar.locator('.quota-track > span');
  await desktop.evaluate(windows => { window.desktopTest.quota = { provider: 'codex', windows }; },
    [{ ...five, remaining: 20.1 }, { ...week, remaining: 20 }]);
  await desktop.clock.fastForward(10_000 - 150 - 1);
  expect(await calls(desktop, 'get_agent_quota')).toHaveLength(1);
  await desktop.clock.runFor(1);
  expect(await calls(desktop, 'get_agent_quota')).toHaveLength(2);
  await expect(fills.first()).toHaveCSS('background-color', 'rgb(98, 223, 198)');
  await expect(fills.last()).toHaveCSS('background-color', 'rgb(255, 112, 120)');
  await desktop.evaluate(windows => { window.desktopTest.quota = { provider: 'codex', windows }; }, [week]);
  await desktop.clock.fastForward(10_000);
  await expect(bar.locator('.quota-track')).toHaveCount(1);
  await expect(fills.first()).toHaveCSS('background-color', 'rgb(163, 182, 255)');
  expect(await tip()).toMatchObject({ quota: { windows: [week] } });
  await emit(desktop, 'kuro-privacy', true);
  await expect(bar).toBeHidden();
  expect(await tip()).toBeNull();
  await emit(desktop, 'kuro-privacy', false);
  await expect(bar).toHaveAccessibleName('Codex 剩余额度 · 每周 43%');
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionProvider: 'claude' }));
  await expect(bar).toBeHidden();
  const reads = await calls(desktop, 'get_agent_quota');
  await desktop.clock.fastForward(10_000);
  expect(await calls(desktop, 'get_agent_quota')).toEqual(reads);
  await expect(bar).toBeHidden();
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionProvider: 'codex' }));
  await expect(bar).toBeVisible();
  await desktop.locator('#pet-canvas').dispatchEvent('contextmenu');
  const toggle = desktop.locator('#toggle-codex-compactions + #toggle-agent-quota');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.evaluate((button: HTMLButtonElement) => button.click());
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(bar).toBeHidden();
  await expect(desktop.locator('.codex-stack-panel')).toHaveCSS('height', '44px');
  expect(await calls(desktop, 'open_codex_thread')).toEqual([]);
});

test('a rejected quota IPC keeps the last bar until recovery but an explicit withdrawal clears it', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.quota = { provider: 'codex', epoch: 4, windows: [
      { minutes: 10080, remaining: 67, resetsAt: Date.now() / 1000 + 600 },
    ] };
    window.desktopTest.patchSettings({ companionEnabled: true, allowCodexQuotaHttp: true });
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = bridge.invoke.bind(bridge);
    let fail = true;
    bridge.invoke = (command: string, args: unknown) => {
      if (command === 'get_agent_quota' && fail) {
        fail = false;
        return Promise.reject(new Error('IPC interrupted'));
      }
      return invoke(command, args);
    };
  });
  await emit(desktop, 'kuro-codex-threads', [{ id: 'one', title: '工作中', status: 'running' }]);
  const bar = desktop.locator('.agent-quota');
  const panel = desktop.locator('.codex-stack-panel');
  await expect(bar).toHaveAccessibleName(/每周 67%/);
  await bar.hover();
  await desktop.clock.runFor(200);
  const reports = (await calls(desktop, 'set_codex_stack_bounds')).length;
  await desktop.clock.fastForward(9800);
  await expect(bar).toHaveAccessibleName(/上次剩余.*每周 67%/);
  expect((await calls(desktop, 'set_agent_quota_tip')).at(-1)?.args.content).toMatchObject({ quota: { cached: true } });
  await expect(panel).toHaveCSS('height', '60px');
  await desktop.clock.fastForward(10000);
  await expect(bar).toHaveAccessibleName('Codex 剩余额度 · 每周 67%');
  await expect(bar.locator('.quota-refill')).toHaveCount(0);
  expect(await calls(desktop, 'set_codex_stack_bounds')).toHaveLength(reports);
  await desktop.evaluate(() => { window.desktopTest.quota = null; });
  await desktop.clock.fastForward(10000);
  await expect(bar).toBeHidden();
  await expect(panel).toHaveCSS('height', '44px');
});

test('a late IPC failure cannot revive invalidated or expired quota', async ({ desktop }) => {
  for (const reason of ['expired', 'invalidated'] as const) {
    await desktop.evaluate(ttl => {
      window.desktopTest.quota = { provider: 'codex', epoch: 7, validUntilMs: Date.now() + ttl,
        windows: [{ minutes: 10080, remaining: 41, resetsAt: Date.now() / 1000 + 600 }] };
      window.desktopTest.patchSettings({ companionEnabled: true, allowCodexQuotaHttp: true, showAgentQuota: true });
    }, reason === 'invalidated' ? 120_000 : 15_000);
    const bar = desktop.locator('.agent-quota');
    await expect(bar).toBeVisible();
    await desktop.evaluate(() => {
      window.desktopTest.quota = new Promise((_, reject) => {
        window.setTimeout(() => reject(new Error('late IPC failure')), 17_000);
      });
    });
    await desktop.clock.fastForward(10_000);
    if (reason === 'invalidated') await emit(desktop, 'kuro-quota-invalidated', 7);
    else await desktop.clock.fastForward(5100);
    await expect(bar).toBeHidden();
    await desktop.clock.fastForward(reason === 'invalidated' ? 7000 : 1900);
    await expect(bar).toBeHidden();
    await desktop.evaluate(() => window.desktopTest.patchSettings({ showAgentQuota: false }));
  }
});

test('quota hides once the backend stops confirming the login', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.quota = { provider: 'codex', epoch: 4, validUntilMs: Date.now() + 15000,
      windows: [{ minutes: 10080, remaining: 18, resetsAt: Math.floor(Date.now() / 1000) + 600 }] };
    window.desktopTest.patchSettings({ companionEnabled: true, allowCodexQuotaHttp: true });
  });
  await emit(desktop, 'kuro-codex-threads', [{ id: 'one', title: '工作中', status: 'running' }]);
  const bar = desktop.locator('.agent-quota');
  const panel = desktop.locator('.codex-stack-panel');
  await expect(panel).toHaveCSS('height', '60px');
  await desktop.evaluate(() => { window.desktopTest.quota = { ...window.desktopTest.quota as object, cached: true }; });
  await desktop.clock.fastForward(10000);
  await expect(bar).toHaveAccessibleName('Codex 剩余额度 · 上次剩余 · 每周 18%');
  await expect(panel).toHaveCSS('height', '60px');
  await expect(bar.locator('.quota-refill')).toHaveCount(0);
  await desktop.clock.fastForward(5001);
  await expect(bar).toBeHidden();
  await expect(panel).toHaveCSS('height', '44px');
  await desktop.clock.fastForward(5000);
  await expect(bar).toBeHidden();
  expect(await calls(desktop, 'get_agent_quota')).toHaveLength(3);
});

test('a long outage keeps the last value while login checks succeed and removes reset periods', async ({ desktop }) => {
  const start = await desktop.evaluate(() => Date.now());
  const windows = [
    { minutes: 300, remaining: 34, resetsAt: start / 1000 + 155 },
    { minutes: 10080, remaining: 18, resetsAt: start / 1000 + 600 },
  ];
  const initial = { provider: 'codex', epoch: 4, sampledAtMs: start, validUntilMs: start + 120000, windows };
  await desktop.evaluate(data => {
    window.desktopTest.quota = data;
    window.desktopTest.patchSettings({ companionEnabled: true, allowCodexQuotaHttp: true });
  }, initial);
  const bar = desktop.locator('.agent-quota');
  for (let i = 1; i <= 36; ++i) {
    await desktop.evaluate(data => { window.desktopTest.quota = data; }, {
      ...initial, cached: true, validUntilMs: start + i * 10000 + 120000,
    });
    await desktop.clock.fastForward(10000);
    await expect(bar).toBeVisible();
  }
  await expect(bar.locator('.quota-track')).toHaveCount(1);
  await expect(bar).toHaveAccessibleName('Codex 剩余额度 · 上次剩余 · 每周 18%');
  await expect(bar.locator('.quota-track > span')).toHaveCSS('opacity', '0.72');
  await desktop.evaluate(data => { window.desktopTest.quota = data; }, {
    ...initial, sampledAtMs: start + 370000, validUntilMs: start + 490000,
    windows: [{ ...windows[1], remaining: 12 }],
  });
  await desktop.clock.fastForward(10000);
  await expect(bar).toHaveAccessibleName('Codex 剩余额度 · 每周 12%');
  await expect(bar.locator('.quota-track > span')).toHaveCSS('opacity', '1');
  await expect(bar.locator('.quota-refill')).toHaveCount(0);
});

test('quota tooltip localizes reset times and clears both rows on dismissal', async ({ desktop }) => {
  await desktop.goto('/agent-quota.html');
  await desktop.setViewportSize({ width: 264, height: 97 });
  const now = await desktop.evaluate(() => Math.floor(Date.now() / 1000));
  const reset = now + 62;
  const windows = [
    { minutes: 300, remaining: 0, resetsAt: reset },
    { minutes: 10080, remaining: 100, resetsAt: now + 6 * 86400 + 23 * 3600 + 59 * 60 },
  ];
  await emit(desktop, 'kuro-agent-quota-tip', { language: 'zh-CN', quota: { provider: 'codex', windows } });
  const tip = desktop.getByRole('tooltip');
  await expect(tip.locator('header > *')).toHaveText(['Codex', '剩余额度', '距重置']);
  await expect(tip.locator('time')).toHaveText(['1分钟', '6天 23小时']);
  await expect(tip.locator('b').first()).toHaveCSS('color', 'rgb(255, 112, 120)');
  const gaps = await tip.evaluate(panel => {
    const { top, bottom, right } = panel.getBoundingClientRect();
    return [
      panel.firstElementChild!.getBoundingClientRect().top - top,
      bottom - panel.lastElementChild!.getBoundingClientRect().bottom,
      right - panel.querySelector('div:last-child time')!.getBoundingClientRect().right,
    ];
  });
  expect(gaps).toEqual([8, 8, 13]);
  await expect(tip.locator('b')).toHaveText(['0%', '100%']);
  const columns = await tip.locator(':scope > *').evaluateAll(rows => rows.map(row =>
    Array.from(row.children, el => el.getBoundingClientRect().x)));
  expect(columns).toEqual([columns[0], columns[0], columns[0]]);
  await desktop.clock.runFor(2100);
  await expect(tip.locator('time').first()).toHaveText('<1分钟');
  windows[0].resetsAt = now + 2 * 3600 + 5 * 60 + 30;
  // The deadline has second precision, but the paused browser clock includes milliseconds.
  windows[1].resetsAt = now + 86400 + 4;
  await emit(desktop, 'kuro-agent-quota-tip', { language: 'zh-CN', quota: { provider: 'codex', windows } });
  await expect(tip.locator('time')).toHaveText(['2小时 5分钟', '1天']);
  await desktop.clock.runFor(2100);
  await expect(tip.locator('time')).toHaveText(['2小时 5分钟', '23小时 59分钟']);
  await emit(desktop, 'kuro-agent-quota-tip', { language: 'zh-CN', quota: { provider: 'codex', windows, cached: true } });
  await expect(tip.locator('header > *')).toHaveText(['Codex', '上次剩余', '距重置']);
  const sampledAtMs = await desktop.evaluate(() => new Date(2026, 11, 23, 20, 57).getTime());
  await emit(desktop, 'kuro-agent-quota-tip', { language: 'zh-CN', quota: { provider: 'codex', windows, cached: true, sampledAtMs } });
  await expect(tip.locator('header small')).toHaveText('12/23 20:57');
  expect(await tip.locator('header small').evaluate(el =>
    el.getBoundingClientRect().bottom <= el.closest('header')!.getBoundingClientRect().bottom)).toBe(true);
  await emit(desktop, 'kuro-agent-quota-tip', null);
  await expect(tip).toBeHidden();
});

test('quota recovery fills only the restored period after a reset gap and isolates accounts', async ({ desktop }) => {
  await desktop.emulateMedia({ reducedMotion: 'no-preference' });
  const now = await desktop.evaluate(() => Math.floor(Date.now() / 1000));
  const update = async (remaining: number, epoch = 1, reset = now + 18000) => {
    await desktop.evaluate(quota => { window.desktopTest.quota = quota; }, {
      provider: 'codex', epoch, windows: [
        { minutes: 300, remaining, resetsAt: reset },
        { minutes: 10080, remaining: 14, resetsAt: now + 60000 },
      ],
    });
  };
  await update(12, 1, now + 5);
  await desktop.evaluate(() => window.desktopTest.patchSettings({ companionEnabled: true, allowCodexQuotaHttp: true }));
  await emit(desktop, 'kuro-codex-threads', [{ id: 'one', title: '工作中', status: 'running' }]);
  const bar = desktop.locator('.agent-quota');
  const fills = bar.locator('.quota-track > span');
  await expect(fills).toHaveCount(2);
  await expect(bar.locator('.quota-refill')).toHaveCount(0);
  await desktop.clock.fastForward(5000);
  await expect(fills).toHaveCount(1);
  await update(96);
  await desktop.clock.fastForward(10000);
  await expect(fills).toHaveCount(2);
  await expect(bar.locator('.quota-refill')).toHaveCount(1);
  const widths = await fills.first().evaluate(el => {
    const animation = el.getAnimations().find(a => (a as CSSAnimation).animationName === 'quota-refill')!;
    animation.pause();
    return [0, 650, 1400].map(time => {
      animation.currentTime = time;
      return Math.round(el.getBoundingClientRect().width / el.parentElement!.getBoundingClientRect().width * 100);
    });
  });
  expect(widths[0]).toBe(12);
  expect(widths[1]).toBeGreaterThan(12);
  expect(widths[1]).toBeLessThan(96);
  expect(widths[2]).toBe(96);
  await expect(fills.last()).toHaveCSS('background-color', 'rgb(255, 112, 120)');
  await update(10);
  await desktop.clock.fastForward(10000);
  await expect(bar.locator('.quota-refill')).toHaveCount(0);
  await update(98, 2);
  await desktop.clock.fastForward(10000);
  await expect(bar.locator('.quota-refill')).toHaveCount(0);
  await expect(bar).toHaveAccessibleName(/98%/);
  await desktop.emulateMedia({ reducedMotion: 'reduce' });
  await update(100, 2);
  await desktop.clock.fastForward(10000);
  await expect(fills.first()).toHaveCSS('animation-name', 'none');
  await expect(bar).toHaveAccessibleName(/100%/);
});

test('low quota leaves real task props, the sweat chain and the full dizzy orbit intact', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.quota = { epoch: 1, provider: 'codex', windows: [
      { minutes: 10080, remaining: 16, resetsAt: Math.floor(Date.now() / 1000) + 3600 },
    ] };
    window.desktopTest.patchSettings({ companionEnabled: true, allowCodexQuotaHttp: true });
  });
  await emit(desktop, 'kuro-companion', [status('running', 10)]);
  await desktop.clock.runFor(1350);
  const run = await pose(desktop);
  expect(run.running?.opacity).toBe(1);
  expect(run.reading).toBeUndefined();
  expect(run.writing).toBeUndefined();
  expect(run.quota?.fatigue).toBe(1);
  await emit(desktop, 'kuro-companion', [status('reading', 11)]);
  await desktop.clock.runFor(1050);
  expect((await pose(desktop)).reading?.reach).toBe(1);
  await emit(desktop, 'kuro-companion', [status('working', 12)]);
  await desktop.clock.runFor(1650);
  const busy = await pose(desktop);
  expect(busy.writing!.count).toBeGreaterThan(1);
  expect(busy.running).toBeUndefined();
  expect(busy.reading).toBeUndefined();
  expect(busy.sweat?.strength).toBe(1);
  expect(busy.quota).toMatchObject({ alarm: 1, hair: 1, fatigue: 0, droop: 0 });
  await emit(desktop, 'kuro-companion', [status('reading', 13)]);
  await desktop.clock.runFor(1050);
  await emit(desktop, 'kuro-companion', [status('working', 14)]);
  await desktop.clock.runFor(1200);
  const dizzy = await pose(desktop);
  expect(dizzy.dizzy!.expression).toBeGreaterThan(.85);
  expect(dizzy.quota).toMatchObject({ alarm: 1, hair: 0, fatigue: 0, droop: 0 });
});

test('expanded rows follow the pet width and only a shared quota row has an inset divider', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.quota = { provider: 'codex', epoch: 1, windows: [
      { minutes: 10080, remaining: 99, resetsAt: Date.now() / 1000 + 500 },
    ] };
    window.desktopTest.patchSettings({ companionEnabled: true, allowCodexQuotaHttp: true });
  });
  const sessions = ['a', 'b'].map(id => ({ id, title: id, status: 'completed', compactionCount: 2 }));
  const divider = () => desktop.locator('.agent-quota').evaluate(el => {
    const line = getComputedStyle(el, '::before');
    return [line.content, line.height, line.left, line.right, getComputedStyle(el).paddingLeft];
  });
  await desktop.setViewportSize({ width: 277, height: 440 });
  await emit(desktop, 'kuro-codex-threads', sessions);
  await expect(desktop.locator('.agent-quota')).toBeVisible();
  const [, height, left, right, padding] = await divider();
  expect([height, left, right]).toEqual(['1px', padding, padding]);
  await desktop.locator('.codex-stack-toggle').click();
  const offsets = () => desktop.locator('.codex-stack-thread').first().evaluate(row =>
    ['.codex-thread-icon', '.codex-stack-title'].map(selector =>
      row.querySelector(selector)!.getBoundingClientRect().left - row.getBoundingClientRect().left));
  const examples = [];
  for (const width of [277, 320, 420]) {
    await desktop.setViewportSize({ width, height: 440 });
    const content = async () => (await calls(desktop, 'set_codex_popup')).at(-1)?.args.content;
    await expect.poll(content).toMatchObject({ petWidth: width });
    examples.push({ content: await content(), offsets: await offsets(), width });
  }
  await emit(desktop, 'kuro-codex-threads', []);
  await expect(desktop.locator('.agent-quota')).toBeVisible();
  expect((await divider())[0]).toBe('none');
  await desktop.goto('/codex-threads.html');
  for (const example of examples) {
    await desktop.setViewportSize({ width: Math.min(294, example.width - 16), height: 46 });
    await emit(desktop, 'kuro-codex-popup', example.content as Record<string, unknown>);
    await expect.poll(offsets).toEqual(example.offsets);
  }
});

test('the quota divider follows the painted header, including native hover and mode changes', async ({ desktop }) => {
  await desktop.evaluate(() => {
    window.desktopTest.quota = { provider: 'codex', epoch: 1, windows: [
      { minutes: 10080, remaining: 54, resetsAt: Date.now() / 1000 + 500 },
    ] };
    window.desktopTest.patchSettings({ companionEnabled: true, allowCodexQuotaHttp: true });
  });
  const thread = { id: 'first', title: '置顶会话', status: 'running', fast: true };
  const show = (patch: Record<string, unknown>) => emit(desktop, 'kuro-codex-threads', [
    { ...thread, ...patch }, { id: 'second', title: '后台会话', status: 'running', effort: 'persistent' },
  ]);
  const header = desktop.locator('.codex-stack-latest button');
  const toggle = desktop.locator('.codex-stack-toggle');
  const face = toggle.locator('.codex-toggle-face');
  const checkToggleHover = async () => {
    await expect(face).toHaveCSS('background-color', 'rgb(55, 82, 90)');
    await expect(face).toHaveCSS('box-shadow', 'none');
    expect(await toggle.evaluate(el => getComputedStyle(el, '::before').content)).toBe('none');
    await expect.poll(() => header.evaluate(el => getComputedStyle(el, '::before').backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  };
  const quota = desktop.locator('.agent-quota');
  const divider = () => quota.evaluate(el => getComputedStyle(el, '::before').opacity);
  await show({});
  await expect(quota).toBeVisible();
  const layout = await quota.boundingBox();
  await expect.poll(divider).toBe('1');
  await header.hover();
  await expect.poll(divider).toBe('0');
  await toggle.hover();
  await checkToggleHover();
  await expect.poll(divider).toBe('1');
  await quota.hover();
  await expect.poll(divider).toBe('1');

  await desktop.emulateMedia({ reducedMotion: 'reduce' });
  expect(await quota.evaluate(el => getComputedStyle(el, '::before').transitionDuration)).toBe('0s');
  const cursor = async (button: typeof quota) => {
    const point = await button.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return [(rect.left + rect.width / 2) / innerWidth, (rect.top + rect.height / 2) / innerHeight];
    });
    await emit(desktop, 'kuro-cursor', { codexHeaderPoint: point, relX: .5, relY: 0, overFufu: false });
  };
  await cursor(header);
  expect(await divider()).toBe('0');
  await cursor(toggle);
  await checkToggleHover();
  expect(await divider()).toBe('1');
  await cursor(header);
  expect(await divider()).toBe('0');
  await header.click();
  expect(await divider()).toBe('1');
  await cursor(quota);
  expect(await divider()).toBe('1');
  for (const effort of ['ultra', 'persistent']) {
    await show({ effort });
    await cursor(toggle);
    await expect(face).toHaveCSS('background-color', effort === 'ultra' ? 'rgb(66, 72, 135)' : 'rgb(100, 72, 132)');
    await expect(face).toHaveCSS('box-shadow', 'none');
    expect(await toggle.evaluate(el => getComputedStyle(el, '::before').content)).toBe('none');
    await cursor(quota);
    await expect(face).toHaveCSS('background-color', effort === 'ultra' ? 'rgba(15, 23, 49, 0.3)' : 'rgba(23, 15, 41, 0.3)');
    expect(await divider()).toBe('0');
    expect(await quota.boundingBox()).toEqual(layout);
  }
  for (const status of ['completed', 'failed', 'running']) {
    await show({ status });
    expect(await divider()).toBe('1');
  }
});
