import { t } from './i18n';
import { COMPANION_RUN_EXAMPLES, COMPANION_WRITING, WRITING_VARIANTS, type CompanionRun, type WritingStroke, type WritingVariant } from './companionWriting';

const PAUSE_AFTER_INPUT_MS = 2400;
const PHASE_SETTLE_MS = 160;
const ANIMATION_EXIT_MS = 250;
const ANIMATION_MIN_MS = { reading: 650, working: 650, running: 1000 };
const EDIT_PREVIEW_HOLD_MS = 800;
const MIN_VISIBLE_PHASE_MS = 250;
const SWEAT_WINDOW_MS = 4000;
const SWEAT_MAX_MS = 5000;
const SWEAT_PHASE_GAP_MS = 2500;
export const SWEAT_FADE_MS = 380;
export const DIZZY_ORBIT_START_MS = 360;
export const DIZZY_ORBIT_PERIOD_MS = 1550;
export const DIZZY_DURATION_MS = DIZZY_ORBIT_START_MS + 2 * DIZZY_ORBIT_PERIOD_MS;
const DIZZY_COOLDOWN_MS = 8000;
export const COMPANION_RESULT_DURATION_MS = 3000;
const RESULT_QUEUE_WINDOW_MS = 20_000;
const RESULT_PROTECTED_MS = 1300;
const COMPANION_PHASES = ['reading', 'working', 'running', 'waiting', 'error', 'done'] as const;
export type CompanionPhase = typeof COMPANION_PHASES[number];
export type CompanionResult = 'done' | 'error';
export type CompanionReadingKind = 'code' | 'file' | 'image';
export type CompanionStatus = {
  source: string; status: CompanionPhase; revision: number; ttlMs: number; writeCompleted?: boolean; sessionKey?: number;
  readingKind?: CompanionReadingKind;
};

type Reaction = CompanionStatus & { expiresAt: number };
type AnimatedReaction = Reaction & { status: keyof typeof ANIMATION_MIN_MS };
type EditPreview = { reaction: AnimatedReaction; expiresAt: number; started?: boolean };
type PendingResult = { kind: CompanionResult; sessionKey?: number; deadline: number };
type ActiveResult = { event: PendingResult; startedAt?: number };

function isAnimated(reaction: Reaction | undefined): reaction is AnimatedReaction {
  return reaction?.status === 'reading' || reaction?.status === 'working' || reaction?.status === 'running';
}

function sameAnimation(a: AnimatedReaction | undefined, b: AnimatedReaction | undefined): boolean {
  return a?.status === b?.status && a?.source === b?.source && a?.sessionKey === b?.sessionKey;
}

interface CompanionTarget {
  onCompanionPhaseRendered: ((phase: CompanionPhase | undefined, now: number, typing: boolean) => void) | null;
  onCompanionResultFrame: ((available: boolean, ready: boolean, now: number) => number | null) | null;
  onCompanionWritingRendered: ((variant: WritingVariant, now: number) => void) | null;
  updateCompanion(reactions: readonly CompanionStatus[], variant: WritingVariant, run?: CompanionRun): void;
  setCompanionBusy(busy: boolean): void;
  playCompanionKey(vk: number, runEnter: boolean, shift?: boolean): boolean;
  clearCompanionKeys(): void;
  setCompanionSweat(startedAt: number | null): void;
  setCompanionDizzy(startedAt: number | null): void;
  setCompanionResult(kind: CompanionResult | null): void;
}

const WRITING_GAPS_MS = [175, 188, 155, 195, 163, 182];
const WRITING_SPACE_GAP_MS = 550;
const WRITING_RUN_HANDOFF_MS = 3000;

function randomWritingVariant(previous?: WritingVariant): WritingVariant {
  const variants = WRITING_VARIANTS.filter((variant) => variant !== previous);
  return variants[Math.floor(Math.random() * variants.length)];
}

