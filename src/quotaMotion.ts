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
  low: boolean, sleep: number, faceWeight: number, hairWeight: number, manual: boolean, task: boolean, deferred: boolean, resting: number) {
  const entry = transition === 'low' ? elapsed : Infinity;
  // If the battery had to wait, the warning is already visible. Keep it
  // through the glance instead of starting the face and hair from neutral.
  const onset = deferred ? Infinity : entry;
  const refill = transition === 'refill' ? elapsed : Infinity;
  // A delayed refill starts after the old warning has already cleared.
  const recovering = transition === 'refill' && !deferred;
  const level = recovering ? 1 - ease(refill, .42, 1.02) : Number(low);
  const alarm = (recovering ? 1 - ease(refill, .15, 1) : Number(low) * ease(onset, .02, .17))
    * (1 - .68 * sleep);
  const pulse = .5 + .5 * Math.cos(now * Math.PI * 2 / 2050);
  const hair = hairWeight * (recovering ? 1 - ease(refill, .42, 1.44)
    : Number(low) * ease(onset, .28, 1.4));
  const fatigue = faceWeight * level * ease(onset, .95, 1.63);
  const loss = faceWeight * level * ease(onset, .07, .35);
  const idle = !manual && !task;
  const droop = fatigue * (task ? .32 : 1) * resting;
  const cycle = now / 1000 % 13;
  const doze = !transition && idle && fatigue > 0;
  const nod = idle ? beat(entry, 1.95, 2.68, 2.76, 3.46)
    + (doze ? faceWeight * .47 * beat(cycle, 9, 9.52, 9.6, 10.15) : 0) : 0;
  const rally = idle ? beat(entry, 2.88, 3.29, 3.4, 4.04)
    + (doze ? faceWeight * .43 * beat(cycle, 9.57, 9.77, 9.88, 10.33) : 0) : 0;
  const cheer = beat(refill, .69, .98, 1.45, 1.84);
  const eyes = Math.max(beat(entry, .85, .99, 1.07, 1.33), idle ? beat(entry, 2.08, 2.53, 2.75, 3.05) : 0,
    doze ? faceWeight * beat(cycle, 9.24, 9.53, 9.59, 9.8) : 0, beat(refill, .25, .43, .5, .77), cheer);
  const surprise = beat(onset, .04, .32, .84, 1.35);
  const worry = beat(onset, .06, .42, .98, 1.63);
  const look = beat(entry, .04, .22, .94, 1.27) + beat(refill, 0, .16, .6, .8);
  const drop = beat(entry, .95, 1.46, 1.49, 1.86);
  const rise = beat(refill, .58, 1, 1.02, 1.62);
  const brace = beat(refill, .09, .46, .5, .82);
  const sigh = idle ? beat(entry, 1.8, 2.33, 2.62, 3) : 0;
  const rebound = beat(refill, .56, .81, 2.36, 2.75);
  const battery = beat(entry, 0, .21, 1.52, 2) + beat(refill, .01, .21, 1.49, 1.89);
  return {
    transition, elapsed, alarm, pulse, hair, fatigue, loss, droop, task, nod, rally, cheer, eyes, petLid: 0, mashLid: 0,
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
  private lastManualAt = -Infinity;

  receive(sample: AgentQuota | null): void {
    if (!sample || sample.epoch !== this.epoch) {
      this.epoch = sample?.epoch;
      this.lastManualAt = -Infinity;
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
    const previous = this.isLow;
    // Missing/expired windows provide no evidence of a reset. Only a fresh
    // measurement for that period can clear a known low value.
    for (const window of sample.windows) {
      if (window.remaining <= LOW_QUOTA_PERCENT) this.depleted.add(window.minutes);
      else this.depleted.delete(window.minutes);
    }
    const low = this.isLow;
    // The old warning may already have expired while awaiting a new cycle.
    // Celebrate a confirmed recovery once, without bringing the red lights back.
    if (sample.recoveredAfterReset && !previous && !low) {
      this.transition = 'refill';
      this.started = undefined;
      this.deferred = true;
    } else if (this.initialized && previous !== low) {
      const reversedBeforeStart = this.transition && this.started === undefined;
      this.transition = reversedBeforeStart ? undefined : low ? 'low' : 'refill';
      this.started = undefined;
      this.deferred = false;
    }
    this.initialized = true;
  }

  get isLow(): boolean {
    return this.depleted.size > 0;
  }

  get animating(): boolean {
    return !!this.transition && this.started !== undefined;
  }

  input(now: number): void {
    this.inputAt = now;
  }

  frame(now: number, context: QuotaContext, sleep: number, expression: number, usingInput: boolean,
    reactionStrength: number): QuotaPose | undefined {
    const low = this.isLow;
    if (!low && !this.transition) return;
    const manual = context.manual || usingInput || now - this.inputAt < 650;
    const sleeping = sleep > .01;
    const blocked = sleeping || expression > .03 || manual || !!context.reaction;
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
    // A pending reaction can delay the battery cue, but only a visible
    // expression can cover fatigue. Bring the eyelids back as the smile opens.
    const cover = Math.max(ease(expression, .10, .93), ease(sleep, .04, .75));
    const faceWeight = 1 - Math.max(cover, reactionStrength);
    const hairWeight = context.reaction === 'sweat' ? 1 - cover : faceWeight;
    if (manual) this.lastManualAt = now;
    // Real mouse movements also engage the hand. Ease out of that upright
    // pose without letting the mouse hold timer snap the head down.
    const resting = ease(now - this.lastManualAt, 0, 300);
    return quotaPose(now, playing, this.started === undefined ? 0 : (now - this.started) / 1000,
      low, sleep, faceWeight, hairWeight, manual, context.task, this.deferred, resting);
  }
}
