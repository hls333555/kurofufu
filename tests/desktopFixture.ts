import { expect, test as base, type Page } from '@playwright/test';
import type { FufuHeadHitRegion } from '../src/fufuHeadHit';
import type {} from './observePose';

export const selectedApp = '/Applications/Example.app';

type Invocation = { command: string; args: Record<string, unknown> };
type Payload = Record<string, unknown> | Record<string, unknown>[] | boolean | string | number | null;

declare global {
  interface Window {
    desktopTest: {
      calls: Invocation[];
      clipboardText: string;
      quota: Payload | Promise<Payload>;
      failQuotaSave?: boolean;
      mask: FufuHeadHitRegion['mask'] | null;
      transform: FufuHeadHitRegion['transform'] | null;
      emit(event: string, payload: Payload, target?: string): void;
      patchSettings(patch: Record<string, unknown>): void;
      setCompanionPortBusy(busy: boolean): void;
      provideAppIcon(): void;
    };
  }
}

type QuickLaunchTarget = { path: string; platform: string; legacyLayered?: boolean };

export const test = base.extend<{
  desktop: Page;
  quickLaunchTarget: QuickLaunchTarget;
  companionPortBusyAtStartup: boolean;
}>({
  quickLaunchTarget: [{ path: selectedApp, platform: 'MacIntel' }, { option: true }],
  companionPortBusyAtStartup: [false, { option: true }],
  desktop: async ({ page, baseURL, quickLaunchTarget, companionPortBusyAtStartup }, use) => {
    const origin = new URL(baseURL!).origin;
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname !== '/src/main.ts') return route.continue();
      const response = await route.fetch();
      await route.fulfill({ response, body: `import '/tests/observePose.ts';\n${await response.text()}` });
    });

    await page.addInitScript(({ path: app, platform, legacyLayered, companionPortBusyAtStartup }) => {
      Math.random = () => 0.75;
      Object.defineProperty(navigator, 'platform', { value: platform });
      const callbacks: ((event: { id: number; event: string; payload: Payload }) => void)[] = [];
      const label = location.pathname.split('/').pop()?.replace(/\.html$/, '') || 'main';
      const windowLabel = label === 'index' ? 'main' : label;
      const listeners = new Map<string, { id: number; label?: string }[]>();
      const settings = {
        scale: 1, alwaysOnTop: true, clickThroughLocked: false, showKeyBubbles: true,
        autostart: false, fufuBreed: 'miku-fufu', mcpEnabled: false, mcpPort: 27420,
        keyboardLayout: '65', keyboardOrientation: 'fufu', privacyPasswordGuard: true,
        twinTailKeyMode: 'smart', twinTailKeyIds: [], obsEnabled: false, obsPort: 27421,
        obsHidePet: false, renderMode: '2d', collarColor: 'none', headphoneMode: 'off',
        fpsCap: 0, language: 'zh-CN', quickLaunchApp: app, companionEnabled: false,
      };
      const addressInUse = { kind: 'addressInUse', port: 27422 };
      let companionPortBusy = companionPortBusyAtStartup;
      let companionStartError = companionPortBusyAtStartup ? addressInUse : null;
      let finishIcon!: (png: string) => void;
      const icon = new Promise<string>((resolve) => { finishIcon = resolve; });
      window.desktopTest = {
        calls: [], quota: null, clipboardText: '', mask: null, transform: null,
        emit(event, payload, target) {
          // Tauri's Any listeners also receive events addressed to a different window.
          for (const listener of listeners.get(event) ?? []) {
            if (target && listener.label && listener.label !== target) continue;
            const { id } = listener;
            callbacks[id]({ id, event, payload });
          }
        },
        patchSettings(patch) {
          Object.assign(settings, patch);
          this.emit('kuro-settings', { ...settings });
        },
        setCompanionPortBusy(busy) {
          companionPortBusy = busy;
        },
        provideAppIcon() {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 16;
          const ctx = canvas.getContext('2d')!;
          ctx.fillStyle = '#55c9c5';
          ctx.fillRect(0, 0, 16, 16);
          finishIcon(canvas.toDataURL('image/png').split(',')[1]);
        },
      };
      Object.defineProperty(navigator, 'clipboard', { value: {
        async writeText(text: string) { window.desktopTest.clipboardText = text; },
      } });
      Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {
        metadata: { currentWindow: { label: windowLabel }, currentWebview: { label: windowLabel } },
        transformCallback(callback: (typeof callbacks)[number]) { return callbacks.push(callback) - 1; },
        async invoke(command: string, args: Record<string, unknown> = {}) {
          switch (command) {
            case 'plugin:event|listen': {
              const event = args.event as string;
              const id = args.handler as number;
              const target = args.target as { label?: string };
              listeners.set(event, [...(listeners.get(event) ?? []), { id, label: target?.label }]);
              return id;
            }
            case 'get_settings': return { ...settings };
            case 'get_system_locale': return 'zh-CN';
            case 'get_app_version': return '1.1.0';
            case 'get_companion_state': return { privacy: false, statuses: [] };
            case 'get_agent_quota': {
              window.desktopTest.calls.push({ command, args });
              const result = await window.desktopTest.quota;
              if (result && typeof result === 'object' && 'windows' in result && !result.cached) {
                return { validUntilMs: Date.now() + 120_000, ...result };
              }
              return result;
            }
            case 'get_codex_hook_verified': return false;
            case 'get_companion_start_error': return companionStartError;
            case 'get_companion_setup': {
              const provider = args.provider;
              return provider === 'doubao'
                ? 'POST http://127.0.0.1:27422/agent/event'
                : JSON.stringify({ hooks: { Stop: [{ hooks: [{
                    type: 'command', command: platform === 'Win32' && provider === 'codex'
                      ? `&'${app}' --hook codex Stop`
                      : `/Applications/KuroFufu.app/Contents/MacOS/KuroFufu --hook ${provider} Stop`,
                  }] }] } });
            }
            case 'set_quota_access': {
              const action = args.action;
              window.desktopTest.calls.push({ command, args });
              const failed = window.desktopTest.failQuotaSave;
              const apply = !failed || action === 'disable' || action === 'decline';
              window.desktopTest.patchSettings({
                quotaSaveError: failed ? action : undefined,
                ...(apply && { showAgentQuota: action !== 'disable', allowCodexQuotaHttp: action === 'grant',
                  codexQuotaPromptDismissed: true }),
              });
              return;
            }
            case 'toggle_autostart': {
              window.desktopTest.calls.push({ command, args });
              window.desktopTest.patchSettings({ autostart: !settings.autostart });
              return { ...settings };
            }
            case 'toggle_companion': {
              window.desktopTest.calls.push({ command, args });
              const patch = { companionEnabled: !settings.companionEnabled };
              if (patch.companionEnabled && (companionPortBusy || companionStartError)) {
                patch.companionEnabled = !companionPortBusy;
                companionStartError = companionPortBusy ? addressInUse : null;
                window.desktopTest.emit('kuro-companion-start-error', companionStartError);
              }
              window.desktopTest.patchSettings(patch);
              return { ...settings };
            }
            case 'update_settings': {
              window.desktopTest.calls.push({ command, args });
              const { autostart, ...patch } = args.patch as Record<string, unknown>;
              if (args.tailMode !== undefined) patch.twinTailKeyMode = args.tailMode;
              window.desktopTest.patchSettings(patch);
              return { ...settings };
            }
            case 'is_update_installing': return new URL(location.href).searchParams.has('installing');
            case 'is_win7_ulw_mode': return Boolean(legacyLayered);
            case 'open_context_menu': throw new Error('Use the inline menu in this fixture');
            case 'choose_app':
              window.desktopTest.patchSettings({ quickLaunchApp: app });
              return null;
            case 'clear_app':
              window.desktopTest.patchSettings({ quickLaunchApp: null });
              return null;
            case 'get_quick_launch_icon': return icon;
            case 'set_head_hit_region':
              window.desktopTest.transform = args.transform as FufuHeadHitRegion['transform'] | null;
              if (args.mask) window.desktopTest.mask = args.mask as FufuHeadHitRegion['mask'];
              return null;
            case 'start_pet_drag':
            case 'launch_app':
            case 'open_codex_thread':
            case 'install_update':
            case 'finish_update_animation':
            case 'set_update_plug':
            case 'set_codex_stack_bounds':
            case 'set_agent_quota_tip':
            case 'prepare_codex_popup':
            case 'set_codex_popup':
            case 'close_codex_popup':
            case 'finish_window_hide':
            case 'plugin:event|emit_to':
              window.desktopTest.calls.push({ command, args });
              return true;
            default: return null;
          }
        },
      } });
    }, { ...quickLaunchTarget, companionPortBusyAtStartup });

    await page.clock.install();
    await page.goto('/');
    await expect.poll(() => page.evaluate(() => Boolean(window.desktopTest.mask && window.lastDesktopPose)))
      .toBe(true);
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    await use(page);
  },
});