function writingGap(step: number, stroke: WritingStroke): number {
  return stroke.text.endsWith(' ') ? WRITING_SPACE_GAP_MS : WRITING_GAPS_MS[step % WRITING_GAPS_MS.length];
}
const SIGNALS: Partial<Record<CompanionPhase, readonly number[]>> = {
  waiting: [520],
  error: [389, 311],
  done: [523, 659, 784],
};

export class AgentCompanion {
  private reactions: Reaction[] = [];
  private seenRevisions = new Set<number>();
  private completedThrough = -1;
  private enabled = false;
  private sound = false;
  private privacy = false;
  private codexRunning = false;
  private lastInputAt = -Infinity;
  private lastSignalAt = -Infinity;
  private timer: number | undefined;
  private animation: AnimatedReaction | undefined;
  private animationReadyAt = -Infinity;
  private requestedAnimation: AnimatedReaction | undefined;
  private requestedAt = -Infinity;
  private writingVariant: WritingVariant | undefined;
  private writingRendered = false;
  private completedWriting: { sessionKey: number; source: string; variant: WritingVariant; at: number } | undefined;
  private keyIndex = 0;
  private nextTapAt: number | null = null;
  private pendingEnter: number | null = null;
  private editPreview: EditPreview | undefined;
  private phaseVisibleSince: number | undefined;
  private phaseCounted = false;
  private recentVisiblePhases: number[] = [];
  private sweat: { deadline: number; gapDeadline: number; extraPhases: number } | undefined;
  private pendingDizzy = false;
  private dizzyUntil: number | undefined;
  private dizzyReadyAt = -Infinity;
  private results: PendingResult[] = [];
  private result: ActiveResult | undefined;
  private audio: AudioContext | null = null;
  private readonly live = document.getElementById('companion-live');

  constructor(private readonly target: CompanionTarget) {
    target.onCompanionPhaseRendered = (phase, now, typing) => this.observeRenderedPhase(phase, now, typing);
    target.onCompanionResultFrame = (available, ready, now) => this.resultFrame(available, ready, now);
    target.onCompanionWritingRendered = (variant, now) => {
      const animation = this.animation;
      if (this.writingRendered || animation?.status !== 'working' || animation.sessionKey === undefined
          || now - this.lastInputAt < PAUSE_AFTER_INPUT_MS
          || variant !== this.writingVariant || this.keyIndex !== COMPANION_WRITING[variant].strokes.length) return;
      this.writingRendered = true;
      this.completedWriting = { sessionKey: animation.sessionKey, source: animation.source, variant, at: now };
    };
  }

  public configure(enabled: boolean, sound = false): void {
    if (!enabled && this.enabled) {
      this.reactions = [];
      this.codexRunning = false;
    }
    this.enabled = enabled;
    this.sound = sound;
    if (!enabled) {
      this.pendingEnter = null;
      this.seenRevisions.clear();
      this.completedThrough = -1;
      this.resetBursts();
      this.clearResults();
      this.target.clearCompanionKeys();
    }
    this.refresh();
  }

  public setCodexRunning(running: boolean): void {
    if (this.codexRunning === running) return;
    this.codexRunning = running;
    this.refresh();
  }

  public setPrivacy(active: boolean): void {
    this.privacy = active;
    if (active) {
      this.pendingEnter = null;
      this.resetBursts();
      this.clearResults();
      this.target.clearCompanionKeys();
    }
    this.refresh();
  }

  public interrupt(): void {
    if (!this.enabled || this.privacy || this.isResultInputProtected()) return;
    this.completedWriting = undefined;
    const now = performance.now();
    const reacting = this.sweat !== undefined || this.dizzyUntil !== undefined || this.result !== undefined;
    if (now - this.lastInputAt >= PAUSE_AFTER_INPUT_MS) this.target.clearCompanionKeys();
    this.lastInputAt = now;
    this.pendingEnter = null;
    this.resetBursts();
    if (this.result?.startedAt !== undefined && now - this.result.startedAt >= RESULT_PROTECTED_MS) {
      this.finishResult();
    }
    if (reacting) this.refresh();
  }

  public isResultInputProtected(): boolean {
    const startedAt = this.result?.startedAt;
    return startedAt !== undefined && performance.now() - startedAt < RESULT_PROTECTED_MS;
  }

