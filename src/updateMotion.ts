// All times are in seconds of rendered animation. Network callbacks only set
// targets. They never jump the cable forward or release the installer directly.
export type UpdateFrame = {
  since: number;
  elapsed: number;
  exit: number;
  closed: number;
  level: number;
  verifying: boolean;
  failed: boolean;
  exclusive: boolean;
  finish: number;
};

const ease = (x: number) => {
  const k = Math.max(0, Math.min(1, x));
  return k * k * k * (10 + k * (-15 + 6 * k));
};

// End of the plug's downward travel in updateArt, measured in painted time.
export const PLUG_ARRIVAL = 1.02;

export class UpdateMotion {
  onPlugReady?: () => void;
  get plugReady() { return this.waiting && this.frame!.since >= PLUG_ARRIVAL; }
  private frame?: UpdateFrame;
  private target = 0;
  private verified = false;
  private completed?: () => void;
  private closing = false;
  private previous = 0;

  get active() { return !!this.frame; }
  get waiting() { return !!this.frame && this.frame.elapsed < 0 && !this.closing; }
  get exclusive() { return !!this.frame?.exclusive; }
  get downloading() { return !!this.frame && this.frame.elapsed >= 0; }
  get moving() {
    const f = this.frame;
    return f && (f.exclusive || f.since < 1.9 || this.closing || f.exit > 0);
  }

  offer() {
    if (this.waiting) return;
    this.previous = performance.now();
    this.frame = { since: 0, elapsed: -1, exit: 0, closed: 0, level: 0,
      verifying: false, failed: false, exclusive: false, finish: -1 };
    this.closing = this.verified = false;
    this.completed = undefined;
    this.target = 0;
  }

  dismiss() {
    if (this.waiting) this.closing = true;
  }

  start() {
    if (!this.waiting) this.offer();
    this.frame!.elapsed = 0;
  }

  progress(fraction: number) {
    if (Number.isFinite(fraction)) this.target = Math.max(0, Math.min(1, fraction));
  }

  verify() {
    if (this.frame) this.frame.verifying = true;
    this.target = 1;
  }

  finish(callback: () => void) {
    this.verify();
    this.verified = true;
    this.completed = callback;
  }

  fail() {
    this.completed = undefined;
    if (!this.frame || this.frame.elapsed < 0 || this.frame.finish >= 0) {
      this.frame = undefined;
      return;
    }
    this.frame.failed = true;
    this.frame.verifying = false;
  }

  sample(now: number, blocked: boolean, protectedResult: boolean): UpdateFrame | undefined {
    const f = this.frame;
    if (!f) return;
    const dt = Math.max(0, Math.min(.1, (now - this.previous) / 1000));
    this.previous = now;
    if (blocked) return;
    const arriving = f.since < PLUG_ARRIVAL;
    f.since += dt;
    if (arriving && this.plugReady) this.onPlugReady?.();
    if (this.closing) {
      f.closed = Math.min(1, f.closed + dt / .72);
      if (f.closed === 1) this.frame = undefined;
      return { ...f, closed: ease(f.closed) };
    }
    if (f.elapsed < 0) return f;
    if (f.elapsed === 0 && protectedResult) return { ...f, elapsed: -1 };
    f.elapsed += dt;
    const limit = ease((f.elapsed - 2.805) / 1.795);
    const goal = Math.min(limit, this.target);
    f.level += Math.sign(goal - f.level) * Math.min(Math.abs(goal - f.level), dt * 1.6);
    // A fast transfer flows straight from docking to celebration. A slow one
    // leaves both hands free and waits for the actual verification result.
    if (f.finish < 0 && !protectedResult && (
      (this.verified && f.elapsed >= 4.28 && f.level >= .94)
      || (f.failed && f.elapsed >= 2.85)
    )) f.finish = 0;
    if (f.finish >= 0) {
      f.finish += dt;
      f.exit = Math.max(0, f.finish - (f.failed ? .85 : 1.72));
    }
    f.exclusive = f.elapsed < (this.verified ? 4.32 : 4.1) || f.finish >= 0;
    if (f.exit >= 1.04) {
      this.frame = undefined;
      const done = this.completed;
      this.completed = undefined;
      // Wait for the frame containing the fully retracted plug to be painted.
      if (done) requestAnimationFrame(done);
    }
    return f;
  }
}
