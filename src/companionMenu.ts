import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getActiveLocale, t } from './i18n';
import { supportsAgentQuota } from './agentQuota';

type CompanionStartError = { kind: 'addressInUse'; port: number } | { kind: 'unavailable' };
let startError: CompanionStartError | null = null;
let codexHookVerified: boolean | undefined;
type QuotaError = 'apiKey' | 'login' | 'unavailable' | 'temporary' | 'rateLimited';
let quotaError: QuotaError | null = null;
let quotaShown = false;
let quotaAllowed = false;
type QuotaAction = 'enable' | 'disable' | 'grant' | 'decline';
let quotaSaveError: QuotaAction | undefined;

const paths: Record<string, string> = {
  codex: '~/.codex/hooks.json',
  claude: '~/.claude/settings.json',
  cursor: '~/.cursor/hooks.json',
  qwen: '~/.qwen/settings.json',
  workbuddy: '~/.workbuddy/settings.json',
  antigravity: '~/.gemini/config/hooks.json',
  deepseek: './kurofufu-hooks.json',
};

function setupPrompt(provider: string, client: string, config: string): string {
  const chinese = getActiveLocale().startsWith('zh-');
  const mode = t('companion.enable');
  const intro = chinese
    ? `请直接在这台电脑为 ${client} 接入 KuroFufu 的「${mode}」，并告诉我配置结果。`
    : `Please set up KuroFufu’s “${mode}” for ${client} on this computer now and report the result.`;
  const target = paths[provider];
  if (!target) {
    return `${intro}\n\n${config}\n\n${chinese
      ? '请自行按客户端支持的方式完成本机配置，并用上面的回环地址验证。如果当前客户端无法运行本机命令或没有对应的事件入口，请说明具体限制。'
      : 'Configure the client using its supported local integration and test the loopback endpoint above. If the client cannot run local commands or lacks the necessary lifecycle events, report the limitation.'}`;
  }

  const instructions = chinese ? [
    `读取 ${target}。如果文件不存在，可以创建。`,
    '直接合并下方配置，保留已有设置、其他 hook 和现有顺序。对于数组，将新条目追加到对应事件下，跳过等价的 KuroFufu 命令，确保重复运行不会加出重复项。只修改接入所需的文件。',
    `写入前确认 KuroFufu 的绝对路径存在。写入后重新读取并验证 JSON，确认 KuroFufu 接入条目正确且其他已有设置完整。通过本机 HTTP 接口发送一次测试状态。连接失败时提示我开启 Fufu 的「${mode}」。`,
  ] : [
    `Read ${target}. Create it if it does not exist.`,
    'Merge the configuration below while preserving existing settings, hooks, and their order. Append new array entries to their event, skip equivalent KuroFufu commands, and make repeat runs idempotent. Edit only files needed for this setup.',
    `Confirm the absolute KuroFufu executable path exists before editing. Read and validate the saved JSON, check the KuroFufu handlers, and confirm that other settings are intact. Send a test status to the local endpoint. If it cannot connect, ask me to enable “${mode}” in Fufu.`,
  ];
  if (provider === 'codex') {
    if (navigator.platform.startsWith('Win')) {
      instructions.push(chinese
        ? 'Windows 上若已有缺少 PowerShell 调用符 & 的 KuroFufu.exe 条目，用本模板替换同一事件的旧 KuroFufu handler（含旧的 commandWindows 覆盖）。已经用 & 调用同一安装路径和事件的条目可以保留，其他 Hook 原样保留。'
        : 'On Windows, replace older KuroFufu.exe handlers that lack the PowerShell call operator & for the same events, including old commandWindows overrides. Keep equivalent handlers that already use & for the same path and event, and preserve all other hooks.');
    }
    instructions.push(chinese
      ? '如果设置了 CODEX_HOME，使用其下的 hooks.json。配置完成后告诉我在 Codex 设置 → Hooks 审核并信任 KuroFufu 的条目（CLI 用 /hooks），再发送一条普通消息。Fufu 显示「已收到 Codex Hook」时才确认接入，HTTP 测试只检查本机监听。'
      : 'If CODEX_HOME is set, use its hooks.json. Tell me to review and trust the KuroFufu hooks in Codex Settings → Hooks (or /hooks in the CLI), then send a normal message. Fufu confirms setup when it shows “Codex hook received”. The HTTP test only checks the local listener.');
  } else if (provider === 'deepseek') {
    instructions.push(chinese
      ? '在当前 DeepSeek Harness profile 中，把官方 @deepseek-ai/dsh-hooks-codex 的 configPath 指向此文件。若桥接插件不可用，请说明。'
      : 'In the active DeepSeek Harness profile, point configPath in the official @deepseek-ai/dsh-hooks-codex bridge to this file. Report if the bridge is unavailable.');
  }
  return [
    intro,
    ...instructions.map((instruction, index) => `${index + 1}. ${instruction}`),
    'POST http://127.0.0.1:27422/agent/event\nContent-Type: application/json\n'
      + JSON.stringify({ source: client, session: 'kurofufu-setup', status: 'done' }),
    '```json\n' + config + '\n```',
  ].join('\n\n');
}

