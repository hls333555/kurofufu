import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { markQuotaPeriod, periodName, quotaAgentName, remainingLabel, type QuotaTip } from './agentQuota';
import { getActiveLocale, setActiveLocale, t } from './i18n';
import './style.css';
import { windowContentReady } from './windowMotion';

const panel = document.getElementById('agent-quota-tip')!;

let countdownTimer: number | undefined;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function timeUntilReset(ms: number): string {
  const days = Math.floor(ms / DAY);
  const hours = Math.floor(ms / HOUR) % 24;
  const minutes = Math.floor(ms / MINUTE) % 60;
  if (ms < MINUTE) return (ms > 0 ? '<1' : '0') + t('companion.quota_minute_unit');
  return [
    days && days + t('companion.quota_day_unit'),
    hours && hours + t('companion.quota_hour_unit'),
    !days && minutes && minutes + t('companion.quota_minute_unit'),
  ].filter(Boolean).join(' ');
}

function render(content: QuotaTip | null): void {
  window.clearTimeout(countdownTimer);
  panel.hidden = !content;
  windowContentReady(Boolean(content));
  panel.replaceChildren();
  if (!content) return;
  setActiveLocale(content.language);
  document.documentElement.lang = getActiveLocale();
  const summary = document.createElement('header');
  const heading = document.createElement('strong');
  heading.textContent = quotaAgentName(content.quota.provider);
  const remaining = document.createElement('span');
  remaining.textContent = t(content.quota.cached ? 'companion.quota_cached' : 'companion.quota_left');
  const { cached, sampledAtMs } = content.quota;
  if (cached && sampledAtMs && Number.isFinite(sampledAtMs)) {
    const at = new Date(sampledAtMs);
    const stamp = document.createElement('small');
    const two = (n: number) => String(n).padStart(2, '0');
    stamp.textContent = `${two(at.getMonth() + 1)}/${two(at.getDate())} ${two(at.getHours())}:${two(at.getMinutes())}`;
    remaining.append(stamp);
  }
  const resetLabel = document.createElement('span');
  resetLabel.textContent = t('companion.quota_resets');
  summary.append(heading, remaining, resetLabel);
  panel.append(summary);
  const times = content.quota.windows.map(w => {
    const detail = document.createElement('div');
    markQuotaPeriod(detail, w);
    const label = document.createElement('span');
    label.textContent = periodName(w.minutes);
    const amount = document.createElement('b');
    amount.textContent = remainingLabel(w.remaining);
    const reset = document.createElement('time');
    reset.dateTime = new Date(w.resetsAt * 1000).toISOString();
    detail.append(label, amount, reset);
    panel.append(detail);
    return { reset, deadline: w.resetsAt * 1000 };
  });

  // Only wake when a visible label changes. No extra quota reads for the countdown.
  const tick = () => {
    const now = Date.now();
    let next = Infinity;
    for (const { reset, deadline } of times) {
      const ms = deadline - now;
      reset.textContent = timeUntilReset(ms);
      if (ms < MINUTE) continue;
      const step = ms >= DAY ? HOUR : MINUTE;
      next = Math.min(next, ms % step + 1);
    }
    if (Number.isFinite(next)) countdownTimer = window.setTimeout(tick, next);
  };
  tick();
}

async function init(): Promise<void> {
  let received = false;
  await listen<QuotaTip | null>('kuro-agent-quota-tip', ({ payload }) => {
    received = true;
    render(payload);
  });
  const current = await invoke<QuotaTip | null>('get_agent_quota_tip');
  if (!received) render(current);
}

void init();