  public receive(statuses: CompanionStatus[], silent = false): void {
    if (!Array.isArray(statuses)) return;
    // Startup and OBS reconnects can attach to a newly started listener.
    if (silent) {
      this.seenRevisions.clear();
      this.completedThrough = -1;
    }
    const now = performance.now();
    this.reactions = statuses.slice(0, 4)
      .filter((row) => COMPANION_PHASES.includes(row?.status) && Number.isFinite(row.ttlMs) && row.ttlMs > 0)
      .map((row) => ({ ...row, expiresAt: now + row.ttlMs }));
    const current = this.reactions[0];
    // Revisions increase for the lifetime of the listener. A retained done
    // can outlive the 64-entry cache during tool bursts. Compare against the
    // previous batch so multiple new results in a newest-first snapshot work.
    const completedBefore = this.completedThrough;
    for (const row of this.reactions) {
      if (this.seenRevisions.has(row.revision)) continue;
      if (row.status === 'done') {
        if (row.revision <= completedBefore) continue;
        this.completedThrough = Math.max(this.completedThrough, row.revision);
      }
      if (this.seenRevisions.size >= 64) this.seenRevisions.delete(this.seenRevisions.values().next().value!);
      this.seenRevisions.add(row.revision);
      if (silent || !this.enabled || this.privacy) continue;
      if (row.status === 'done' || (row.source === 'Codex' && row.status === 'error')) {
        const kind = row.status;
        const sameError = (event?: PendingResult) => kind === 'error'
          && event?.kind === kind && event.sessionKey === row.sessionKey;
        if (!sameError(this.result?.event) && !this.results.some(sameError)) {
          this.results.push({ kind, sessionKey: row.sessionKey, deadline: now + RESULT_QUEUE_WINDOW_MS });
        }
      }
      if (row === current && row.status === 'working' && isAnimated(row) && row.writeCompleted && !this.editPreview) {
        this.editPreview = { reaction: row, expiresAt: now + 4000 };
      }
      if (row === current && row.status === 'running' && now - this.lastInputAt >= PAUSE_AFTER_INPUT_MS) {
        this.pendingEnter = row.revision;
      }
      const notes = SIGNALS[row.status];
      if (notes && this.sound && now - this.lastSignalAt > 1200) this.playSignal(notes, now);
    }
    if (this.pendingEnter !== null && current?.revision !== this.pendingEnter) {
      this.pendingEnter = null;
    }
    this.refresh();
  }

  private resetBursts(): void {
    this.completedWriting = undefined;
    this.editPreview = undefined;
    this.phaseVisibleSince = undefined;
    this.recentVisiblePhases = [];
    this.clearSweat();
    if (this.dizzyUntil !== undefined) this.target.setCompanionDizzy(null);
    this.dizzyUntil = undefined;
  }

  private clearResults(): void {
    this.results = [];
    if (this.result) this.finishResult();
  }

  private finishResult(): void {
    this.result = undefined;
    this.target.setCompanionResult(null);
  }

  private resultFrame(available: boolean, ready: boolean, now: number): number | null {
    const result = this.result;
    if (!result) return null;
    if (result.startedAt !== undefined) {
      const elapsed = now - result.startedAt;
      if (elapsed < COMPANION_RESULT_DURATION_MS
          && (available || elapsed < RESULT_PROTECTED_MS)) return elapsed;
      this.finishResult();
      this.refresh();
      return null;
    }
    if (now >= result.event.deadline || !available || !ready || now - this.lastInputAt < PAUSE_AFTER_INPUT_MS) return null;
    result.startedAt = now;
    if (result.event.kind === 'error') {
      this.resetBursts();
      this.pendingEnter = null;
      this.target.clearCompanionKeys();
      this.setAnimation(undefined, now);
    }
    this.refresh();
    return 0;
  }