export interface CompanionSettings {
  companionEnabled?: boolean;
  companionSound?: boolean;
  companionProvider?: string;
  showAgentSessions?: boolean;
  showCodexCompactionCounts?: boolean;
  showAgentQuota?: boolean;
  allowCodexQuotaHttp?: boolean;
  codexQuotaPromptDismissed?: boolean;
  quotaSaveError?: QuotaAction;
}

// Ordinary edits must not replay a stale mode or quota decision while a
// previous request is still finishing in the background.
export function saveMenuSettings<T extends CompanionSettings & { autostart: boolean; twinTailKeyMode: string; twinTailKeyIds: string[] }>(
  settings: T, patch: Partial<T>,
): Promise<T> {
  if (patch.companionEnabled !== undefined) return invoke<T>('toggle_companion');
  if (patch.autostart !== undefined) return invoke<T>('toggle_autostart');
  const { companionEnabled, showAgentQuota, allowCodexQuotaHttp, codexQuotaPromptDismissed, quotaSaveError,
    twinTailKeyMode, twinTailKeyIds, ...rest } = settings;
  return invoke<T>('update_settings', { patch: rest, tailMode: patch.twinTailKeyMode });
}

export function syncCompanionMenu(settings: CompanionSettings): void {
  const {
    companionEnabled: enabled = false,
    companionSound: sound = false,
    companionProvider: selectedProvider = 'codex',
    showAgentSessions: showSessions = true,
    showCodexCompactionCounts: showCompactions = true,
    showAgentQuota: showQuota = true,
  } = settings;
  const provider = document.querySelector<HTMLSelectElement>('#companion-provider');
  if (provider && provider.value !== selectedProvider) {
    provider.value = selectedProvider;
    provider.dispatchEvent(new Event('refresh-config'));
  }
  quotaShown = enabled && showQuota;
  quotaAllowed = settings.allowCodexQuotaHttp === true;
  quotaSaveError = settings.quotaSaveError;
  if (!quotaAllowed || !quotaShown || selectedProvider !== 'codex') quotaError = null;
  const quotaCheck = document.getElementById('chk-agent-quota');
  if (quotaCheck) quotaCheck.textContent = showQuota ? '✓' : '';
  document.getElementById('toggle-agent-quota')?.setAttribute('aria-pressed', String(showQuota));
  const check = document.getElementById('chk-companion');
  const soundCheck = document.getElementById('chk-companion-sound');
  const sessionsCheck = document.getElementById('chk-agent-sessions');
  const compactionsCheck = document.getElementById('chk-codex-compactions');
  const options = document.getElementById('companion-options');
  if (check) check.textContent = enabled ? '✓' : '';
  if (soundCheck) soundCheck.textContent = sound ? '✓' : '';
  if (sessionsCheck) sessionsCheck.textContent = showSessions ? '✓' : '';
  if (compactionsCheck) compactionsCheck.textContent = showCompactions ? '✓' : '';
  document.querySelector('[data-action="toggle-companion"]')?.setAttribute('aria-expanded', String(enabled));
  document.getElementById('toggle-agent-sessions')?.setAttribute('aria-pressed', String(showSessions));
  document.getElementById('toggle-codex-compactions')?.setAttribute('aria-pressed', String(showCompactions));
  if (options) options.hidden = !enabled;
  renderStartError();
  renderCodexOptions();
}

function renderCodexOptions(): void {
  const status = document.getElementById('companion-hook-status');
  const provider = document.querySelector<HTMLSelectElement>('#companion-provider');
  const isCodex = provider?.value === 'codex';
  document.getElementById('toggle-agent-quota')?.classList.toggle('hidden', !supportsAgentQuota(provider?.value));
  document.getElementById('toggle-codex-compactions')?.classList.toggle('hidden', !isCodex);
  const warning = document.getElementById('quota-save-warning');
  const promptError = document.getElementById('quota-prompt-error');
  const failure = t(quotaSaveError === 'disable' && !quotaAllowed
    ? 'companion.quota_revoke_failed' : 'companion.quota_save_failed');
  if (warning) {
    warning.hidden = !isCodex || !quotaSaveError;
    document.getElementById('quota-save-message')!.textContent = failure;
    // Retrying a grant must always use the explicit Allow button.
    document.getElementById('quota-retry')!.hidden = quotaSaveError === 'grant';
  }
  if (promptError) {
    promptError.hidden = !quotaSaveError;
    promptError.textContent = failure;
  }
  const access = document.getElementById('quota-access');
  const note = document.getElementById('quota-access-note');
  const allow = document.getElementById('allow-quota-http');
  if (access && note && allow) {
    access.hidden = !isCodex || !quotaShown;
    allow.hidden = quotaAllowed;
    const message = !quotaAllowed ? 'consent' : quotaError ?? 'allowed';
    note.textContent = t('companion.quota_' + message) + (quotaAllowed ? '' : ' ' + t('companion.quota_scope'));
  }
  if (!status) return;
  status.hidden = !isCodex || codexHookVerified === undefined;
  if (status.hidden) return;
  const message = t(codexHookVerified ? 'companion.hook_received' : 'companion.hook_pending');
  if (status.textContent !== message) status.textContent = message;
}

