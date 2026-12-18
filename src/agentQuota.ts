import { LOW_QUOTA_PERCENT } from './quotaMotion';
import { invoke } from '@tauri-apps/api/core';
import { getActiveLocale, t } from './i18n';

export interface QuotaWindow {
  minutes: number;
  remaining: number;
  resetsAt: number;
}

export interface AgentQuota {
  epoch: number;
  provider: string;
  windows: QuotaWindow[];
}

export interface QuotaTip {
  quota: AgentQuota;
  language: string;
}

const QUOTA_POLL_MS = 10_000;
const names = new Map([['codex', 'Codex']]);

export function supportsAgentQuota(provider?: string): boolean {
  return names.has(provider ?? '');
}

export function quotaAgentName(provider: string): string {
  return names.get(provider) ?? provider;
}

export function periodName(minutes: number, short = false): string {
  if (minutes === 300) return short ? '5h' : t('companion.quota_five_hours');
  if (minutes === 10080) return t(short ? 'companion.quota_week_short' : 'companion.quota_week');
  return minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`;
}

export function markQuotaPeriod(element: HTMLElement, period: QuotaWindow): void {
  element.dataset.minutes = String(period.minutes);
  element.toggleAttribute('data-low', period.remaining <= LOW_QUOTA_PERCENT);
}

export function remainingLabel(value: number): string {
  return `${Math.round(value * 10) / 10}%`;
}

export class AgentQuotaBar {
  readonly button = document.createElement('button');
  private provider?: string;
  private quota: AgentQuota | null = null;
  private visible = false;
  private sample: AgentQuota | null = null;
  private epoch?: number;
  private lastRemaining = new Map<number, number>();
  private refreshTimer?: number;
  private hoverTimer?: number;
  private generation = 0;
  private hovering = false;
  private tipVisible = false;
  private key = '';
  private flags = { enabled: false, codex: false, quota: false, list: false };
  private diagnosticKey = '';
  private requestFailed = false;
  private received = 0;

  setDiagnosticFlags(enabled: boolean, codex: boolean, quota: boolean, list: boolean): void {
    this.flags = { enabled, codex, quota, list };
  }

  private report(force = false): void {
    const state = JSON.stringify([this.flags, this.visible, this.provider, this.button.hidden]);
    if (!force && this.diagnosticKey === state) return;
    this.diagnosticKey = state;
    const box = this.button.getBoundingClientRect();
    const drawn = Array.from(this.button.querySelectorAll('.quota-track')).filter(track => {
      const rect = track.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }).length;
    const panel = this.button.parentElement!.getBoundingClientRect();
    const clipped = box.height > 0 && (box.bottom > Math.min(innerHeight, panel.bottom) + 1
      || box.top < Math.max(0, panel.top) - 1 || box.left < 0 || box.right > innerWidth + 1);
    void invoke('quota_display_diagnostic', { view: {
      ...this.flags, visible: this.visible, requestFailed: this.requestFailed,
      received: this.received, usable: this.sample?.windows.length ?? 0, drawn,
      height: Math.round(box.height), clipped,
    } }).catch(() => {});
  }

  constructor(
    private readonly root: HTMLElement,
    private readonly onResize: () => void,
    private readonly onSample: (quota: AgentQuota | null) => void,
  ) {
    this.button.type = 'button';
    this.button.className = 'agent-quota';
    this.button.hidden = true;
    root.querySelector('.codex-stack-panel')!.append(this.button);
    this.button.addEventListener('pointerenter', () => this.hover(true));
    this.button.addEventListener('pointerleave', () => this.hover(false));
    this.button.addEventListener('focus', () => this.hover(true));
    this.button.addEventListener('blur', () => this.hover(false));
    this.button.addEventListener('keydown', e => {
      if (e.key === 'Escape') this.hover(false);
    });
  }

  configure(provider?: string, visible = true): void {
    const next = supportsAgentQuota(provider) ? provider : undefined;
    this.visible = visible;
    if (next !== this.provider) {
      window.clearTimeout(this.refreshTimer);
      this.generation++;
      this.provider = next;
      this.sample = null;
      this.requestFailed = false;
      this.received = 0;
      this.lastRemaining.clear();
      this.onSample(null);
      if (next) void this.refresh(this.generation);
    }
    // The card may disappear while the same account continues working.
    this.render(visible ? this.sample : null);
    this.report();
  }

  private async refresh(generation: number): Promise<void> {
    let failed = false;
    const data = await invoke<AgentQuota | null>('get_agent_quota').catch(() => {
      failed = true;
      return null;
    });
    if (generation !== this.generation) return;
    this.requestFailed = failed;
    this.received = data?.windows?.length ?? 0;
    const windows = data && data.provider === this.provider
      ? data.windows.filter(w => w.resetsAt * 1000 > Date.now()) : [];
    this.sample = data && windows.length ? { ...data, windows } : null;
    if (data && data.provider === this.provider) {
      if (data.epoch !== this.epoch) {
        this.epoch = data.epoch;
        this.lastRemaining.clear();
      }
      this.onSample({ ...data, windows });
    }
    this.render(this.visible ? this.sample : null);
    this.report(true);
    const delay = Math.min(QUOTA_POLL_MS, ...windows.map(w => w.resetsAt * 1000 - Date.now()));
    this.refreshTimer = window.setTimeout(() => void this.refresh(generation), Math.max(100, delay));
  }

  private render(quota: AgentQuota | null): void {
    const key = JSON.stringify([getActiveLocale(), quota]);
    if (key === this.key) return;
    this.key = key;
    this.quota = quota;
    this.button.hidden = !quota;
    this.root.classList.toggle('has-quota', Boolean(quota));
    if (!quota) {
      this.hover(false);
      this.button.replaceChildren();
    } else {
      const label = quota.windows.map(w => periodName(w.minutes) + ' ' + remainingLabel(w.remaining));
      const heading = t('companion.quota_remaining', { agent: quotaAgentName(quota.provider) });
      this.button.setAttribute('aria-label', [heading, ...label].join(' · '));
      this.button.replaceChildren(...quota.windows.map(w => {
        const period = document.createElement('span');
        period.className = 'quota-period';
        markQuotaPeriod(period, w);
        period.textContent = periodName(w.minutes, true);
        const track = document.createElement('span');
        track.className = 'quota-track';
        const fill = document.createElement('span');
        fill.style.width = w.remaining + '%';
        const from = this.lastRemaining.get(w.minutes);
        this.lastRemaining.set(w.minutes, w.remaining);
        if (from !== undefined && w.remaining > from) {
          fill.style.setProperty('--quota-start', from + '%');
          fill.classList.add('quota-refill');
          if (from <= LOW_QUOTA_PERCENT) fill.classList.add('quota-from-low');
        }
        track.append(fill);
        period.append(track);
        return period;
      }));
      if (this.tipVisible) this.sendTip();
    }
    this.onResize();
  }

  hover(inside: boolean): void {
    if (this.hovering === inside) return;
    this.hovering = inside;
    window.clearTimeout(this.hoverTimer);
    if (!inside) {
      if (this.tipVisible) {
        this.tipVisible = false;
        this.sendTip();
      }
    } else if (this.quota) {
      this.hoverTimer = window.setTimeout(() => {
        this.tipVisible = true;
        this.sendTip();
      }, 250);
    }
  }

  private sendTip(): void {
    const content: QuotaTip | null = this.tipVisible && this.quota
      ? { quota: this.quota, language: getActiveLocale() } : null;
    void invoke('set_agent_quota_tip', { content }).catch(() => {});
  }
}