  private advanceResults(now: number, resumeAt: number): void {
    if (this.result && now >= this.resultEnd(this.result)) this.finishResult();
    this.results = this.results.filter((event) => now < event.deadline);
    if (this.result || now < resumeAt || !this.results.length) return;
    const error = this.results.findIndex((event) => event.kind === 'error');
    if ((this.sweat || this.dizzyUntil !== undefined) && error === -1) return;
    const [event] = this.results.splice(Math.max(0, error), 1);
    this.result = { event };
    this.target.setCompanionResult(event.kind);
  }

  private resultEnd({ event, startedAt }: ActiveResult): number {
    return startedAt === undefined ? event.deadline : startedAt + COMPANION_RESULT_DURATION_MS;
  }

  private clearSweat(): void {
    if (this.sweat) this.target.setCompanionSweat(null);
    this.sweat = undefined;
    this.pendingDizzy = false;
  }

  private observeRenderedPhase(phase: CompanionPhase | undefined, now: number, typing: boolean): void {
    if (!this.enabled || this.privacy || this.phaseCounted || this.pendingDizzy
        || now < this.dizzyReadyAt || now - this.lastInputAt < PAUSE_AFTER_INPUT_MS) return;
    if (this.result || !phase || phase !== this.animation?.status) {
      this.phaseVisibleSince = undefined;
      return;
    }
    this.phaseVisibleSince ??= now;
    if (now - this.phaseVisibleSince < MIN_VISIBLE_PHASE_MS) return;
    this.phaseCounted = true;
    if (this.sweat && now < Math.min(this.sweat.deadline, this.sweat.gapDeadline)) {
      this.sweat.gapDeadline = now + SWEAT_PHASE_GAP_MS;
      this.pendingDizzy = ++this.sweat.extraPhases >= 2;
    } else {
      this.clearSweat();
      this.recentVisiblePhases = this.recentVisiblePhases.filter((at) => now - at <= SWEAT_WINDOW_MS);
      this.recentVisiblePhases.push(now);
      if (typing && this.recentVisiblePhases.length >= 3) {
        this.recentVisiblePhases = [];
        this.sweat = { deadline: now + SWEAT_MAX_MS, gapDeadline: now + SWEAT_PHASE_GAP_MS, extraPhases: 0 };
        this.target.setCompanionSweat(now);
      }
    }
    this.refresh();
  }

  private completedRun(next: AnimatedReaction, now: number): CompanionRun | undefined {
    const completed = this.completedWriting;
    if (!completed || completed.sessionKey !== next.sessionKey || completed.source !== next.source
        || now - completed.at > WRITING_RUN_HANDOFF_MS) return;
    return COMPANION_WRITING[completed.variant].run;
  }

  private setAnimation(next: AnimatedReaction | undefined, now: number): void {
    const previous = this.animation;
    this.animation = next;
    if (sameAnimation(previous, next)) {
      if (this.pendingEnter === next?.revision) this.pendingEnter = null;
      if (next?.status === 'reading' && next.readingKind !== previous?.readingKind) {
        this.target.updateCompanion([next], this.writingVariant ?? 'startup');
      }
      return;
    }
    if (previous?.status === 'working') this.target.clearCompanionKeys();
    if (previous?.status !== 'reading' || next?.status !== 'reading') {
      this.phaseVisibleSince = undefined;
      this.phaseCounted = false;
    }
    this.keyIndex = 0;
    this.nextTapAt = null;
    this.writingRendered = false;
    this.animationReadyAt = now + (next ? ANIMATION_MIN_MS[next.status] : ANIMATION_EXIT_MS);
    let run: CompanionRun | undefined;
    if (next?.status === 'running') {
      run = this.completedRun(next, now)
        ?? COMPANION_RUN_EXAMPLES[Math.floor(Math.random() * COMPANION_RUN_EXAMPLES.length)];
    }
    if (next) this.completedWriting = undefined;
    if (next?.status === 'working') this.writingVariant = randomWritingVariant(this.writingVariant);
    this.target.updateCompanion(next ? [next] : [], this.writingVariant ?? 'startup', run);
  }

