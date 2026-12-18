import type { AgentQuota } from './agentQuota';

export const LOW_QUOTA_PERCENT = 20;
type Transition = 'low' | 'refill';

export interface QuotaContext {
  motion: QuotaMotion;
  reaction: 'result' | 'dizzy' | 'sweat' | undefined;
  manual: boolean;
  task: boolean;
}

export function ease(t: number, a: number, b: number): number {
  const f = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return f * f * (3 - 2 * f);
}

export function beat(t: number, a: number, b: number, c: number, d: number): number {
  return ease(t, a, b) * (1 - ease(t, c, d));
}

// Time is relative to the start of each actual transition. There is no synthetic
// task clock. Neither an idle blink nor a quota notification owns the limbs.
function quotaPose(now: number, transition: Transition | undefined, elapsed: number,
  low: boolean, sleep: number, hideFace: boolean, slowHair: boolean, manual: boolean, task: boolean) {
  const entry = transition === 'low' ? elapsed : Infinity;
  const refill = transition === 'refill' ? elapsed : Infinity;
  const level = transition === 'refill' ? 1 - ease(refill, .42, 1.02) : Number(low);
  const alarm = (transition === 'refill' ? 1 - ease(refill, .15, 1) : Number(low) * ease(entry, .02, .17))
    * (1 - .68 * sleep);
  const pulse = .5 + .5 * Math.cos(now * Math.PI * 2 / 2050);
  const hair = slowHair ? (transition === 'refill' ? 1 - ease(refill, .42, 1.44)
    : Number(low) * ease(entry, .28, 1.4)) : 0;
  const fatigue = hideFace ? 0 : level * ease(entry, .95, 1.63);
  const loss = hideFace ? 0 : level * ease(entry, .07, .35);
  const idle = !manual && !task;
  const droop = manual ? 0 : fatigue * (task ? .32 : 1);
  const cycle = now / 1000 % 13;
  const doze = !transition && idle && fatigue > 0;
  const nod = idle ? beat(entry, 1.95, 2.68, 2.76, 3.46)
    + (doze ? .47 * beat(cycle, 9, 9.52, 9.6, 10.15) : 0) : 0;
  const rally = idle ? beat(entry, 2.88, 3.29, 3.4, 4.04)
    + (doze ? .43 * beat(cycle, 9.57, 9.77, 9.88, 10.33) : 0) : 0;
  const cheer = beat(refill, .69, .98, 1.45, 1.84);
  const eyes = Math.max(beat(entry, .85, .99, 1.07, 1.33), idle ? beat(entry, 2.08, 2.53, 2.75, 3.05) : 0,
    doze ? beat(cycle, 9.24, 9.53, 9.59, 9.8) : 0, beat(refill, .25, .43, .5, .77), cheer);
  const surprise = beat(entry, .04, .32, .84, 1.35);
  const worry = beat(entry, .06, .42, .98, 1.63);
  const look = beat(entry, .04, .22, .94, 1.27) + beat(refill, 0, .16, .6, .8);
  const drop = beat(entry, .95, 1.46, 1.49, 1.86);
  const rise = beat(refill, .58, 1, 1.02, 1.62);
  const brace = beat(refill, .09, .46, .5, .82);
  const sigh = idle ? beat(entry, 1.8, 2.33, 2.62, 3) : 0;
  const rebound = beat(refill, .56, .81, 2.36, 2.75);
  const battery = beat(entry, 0, .21, 1.52, 2) + beat(refill, .01, .21, 1.49, 1.89);
  return {
    transition, elapsed, alarm, pulse, hair, fatigue, loss, droop, task, nod, rally, cheer, eyes,
    surprise, worry, look, drop, rise, brace, sigh, rebound, battery,
    breath: loss * Math.round(2 * Math.cos(now * .003)) / 100,
  };
}

export type QuotaPose = ReturnType<typeof quotaPose>;

/** One account-wide edge across all known windows, independent of bar animations. */
export class QuotaMotion {
  private epoch?: number;
  private initialized = false;
  private readonly depleted = new Set<number>();
  private transition?: Transition;
  private started?: number;
  private deferred = false;
  private inputAt = -Infinity;

  receive(sample: AgentQuota | null): void {
    if (!sample || sample.epoch !== this.epoch) {
      this.epoch = sample?.epoch;
      this.initialized = false;
      this.depleted.clear();
      this.transition = undefined;
      this.started = undefined;
      this.deferred = false;
    }
    // Forget expired history silently. Only a new reading can trigger a refill.
    for (const minutes of sample?.forgottenPeriods ?? []) {
      if (this.depleted.delete(minutes) && !this.depleted.size) {
        this.transition = undefined;
        this.started = undefined;
        this.deferred = false;
      }
    }
    if (!sample?.windows.length) return;
    const previous = this.depleted.size > 0;
    // Missing/expired windows provide no evidence of a reset. Only a fresh
    // measurement for that period can clear a known low value.
    for (const window of sample.windows) {
      if (window.remaining <= LOW_QUOTA_PERCENT) this.depleted.add(window.minutes);
      else this.depleted.delete(window.minutes);
    }
    const low = this.depleted.size > 0;
    if (this.initialized && previous !== low) {
      const reversedBeforeStart = this.transition && this.started === undefined;
      this.transition = reversedBeforeStart ? undefined : low ? 'low' : 'refill';
      this.started = undefined;
      this.deferred = false;
    }
    this.initialized = true;
  }

  get animating(): boolean {
    return !!this.transition && this.started !== undefined;
  }

  input(now: number): void {
    this.inputAt = now;
  }

  frame(now: number, context: QuotaContext, sleep: number, expressive: boolean, usingInput: boolean): QuotaPose | undefined {
    const low = this.depleted.size > 0;
    if (!low && !this.transition) return;
    const manual = context.manual || usingInput || now - this.inputAt < 650;
    const sleeping = sleep > .01;
    const blocked = sleeping || expressive || manual || !!context.reaction;
    if (this.transition) {
      if (blocked) {
        // Nothing plays after waking, and an already visible gesture is never resumed.
        if (sleeping || this.started !== undefined) this.transition = undefined;
        else this.deferred = true;
      } else {
        this.started ??= now;
        if (now - this.started >= (this.transition === 'low' ? 4040 : 2750)) this.transition = undefined;
      }
    }
    if (!low && !this.transition) return;
    const playing = this.started !== undefined ? this.transition : undefined;
    const hideFace = expressive || sleeping || !!context.reaction;
    const slowHair = !hideFace || (context.reaction === 'sweat' && !expressive && !sleeping);
    const pose = quotaPose(now, playing, this.started === undefined ? 0 : (now - this.started) / 1000,
      low, sleep, hideFace, slowHair, manual, context.task);
    // During a higher-priority reaction the clips already changed. Do not
    // flash them off and on again when the deferred battery finally appears.
    if (this.deferred && playing) pose.alarm = Number(low);
    return pose;
  }
}
