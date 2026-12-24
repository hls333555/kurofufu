import { LOW_QUOTA_PERCENT } from './quotaMotion';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { getActiveLocale, t } from './i18n';

export interface QuotaWindow {
  minutes: number;
  remaining: number;
  resetsAt: number;
}

export interface AgentQuota {
  epoch: number;
  cached?: boolean;
  sampledAtMs?: number;
  validUntilMs?: number;
  provider: string;
  windows: QuotaWindow[];
  /** Local motion event only. Omitted from tooltip and native samples. */
  forgottenPeriods?: number[];
  recoveredAfterReset?: boolean;
}

export interface QuotaTip {
  quota: AgentQuota;
  language: string;
}

const QUOTA_POLL_MS = 10_000;
// The last successful query can precede reset by a minute. Give a delayed
// replacement its own comparison window without extending the visible quota.
const RESET_COMPARISON_MS = 120_000;
// Ignore a quick pass across the bar without delaying a deliberate hover.
const QUOTA_HOVER_MS = 150;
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
  const rounded = Math.round(value * 10) / 10;
  if (value > LOW_QUOTA_PERCENT && rounded === LOW_QUOTA_PERCENT) return '>' + LOW_QUOTA_PERCENT + '%';
  return rounded + '%';
}

export class AgentQuotaBar {
  readonly button = document.createElement('button');
  private provider?: string;
  private quota: AgentQuota | null = null;
  private sample: AgentQuota | null = null;
  private epoch?: number;
  private lastRemaining = new Map<number, { remaining: number; until: number; reset: number }>();
  private nextExpiry = Infinity;
  private latest: AgentQuota | null = null;
  private refreshTimer?: number;
  private expiryTimer?: number;
  private hoverTimer?: number;
  private generation = 0;
  private hovering = false;
  private tipVisible = false;
  private key = '';

  constructor(
    private readonly root: HTMLElement,
    private readonly onResize: () => void,
    private readonly onSample: (quota: AgentQuota | null) => void,
  ) {
    void listen<number>('kuro-quota-invalidated', ({ payload }) => {
      if (this.provider && this.epoch === payload) {
        this.lastRemaining.clear();
        this.accept(null);
      }
    }).catch(() => {});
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

  configure(provider?: string): void {
    const next = supportsAgentQuota(provider) ? provider : undefined;
    if (next !== this.provider) {
      window.clearTimeout(this.refreshTimer);
      window.clearTimeout(this.expiryTimer);
      this.generation++;
      this.provider = next;
      this.epoch = undefined;
      this.latest = null;
      this.nextExpiry = Infinity;
      this.sample = null;
      this.lastRemaining.clear();
      this.onSample(null);
      if (next) void this.refresh(this.generation);
    }
    this.render(this.sample);
  }

  private async refresh(generation: number): Promise<void> {
    // A suspended webview can resume after the deadline but before its timer.
    if (this.nextExpiry <= Date.now()) this.accept(this.latest);
    // An IPC rejection is a missed poll. A resolved null explicitly withdraws
    // the quota. Consult the live state so invalidation during the call wins.
    const data = await invoke<AgentQuota | null>('get_agent_quota').catch(() =>
      this.latest && { ...this.latest, cached: true });
    if (generation !== this.generation) return;
    this.accept(data);
    const windows = this.sample?.windows ?? [];
    const delay = Math.min(QUOTA_POLL_MS, ...windows.map(w => w.resetsAt * 1000 - Date.now()));
    this.refreshTimer = window.setTimeout(() => void this.refresh(generation), Math.max(100, delay));
  }

  private accept(data: AgentQuota | null): void {
    // Expire on the original deadline even while a retry is in flight.
    window.clearTimeout(this.expiryTimer);
    const now = Date.now();
    const until = data?.validUntilMs ?? 0;
    const valid = data && data.provider === this.provider && Number.isFinite(until) && until > now;
    if (data && (data.epoch !== this.epoch || data.provider !== this.provider)) this.lastRemaining.clear();
    // Only a period actually observed up to its scheduled reset can bridge a
    // gap. Never keep the old bar, tooltip, or warning past their own deadline.
    const forgottenPeriods: number[] = [];
    for (const [minutes, last] of this.lastRemaining) {
      if (valid && last.until > now) continue;
      forgottenPeriods.push(minutes);
      if (last.reset > last.until || now < last.reset || now >= last.reset + RESET_COMPARISON_MS) {
        this.lastRemaining.delete(minutes);
      }
    }
    if (valid) {
      this.latest = data;
      this.epoch = data.epoch;
      const windows = data.windows.filter(w => w.resetsAt * 1000 > now);
      this.sample = windows.length ? { ...data, windows } : null;
      const recoveredAfterReset = windows.some(w => {
        const last = this.lastRemaining.get(w.minutes);
        return last && last.reset <= now && last.remaining <= LOW_QUOTA_PERCENT && w.remaining > LOW_QUOTA_PERCENT;
      });
      this.nextExpiry = Math.min(until, ...windows.map(w => w.resetsAt * 1000));
      // A successful sibling period must never extend a missing period's lifetime.
      for (const [minutes, last] of this.lastRemaining) {
        if (last.until > now && !windows.some(w => w.minutes === minutes)) {
          this.nextExpiry = Math.min(this.nextExpiry, last.until);
        }
      }
      this.expiryTimer = window.setTimeout(() => this.accept(data), this.nextExpiry - now);
      this.onSample({ ...data, windows, forgottenPeriods, recoveredAfterReset });
    } else {
      this.nextExpiry = Infinity;
      this.latest = null;
      this.sample = null;
      if (!this.lastRemaining.size) this.epoch = undefined;
      this.onSample(null);
    }
    // Settings changes are laid out by the parent in one pass. Only an
    // asynchronous visibility change needs a separate bounds report.
    const wasHidden = this.button.hidden;
    this.render(this.sample);
    if (wasHidden !== this.button.hidden) this.onResize();
  }

  private render(quota: AgentQuota | null): void {
    const key = JSON.stringify([getActiveLocale(), quota]);
    if (key === this.key) return;
    this.key = key;
    this.quota = quota;
    this.button.hidden = !quota;
    this.button.toggleAttribute('data-cached', !!quota?.cached);
    this.root.classList.toggle('has-quota', Boolean(quota));
    if (!quota) {
      this.hover(false);
      this.button.replaceChildren();
    } else {
      const label = quota.windows.map(w => periodName(w.minutes) + ' ' + remainingLabel(w.remaining));
      const heading = t('companion.quota_remaining', { agent: quotaAgentName(quota.provider) });
      if (quota.cached) label.unshift(t('companion.quota_cached'));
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
        const from = this.lastRemaining.get(w.minutes)?.remaining;
        this.lastRemaining.set(w.minutes, {
          remaining: w.remaining, until: quota.validUntilMs!, reset: w.resetsAt * 1000,
        });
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
      }, QUOTA_HOVER_MS);
    }
  }

  private sendTip(): void {
    const content: QuotaTip | null = this.tipVisible && this.quota
      ? { quota: this.quota, language: getActiveLocale() } : null;
    void invoke('set_agent_quota_tip', { content }).catch(() => {});
  }
}