  private advanceAnimation(next: AnimatedReaction | undefined, now: number): number {
    if (!sameAnimation(this.requestedAnimation, next)) {
      this.requestedAnimation = next;
      this.requestedAt = now;
    }
    if (!next && this.animation && this.enabled && !this.privacy) {
      // Short gaps between updates should not restart a prop mid-animation.
      const readyAt = Math.max(this.animationReadyAt, this.requestedAt + PHASE_SETTLE_MS);
      if (now < readyAt) return readyAt;
    }
    // Reading uses the same prop for every session. Writing and running carry session-specific content.
    const keepReading = next?.status === 'reading' && this.animation?.status === 'reading';
    if (!next || sameAnimation(this.animation, next) || keepReading) {
      this.setAnimation(next, now);
      if (!this.enabled || this.privacy) this.animationReadyAt = -Infinity;
      return Infinity;
    }
    const readyAt = this.animation || this.requestedAt < this.animationReadyAt
      ? Math.max(this.animationReadyAt, this.requestedAt + PHASE_SETTLE_MS)
      : this.animationReadyAt;
    if (now < readyAt) return readyAt;
    const terminalHandoff = this.animation?.status === 'working' && next.status === 'running'
      && this.completedRun(next, now)?.terminalInput;
    if (this.animation && !terminalHandoff) {
      // Let the outgoing prop fade before the latest requested pose takes over.
      this.setAnimation(undefined, now);
      return this.animationReadyAt;
    }
    this.setAnimation(next, now);
    return Infinity;
  }

  private refresh(): void {
    window.clearTimeout(this.timer);
    const now = performance.now();
    this.reactions = this.reactions.filter((row) => row.expiresAt > now);
    const active = this.enabled && !this.privacy;
    const visible = active ? this.reactions : [];
    this.target.setCompanionBusy(active && (this.codexRunning || visible.some(isAnimated)));
    const latest = visible[0];
    const animated = this.animation ?? this.requestedAnimation;
    const unrelatedCompletion = this.sweat && latest?.status === 'done' && animated?.sessionKey !== undefined
      && (latest.sessionKey !== animated.sessionKey || latest.source !== animated.source);
    const resumeAt = this.lastInputAt + PAUSE_AFTER_INPUT_MS;
    if (this.editPreview && now >= this.editPreview.expiresAt) {
      this.editPreview = undefined;
    }
    if (this.dizzyUntil !== undefined && now >= this.dizzyUntil) {
      this.dizzyUntil = undefined;
      this.target.setCompanionDizzy(null);
    }
    if (latest?.status === 'done' && !unrelatedCompletion) {
      this.recentVisiblePhases = [];
      this.clearSweat();
    }
    if (this.sweat && !this.pendingDizzy && now >= Math.min(this.sweat.deadline, this.sweat.gapDeadline)) {
      this.clearSweat();
    }
    if (active) this.advanceResults(now, resumeAt);
    if (!this.result && !this.editPreview && active && now >= resumeAt && this.pendingDizzy) {
      this.clearSweat();
      this.completedWriting = undefined;
      this.dizzyUntil = now + DIZZY_DURATION_MS;
      this.dizzyReadyAt = now + DIZZY_COOLDOWN_MS;
      this.target.clearCompanionKeys();
      this.setAnimation(undefined, now);
      this.target.setCompanionDizzy(now);
    }
    const reactionUntil = this.result?.event.kind === 'error' && this.result.startedAt !== undefined
      ? this.resultEnd(this.result) : this.dizzyUntil;
    // The result can remain in the snapshot long after its animation has ended.
    const latestIsResult = latest?.status === 'done' || latest?.status === 'error';
    const primary = unrelatedCompletion || (latestIsResult && !this.result) ? visible.find(isAnimated) : latest;
    const edit = now >= resumeAt && reactionUntil === undefined ? this.editPreview : undefined;
    const next = edit?.reaction ?? (isAnimated(primary) ? primary : undefined);
    const animationAt = reactionUntil ?? this.advanceAnimation(next, now);
    if (!next && !this.animation) {
      this.recentVisiblePhases = [];
      if (this.sweat) {
        this.clearSweat();
        if (active) this.advanceResults(now, resumeAt);
      }
    }
    const strokes = this.animation?.status === 'working' && this.writingVariant
      ? COMPANION_WRITING[this.writingVariant].strokes : undefined;
    if (edit && strokes && this.animation?.revision === edit.reaction.revision && !edit.started) {
      edit.started = true;
      const remaining = strokes.slice(this.keyIndex);
      edit.expiresAt = now + 175 + EDIT_PREVIEW_HOLD_MS + remaining.reduce(
        (total, stroke, index) => total + writingGap(this.keyIndex + index, stroke), 0,
      );
    }
    if (this.live) {
      const label = visible.map((row) => `${row.source} · ${t(`companion.${row.status}`)}`).join(', ');
      if (this.live.textContent !== label) this.live.textContent = label;
      if (visible.length) this.live.dataset.phase = visible[0].status;
      else delete this.live.dataset.phase;
    }
    if (!visible.length && !this.editPreview && reactionUntil === undefined && !this.animation
        && !this.result && !this.results.length) return;
    if (this.pendingEnter !== null && this.animation?.revision === this.pendingEnter
        && now - this.lastInputAt >= PAUSE_AFTER_INPUT_MS) {
      this.pendingEnter = null;
      this.target.playCompanionKey(0x0d, true);
    }
    let refreshAt = Math.min(animationAt, ...visible.map((row) => row.expiresAt));
    if (this.result) refreshAt = Math.min(refreshAt, this.resultEnd(this.result));
    if (this.results.length) {
      refreshAt = Math.min(refreshAt, ...this.results.map((event) => event.deadline));
      if (resumeAt > now) refreshAt = Math.min(refreshAt, resumeAt);
    }
    if (this.sweat && !this.pendingDizzy) refreshAt = Math.min(refreshAt, this.sweat.deadline, this.sweat.gapDeadline);
    if (strokes && this.keyIndex < strokes.length) {
      this.nextTapAt ??= now + 175;
      if (now >= this.nextTapAt && now >= resumeAt) {
        this.tapWritingKey(strokes, edit, now);
      }
      if (this.nextTapAt !== null) refreshAt = Math.min(refreshAt, Math.max(this.nextTapAt, resumeAt));
    }
    if (this.editPreview) {
      refreshAt = Math.min(refreshAt, this.editPreview.expiresAt);
      if (resumeAt > now) refreshAt = Math.min(refreshAt, resumeAt);
    }
    if (Number.isFinite(refreshAt)) this.timer = window.setTimeout(() => this.refresh(), refreshAt - now);
  }