export function emit(page: Page, event: string, payload: Payload) {
  return page.evaluate(({ event, payload }) => window.desktopTest.emit(event, payload), { event, payload });
}

export function pose(page: Page) {
  return page.evaluate(() => window.lastDesktopPose!);
}

export function calls(page: Page, command: string) {
  return page.evaluate((command) => window.desktopTest.calls.filter((call) => call.command === command), command);
}

export function headPoint(page: Page, sourceX: number, sourceY: number, opaque: boolean) {
  return page.evaluate(({ sourceX, sourceY, opaque }) => {
    const { mask, transform } = window.desktopTest;
    if (!mask || !transform) throw new Error('Fufu head has not rendered');
    const pixel = sourceY * mask.width + sourceX;
    const hasAlpha = Boolean(mask.bits[pixel >> 3] & (1 << (pixel & 7)));
    if (hasAlpha !== opaque) throw new Error(`Unexpected transparency at ${sourceX}, ${sourceY}`);
    const u = (sourceX + 0.5) / mask.width;
    const v = (sourceY + 0.5) / mask.height;
    const [a, b, c, d, e, f] = transform;
    return { x: (a * u + c * v + e) * innerWidth, y: (b * u + d * v + f) * innerHeight };
  }, { sourceX, sourceY, opaque });
}