async function watchQuotaError(): Promise<void> {
  let receivedEvent = false;
  try {
    await listen<QuotaError | null>('kuro-quota-error', ({ payload }) => {
      receivedEvent = true;
      quotaError = payload;
      renderCodexOptions();
    });
    const initial = await invoke<QuotaError | null>('get_agent_quota_error');
    if (!receivedEvent) quotaError = initial;
    renderCodexOptions();
  } catch {
    // The settings preview can run without Tauri.
  }
}

async function watchCodexHookVerification(onVerified?: () => void): Promise<void> {
  try {
    await listen<boolean>('kuro-codex-hook-verified', ({ payload }) => {
      codexHookVerified ||= payload;
      if (payload) onVerified?.();
      renderCodexOptions();
    });
    const verified = await invoke<boolean>('get_codex_hook_verified');
    codexHookVerified ||= verified === true;
    if (verified) onVerified?.();
    renderCodexOptions();
  } catch {
    // The settings preview can run without Tauri.
  }
}

function renderStartError(): string {
  const mode = t('companion.enable');
  const message = !startError ? '' : startError.kind === 'addressInUse'
    ? t('companion.start_error_port', { mode, port: startError.port })
    : t('companion.start_error', { mode });
  const alert = document.getElementById('companion-start-error');
  if (alert) {
    alert.hidden = !message;
    if (alert.textContent !== message) alert.textContent = message;
  }
  return message;
}

export async function watchCompanionStartError(onChange?: (message: string) => void): Promise<void> {
  const update = (error: CompanionStartError | null) => {
    startError = error;
    const message = renderStartError();
    onChange?.(message);
  };
  let receivedEvent = false;
  try {
    await listen<CompanionStartError | null>('kuro-companion-start-error', ({ payload }) => {
      receivedEvent = true;
      update(payload);
    });
    const initial = await invoke<CompanionStartError | null>('get_companion_start_error');
    if (!receivedEvent) update(initial);
  } catch {
    // The settings preview can run without Tauri.
  }
}

function bindQuotaActions(): void {
  let saving = false;
  const prompt = document.getElementById('quota-prompt');
  const toggle = document.getElementById('toggle-agent-quota')!;
  const change = async (action?: QuotaAction) => {
    if (!action || saving) return;
    saving = true;
    try {
      await invoke('set_quota_access', { action });
    } catch {
      quotaSaveError = action;
      renderCodexOptions();
    } finally {
      saving = false;
    }
  };
  toggle.addEventListener('click', () => void change(toggle.getAttribute('aria-pressed') === 'true' ? 'disable' : 'enable'));
  document.getElementById('allow-quota-http')!.addEventListener('click', () => void change('grant'));
  document.getElementById('quota-retry')!.addEventListener('click', () => {
    if (quotaSaveError !== 'grant') void change(quotaSaveError);
  });
  prompt?.querySelector('#quota-accept')?.addEventListener('click', () => { if (!prompt.hidden) void change('grant'); });
  prompt?.querySelector('#quota-later')?.addEventListener('click', () => { if (!prompt.hidden) void change('decline'); });
}

export function bindCompanionMenu(onProviderChange: (provider: string) => void, onVerified?: () => void): void {
  const select = document.querySelector<HTMLSelectElement>('#companion-provider');
  const button = document.querySelector<HTMLButtonElement>('#copy-companion');
  const hint = document.querySelector<HTMLElement>('#companion-copy-status');
  if (!select || !button || !hint) return;

  let config = '';
  let request = 0;
  const prepare = async () => {
    const current = ++request;
    button.disabled = true;
    hint.textContent = '';
    try {
      const next = await invoke<string>('get_companion_setup', { provider: select.value });
      if (current !== request) return;
      config = next;
      button.disabled = false;
    } catch {
      if (current === request) hint.textContent = t('companion.setup_failed');
    }
  };
  select.addEventListener('refresh-config', () => void prepare());
  select.addEventListener('change', () => {
    onProviderChange(select.value);
    renderCodexOptions();
    void prepare();
  });
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    const text = setupPrompt(select.value, select.selectedOptions[0].text, config);
    try {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        const input = document.createElement('textarea');
        input.style.cssText = 'position: fixed; opacity: 0';
        input.value = text;
        document.body.appendChild(input);
        input.select();
        const copied = document.execCommand('copy');
        input.remove();
        if (!copied) throw new Error('Clipboard unavailable');
      }
      hint.textContent = t('companion.paste_setup');
    } catch {
      hint.textContent = t('companion.copy_failed');
    }
  });
  void prepare();
  void watchCodexHookVerification(onVerified);
  bindQuotaActions();
  void watchQuotaError();
}