  private tapWritingKey(strokes: readonly WritingStroke[], edit: EditPreview | undefined, now: number): void {
    const step = this.keyIndex;
    const stroke = strokes[step];
    const { vk, shift } = stroke;
    if (!this.target.playCompanionKey(vk, false, shift)) {
      this.nextTapAt = now + 175;
      return;
    }
    this.keyIndex++;
    const finished = this.keyIndex === strokes.length;
    if (finished && edit?.started) edit.expiresAt = now + EDIT_PREVIEW_HOLD_MS;
    this.nextTapAt = finished ? null : now + writingGap(step, stroke);
  }

  private playSignal(notes: readonly number[], now: number): void {
    try {
      const Audio = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Audio) return;
      const context = this.audio ??= new Audio();
      this.lastSignalAt = now;
      void context.resume().then(() => {
        if (!this.enabled || !this.sound || this.privacy || performance.now() - now > 1000) return;
        notes.forEach((frequency, index) => {
          const start = context.currentTime + index * 0.08;
          const note = context.createOscillator();
          const gain = context.createGain();
          note.frequency.value = frequency;
          gain.gain.setValueAtTime(0.001, start);
          gain.gain.exponentialRampToValueAtTime(0.06, start + 0.018);
          gain.gain.exponentialRampToValueAtTime(0.001, start + 0.16);
          note.connect(gain).connect(context.destination);
          note.start(start);
          note.stop(start + 0.18);
        });
      }).catch(() => {});
    } catch {
      // An unavailable sound device must not affect the animation.
    }
  }
}
