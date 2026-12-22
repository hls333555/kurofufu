import type { UpdateFrame } from './updateMotion';
import type { QuotaContext, QuotaPose } from './quotaMotion';
import {
  AVATAR_BLINK_MS, AVATAR_EDGE_PROTECTED_KEYS, AVATAR_GAZE_HOLD_MS, AVATAR_MOUSE_HOLD_MS, AVATAR_TAIL_HOLD_MS,
  AVATAR_TAIL_RETURN_MS, AVATAR_TAIL_TRAVEL_MS, AVATAR_TYPING_HOLD_MS, avatarGazeBlend,
  avatarPunctuationFlourish, avatarWagRate, DesktopAvatarBody, DesktopAvatarExpression,
} from './desktopAvatar';
import type { CompanionRun, WritingVariant } from './companionWriting';
import type { CompanionReadingKind } from './agentCompanion';

export const FUFU_ID = 'miku-fufu';
export const FUFU_IDLE_FRAME_MS = 1000 / 30;
export const FUFU_ACCENT = '#59c6c1';
export const FUFU_ACCENT_SIDE = '#288681';
export const FUFU_ART_UNITS = 129;
export const FUFU_STAR_MOUTH_OPEN = 1.65;
export const FUFU_PALM_SCALE = 1.31;
export const FUFU_PALM_COLOR = '#fbe4de';
export const FUFU_SLEEVE = { shoulder: 8.6, middle: 12.8, cuff: 15.4 };

export function fufuSleeveHalfWidth(t: number): number {
  const start = 1 - t;
  const { shoulder, middle, cuff } = FUFU_SLEEVE;
  return start * start * shoulder + 2 * start * t * middle + t * t * cuff;
}

export const FUFU_MOUSE_BUTTONS = ['left', 'right', 'middle'] as const;
export type FufuButton = typeof FUFU_MOUSE_BUTTONS[number];
export type FufuLimb = 'left' | 'right' | 'leftPonytail' | 'rightPonytail';
const LIMBS: readonly FufuLimb[] = ['left', 'right', 'leftPonytail', 'rightPonytail'];
type Tap = { vk: number; id: string; bias: number; at: number; heldAt: number; approachAt: number; up: number; travel: number };
type Point = { x: number; y: number };
type CursorTarget = Point & { movedAt: number };
const GRUMPY_DURATION_MS = 2370;
const PET_RELEASE_MS = 420;
const MASH_WINDOW_MS = 450;
const MASH_KEY_COUNT = 10;
const MASH_RESET_MS = 950;

export interface FufuTapPose {
  id: string;
  bias: number;
  reach: number;
  lift: number;
  sway: number;
  retreat: number;
  impactAt: number;
  flex: number;
}

export interface FufuPose {
  update?: UpdateFrame;
  quota?: QuotaPose;
  now: number;
  left: FufuTapPose | null;
  right: FufuTapPose | null;
  leftPonytail: FufuTapPose | null;
  rightPonytail: FufuTapPose | null;
  lookKey: string | null;
  lookPointer: Point | null;
  mouseReach: number;
  mouseHeld: boolean;
  handSway: number;
  mouseClickWeights: readonly number[];
  shift: number;
  tilt: number;
  bob: number;
  leftWag: number;
  rightWag: number;
  cover: number;
  sleep: number;
  annoyed: number;
  startled: number;
  starEyes: number;
  eyeClose: number;
  eyeSmile: number;
  smile: number;
  mouthOpen: number;
  blush: number;
  happy: boolean;
  petRelease?: number;
  celebrating: boolean;
  bobAmount: number;
  reading?: { reach: number; scan: number; kind: CompanionReadingKind };
  writing?: { source: string; count: number; opacity: number; reviewing: boolean; variant: WritingVariant };
  running?: CompanionRun & { elapsed: number; opacity: number };
  sweat?: { strength: number; dropOpacity: number; dropTravel: number; focus: number };
  dizzy?: { elapsed: number; eyeRotation: number; strength: number; expression: number; brace: number; sway: number; nod: number };
  completionLight?: number;
  errorTrouble?: number;
  errorFace?: number;
  errorElapsedMs?: number;
  errorLean?: number;
}

const blend = (from: number, to: number, speed: number, dt: number) => to + (from - to) * Math.exp(-speed * dt);
interface MotionFrame extends FufuPose {
  typing: boolean;
  usingInput: boolean;
  expressionCover: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const ease = (v: number) => {
  const t = clamp(v, 0, 1);
  return t * t * (3 - 2 * t);
};

function tapPose(tap: Tap | undefined, now: number, hair: boolean): FufuTapPose | null {
  if (!tap) return null;
  const travel = tap.travel;
  const impactAt = tap.approachAt + travel;
  const letGo = Math.max(tap.up, tap.approachAt + (hair ? AVATAR_TAIL_HOLD_MS : 380));
  const retreat = ease((now - letGo) / (hair ? AVATAR_TAIL_RETURN_MS + 55 : 180));
  if (retreat >= 1) return null;
  const progress = clamp((now - tap.approachAt) / travel, 0, 1);
  const approach = ease(progress);
  const sinceImpact = now - impactAt;
  const flex = sinceImpact < 0
    ? Math.sin(progress * Math.PI) * -0.88
    : Math.sin(sinceImpact * 0.030) * Math.exp(-sinceImpact / 145) * 0.54;
  return {
    id: tap.id,
    bias: tap.bias,
    reach: approach * (1 - retreat),
    lift: Math.sin(approach * Math.PI),
    sway: Math.sin(approach * Math.PI) - Math.sin(retreat * Math.PI * 2) * (1 - retreat) * 0.62,
    retreat,
    impactAt,
    flex: flex * (1 - retreat),
  };
}

export class FufuMotion {
  private readonly taps: Record<FufuLimb, Map<number, Tap>> = {
    left: new Map(), right: new Map(), leftPonytail: new Map(), rightPonytail: new Map(),
  };
  private readonly latest: Partial<Record<FufuLimb, Tap>> = {};
  private readonly heldContacts = new Set<string>();
  private readonly buttons = new Map<FufuButton, number>();
  private lastClick: { button: FufuButton; at: number } | null = null;
  private lastMouseMove = -Infinity;
  private mouseReach = 0;
  private readonly mouseClickWeights = [0, 0, 0];
  private handFollow = 0;
  private handFollowSpeed = 0;
  private heldMouseX: number | null = null;
  private leftClearance = 1;
  private rightClearance = 1;
  private lastLookAt = -Infinity;
  private lastPrivacyKey = -Infinity;
  private readonly expression = new DesktopAvatarExpression();
  private readonly body = new DesktopAvatarBody();
  private cover = 0;
  private smile = 0;
  private eyeSmile = 0;
  private wagPhase = 0;
  private wagSpeed = 0.0042;
  private happyWag = 0;
  private lastLowPetAt = -Infinity;
  private lastQuotaLidAt = -Infinity;
  private lowPet = 0;

  public get transitioningLowPet(): boolean {
    return this.lowPet > 0 && this.lowPet < 1;
  }
  private readonly hairFlex = [0, 0];
  private mouthOpen = 0;
  private mouseX = 0.5;
  private lastKeyAt = -Infinity;
  private privacy = false;
  private grumpy: {
    at: number; kind: 'wake' | 'typing'; lastFrame: number; phase: number; scale?: number;
  } | null = null;
  private lastMashAt = -Infinity;

  public clearKeys(): void {
    for (const limb of LIMBS) {
      this.taps[limb].clear();
      delete this.latest[limb];
    }
    this.expression.clearKeys();
    this.lastMashAt = -Infinity;
    this.heldContacts.clear();
    this.lastLookAt = -Infinity;
    this.lastKeyAt = -Infinity;
    this.leftClearance = this.rightClearance = 1;
  }

  public setPrivacy(active: boolean): void {
    if (this.privacy === active) return;
    this.privacy = active;
    if (active) {
      this.lastLowPetAt = -Infinity;
      this.lastQuotaLidAt = -Infinity;
      this.lowPet = 0;
      this.clearGrumpy();
      this.clearKeys();
      this.buttons.clear();
      this.lastClick = null;
      this.lastMouseMove = -Infinity;
    }
  }

  public showGrumpy(now: number, kind: 'wake' | 'typing'): void {
    if (this.privacy || this.isGrumpy(now)) return;
    this.grumpy = { at: now, kind, lastFrame: now, phase: 0 };
  }

  public isGrumpy(now: number): boolean {
    return this.grumpy !== null && now - this.grumpy.at < GRUMPY_DURATION_MS;
  }

  public clearGrumpy(): void {
    this.grumpy = null;
  }

  public privacyTyping(now: number): void {
    this.lastPrivacyKey = now;
    this.body.privacyTyping();
  }

  public mouseMove(now: number, nx: number): void {
    if (this.privacy) return;
    this.lastMouseMove = now;
    this.mouseX = nx;
  }

  public mouseDown(button: FufuButton, now: number): void {
    if (this.privacy) return;
    if (this.buttons.size === 0) this.heldMouseX = this.mouseX;
    this.buttons.set(button, now);
    this.lastClick = { button, at: now };
    this.lastMouseMove = now;
  }

  public mouseUp(button: FufuButton): void {
    this.buttons.delete(button);
  }

  public scroll(now: number): void {
    if (this.privacy) return;
    this.lastClick = { button: 'middle', at: now };
    this.lastMouseMove = now;
  }

  public holdsKey(id: string): boolean {
    for (const taps of Object.values(this.taps)) {
      for (const tap of taps.values()) if (tap.id === id) return true;
    }
    return false;
  }

  public get hasHeldInput(): boolean {
    return this.buttons.size > 0 || LIMBS.some((limb) => this.taps[limb].size > 0);
  }

  public contactKeys(pose: FufuPose): Set<string> {
    if (this.privacy || pose.cover > 0.001) return new Set();
    const touching = [pose.leftPonytail, pose.rightPonytail];
    if (!pose.happy) touching.push(pose.mouseReach === 0 ? pose.left : null, pose.right);
    const contacts = new Set(this.heldContacts);
    for (const tap of touching) {
      if (tap?.reach !== 1) continue;
      contacts.add(tap.id);
      if (this.holdsKey(tap.id)) this.heldContacts.add(tap.id);
    }
    return contacts;
  }

  public keyDown(vk: number, id: string, bias: number, now: number, mode: string, custom: ReadonlySet<string>, is108: boolean): FufuLimb {
    const mouse = this.buttons.size > 0 || now - this.lastMouseMove < AVATAR_MOUSE_HOLD_MS;
    const left = this.taps.left.size;
    const right = this.taps.right.size;
    const anotherLimbBusy = (mouse && (right > 0 || now - (this.latest.right?.at ?? -Infinity) < 135))
      || (left > 0 && right > 0) || left + right >= 2;
    const punctuation = avatarPunctuationFlourish(id, this.expression.typingEnergy,
      now - this.lastKeyAt, this.expression.recentKeyCount(now) > 0);
    const useHair = mode === 'custom' ? custom.has(id)
      : mode === 'edge' ? Math.abs(bias) >= (is108 ? 0.44 : 0.68) && !AVATAR_EDGE_PROTECTED_KEYS.has(id)
      : mode === 'smart' && (anotherLimbBusy || punctuation);
    const limb = useHair ? (bias < 0 ? 'leftPonytail' : 'rightPonytail') : mouse || bias >= -0.014 ? 'right' : 'left';
    this.strike(limb, vk, id, bias, now);
    const otherHair = bias < 0 ? 'rightPonytail' : 'leftPonytail';
    const pairedHair = useHair && (this.taps[otherHair].size > 0 || now - (this.latest[otherHair]?.at ?? -Infinity) < 120);
    this.body.type(clamp(bias / 0.92, -1, 1), is108, mouse, useHair, pairedHair);
    this.expression.keyDown(now);
    if (this.expression.recentKeyCount(now, MASH_WINDOW_MS) >= MASH_KEY_COUNT) {
      if (now - this.lastMashAt >= MASH_RESET_MS) this.showGrumpy(now, 'typing');
      this.lastMashAt = now;
    }
    return limb;
  }

  public previewHair(id: string, bias: number, now: number): void {
    if (this.privacy) return;
    this.strike(bias < 0 ? 'leftPonytail' : 'rightPonytail', -1, id, bias, now);
    this.body.preview(clamp(bias / 0.92, -1, 1));
    this.keyUp(-1, now + 170);
  }

  public companionTap(id: string, bias: number, now: number, leftHand: boolean, is108: boolean,
    shift?: { id: string; bias: number }): void {
    if (this.privacy) return;
    const limb = leftHand || bias < 0 ? 'left' : 'right';
    if (shift) this.strike(limb === 'left' ? 'right' : 'left', -2, shift.id, shift.bias, now - 24);
    this.strike(limb, -2, id, bias, now);
    this.body.type(clamp(bias / 0.92, -1, 1), is108, false, false);
    this.keyUp(-2, now + 105);
  }

  public clearCompanionTaps(): void {
    let cleared = false;
    for (const limb of LIMBS) {
      if (this.latest[limb]?.vk === -2) {
        delete this.latest[limb];
        cleared = true;
      }
    }
    if (cleared) this.lastLookAt = -Infinity;
  }

  private strike(limb: FufuLimb, vk: number, id: string, bias: number, now: number): void {
    const previous = this.latest[limb];
    const chaining = previous && now - previous.at < 310;
    const hairTravel = chaining ? 30 + Math.min(38, Math.abs(bias - previous.bias) * 60) : 76;
    const travel = limb === 'leftPonytail' || limb === 'rightPonytail'
      ? AVATAR_TAIL_TRAVEL_MS + hairTravel : (chaining ? 50 : 72);
    const tap: Tap = { vk, id, bias, at: now, heldAt: now, approachAt: now, up: Infinity, travel };
    this.taps[limb].set(vk, tap);
    this.latest[limb] = tap;
    this.lastLookAt = now;
    this.lastKeyAt = now;
  }

  public keyUp(vk: number, now: number): void {
    for (const limb of LIMBS) {
      const tap = this.taps[limb].get(vk);
      if (!tap) continue;
      tap.up = now;
      this.taps[limb].delete(vk);
      if (!this.holdsKey(tap.id)) this.heldContacts.delete(tap.id);
    }
  }

  public keyRepeat(vk: number, now: number): void {
    for (const limb of LIMBS) {
      const tap = this.taps[limb].get(vk);
      if (tap) tap.heldAt = now;
    }
  }

  public releaseStaleKeys(now: number, timeoutMs: number): void {
    for (const limb of LIMBS) {
      for (const [vk, tap] of this.taps[limb]) {
        if (now - tap.heldAt > timeoutMs) this.keyUp(vk, now);
      }
    }
  }

  public update(
    dt: number, now: number, petEnergy: number, heldMouse: ReadonlySet<FufuButton>, is108 = false, cursor?: CursorTarget,
    sleep = 0, starEyes = 0, tailWagRateScale = 1, quota?: QuotaContext,
  ): FufuPose {
    const pose = this.beginFrame(dt, now, petEnergy, heldMouse, is108, cursor, sleep, starEyes, quota?.motion.isLow);
    return this.finishFrame(pose, dt, tailWagRateScale, quota);
  }

  // The desktop fills in the reactions that actually made it onto this frame
  // before we blend in the low-quota expression and advance the ponytails.
  public beginFrame(
    dt: number, now: number, petEnergy: number, heldMouse: ReadonlySet<FufuButton>, is108: boolean,
    cursor: CursorTarget | undefined, sleep: number, starEyes: number, lowQuota = false,
  ): MotionFrame {
    const pet = !this.privacy && petEnergy > 0.25;
    if (pet || (this.grumpy && now - this.grumpy.at >= GRUMPY_DURATION_MS)) this.clearGrumpy();
    const grumpy = this.grumpy;
    const sinceGrumpy = grumpy ? now - grumpy.at : Infinity;
    const fromWake = grumpy?.kind === 'wake';
    const grumpyFade = 1 - ease((sinceGrumpy - 1770) / 600);
    const startled = fromWake ? ease(sinceGrumpy / 105) * (1 - ease((sinceGrumpy - 180) / 240)) : 0;
    const annoyed = ease((sinceGrumpy - (fromWake ? 240 : 60)) / 270) * grumpyFade;
    const wakeEyeClose = fromWake ? 0.5 * grumpyFade : 0;
    this.expression.update(dt, now, pet, this.privacy, lowQuota);
    for (const button of this.buttons.keys()) {
      if (!heldMouse.has(button)) this.buttons.delete(button);
    }
    const click = this.lastClick;
    let button: FufuButton | null = null;
    let clickAt = -Infinity;
    for (const [candidate, at] of this.buttons) {
      if (at >= clickAt) {
        clickAt = at;
        button = candidate;
      }
    }
    if (click && now - click.at < 155 && click.at >= clickAt) button = click.button;
    for (const [i, candidate] of FUFU_MOUSE_BUTTONS.entries()) {
      const goal = candidate === button ? 1 : 0;
      const weight = blend(this.mouseClickWeights[i], goal, 36, dt);
      this.mouseClickWeights[i] = Math.abs(weight - goal) < 0.008 ? goal : weight;
    }
    const mouse = !this.privacy && !pet && (button !== null || now - this.lastMouseMove < AVATAR_MOUSE_HOLD_MS);
    const mouseHeld = mouse && this.buttons.size > 0;
    this.heldMouseX = mouseHeld ? this.heldMouseX ?? this.mouseX : null;
    this.mouseReach = clamp(this.mouseReach + dt * (mouse ? 16 : -9), 0, 1);
    const mouseReach = ease(this.mouseReach);
    this.handFollowSpeed += ((mouseReach - this.handFollow) * 270 - this.handFollowSpeed * 17) * dt;
    this.handFollow += this.handFollowSpeed * dt;
    const byLimb = (limb: FufuLimb) => {
      const hair = limb === 'leftPonytail' || limb === 'rightPonytail';
      const latest = this.latest[limb];
      const pose = tapPose(latest, now, hair);
      if (pose && (latest?.up === Infinity || now < pose.impactAt + 125)) return pose;
      const held = [...this.taps[limb].values()].at(-1);
      if (!held) return pose;
      held.approachAt = now;
      held.travel = hair ? AVATAR_TAIL_TRAVEL_MS + 30 : 50;
      this.latest[limb] = held;
      return tapPose(held, now, hair);
    };
    const leftTap = byLimb('left');
    const rightTap = byLimb('right');
    const leftPonytailTap = byLimb('leftPonytail');
    const rightPonytailTap = byLimb('rightPonytail');
    // Each strand approaches from its own side of the board.
    const laneGap = is108 ? 0.23 : 0.32;
    const conflicts = (tap: FufuTapPose | null, hair: FufuTapPose | null, side: number) =>
      tap !== null && hair !== null && hair.retreat < 0.83 && (hair.bias - tap.bias) * side < laneGap;
    const clearLeft = !mouse && (conflicts(leftTap, leftPonytailTap, -1) || conflicts(leftTap, rightPonytailTap, 1));
    const clearRight = conflicts(rightTap, leftPonytailTap, -1) || conflicts(rightTap, rightPonytailTap, 1);
    const clearance = (value: number, clear: boolean) => clamp(value + dt * (clear ? -12 : 9), 0, 1);
    this.leftClearance = clearance(this.leftClearance, clearLeft);
    this.rightClearance = clearance(this.rightClearance, clearRight);
    const scaleTap = (tap: FufuTapPose | null, amount: number) => !tap || amount === 1
      ? tap : { ...tap, reach: tap.reach * amount, lift: tap.lift * amount, sway: tap.sway * amount };
    const left = scaleTap(leftTap, this.leftClearance);
    const right = scaleTap(rightTap, this.rightClearance);
    const clearStrand = (tap: FufuTapPose | null, side: -1 | 1, index: number) => {
      const occupied = Math.max(
        !mouse && conflicts(left, tap, side) ? left?.reach ?? 0 : 0,
        conflicts(right, tap, side) ? right?.reach ?? 0 : 0,
      );
      const strand = scaleTap(tap, ease(1 - occupied / 0.34));
      this.hairFlex[index] = blend(this.hairFlex[index], strand ? strand.flex * strand.reach * 0.48 : 0, 20, dt);
      return strand && { ...strand, flex: this.hairFlex[index] };
    };
    const leftPonytail = clearStrand(leftPonytailTap, -1, 0);
    const rightPonytail = clearStrand(rightPonytailTap, 1, 1);
    const newest = LIMBS.map((limb) => this.latest[limb])
      .reduce<Tap | undefined>((best, tap) => tap && (!best || tap.at > best.at) ? tap : best, undefined);
    const heldTap = [left, right, leftPonytail, rightPonytail].filter((tap): tap is FufuTapPose => tap !== null && tap.reach > 0.99)
      .sort((a, b) => b.impactAt - a.impactAt)[0];
    const key = now - this.lastLookAt < AVATAR_GAZE_HOLD_MS ? newest?.id ?? null : heldTap?.id ?? null;
    const canLook = !this.privacy && !pet && !fromWake && sleep < 0.5;
    const keyAt = key ? this.lastLookAt : -Infinity;
    // The stroke that made Fufu close her eyes is not a new gaze target.
    const lookPointer = canLook && cursor && now - cursor.movedAt < AVATAR_GAZE_HOLD_MS
      && cursor.movedAt > keyAt && (!lowQuota || cursor.movedAt > this.lastLowPetAt) ? cursor : null;
    const typing = now - this.lastKeyAt < AVATAR_TYPING_HOLD_MS || left !== null || right !== null || leftPonytail !== null || rightPonytail !== null;
    this.body.update(dt, now, is108, typing, mouse, this.heldMouseX ?? this.mouseX, this.privacy, this.lastPrivacyKey);
    this.cover = blend(this.cover, this.privacy ? 1 : 0, 26, dt);
    const mood = this.expression.mood;
    const delight = pet || mood === 2;
    if (!lowQuota) this.lastLowPetAt = -Infinity;
    else if (pet) this.lastLowPetAt = now;
    // One reversible phase keeps the head, mouth and opening lids together.
    // The arms settle a little earlier, without holding off real input.
    const returning = lowQuota && !pet && this.lowPet > 0;
    this.lowPet = lowQuota && !this.privacy ? clamp(this.lowPet + dt * (pet ? 1 / .14 : -1000 / PET_RELEASE_MS), 0, 1) : 0;
    const petRelease = returning ? 1 - ease((1 - this.lowPet) * PET_RELEASE_MS / 340) : 0;
    if (returning) {
      this.eyeSmile = ease(this.lowPet);
      this.smile = this.eyeSmile;
      this.mouthOpen = .9 * this.smile;
    } else {
      this.smile = blend(this.smile, this.privacy ? 0 : delight ? 1 : mood === 1 ? 0.34 : 0, 9, dt);
      this.eyeSmile = blend(this.eyeSmile, !this.privacy && (pet || mood > 0) ? 1 : 0, 14, dt);
      this.mouthOpen = blend(this.mouthOpen, delight && !this.privacy ? 0.9 : 0, 13, dt);
    }
    const blink = mood === 0 && now < this.expression.blinkUntil
      ? Math.sin(Math.PI * (this.expression.blinkUntil - now) / AVATAR_BLINK_MS) : 0;
    const awake = 1 - sleep;
    const regularMouthOpen = this.mouthOpen * awake * (fromWake ? 1 - grumpyFade : 1);
    const breathing = this.body.breath(now) * awake + Math.sin(now * 0.0017) * 1.8 * sleep;
    return {
      now, left, right, leftPonytail, rightPonytail, typing, usingInput: mouse || this.hasHeldInput,
      expressionCover: Math.max(pet ? 1 : returning ? this.lowPet : this.eyeSmile, fromWake ? grumpyFade : annoyed, starEyes),
      lookKey: canLook && !lookPointer ? key : null, lookPointer, mouseHeld, mouseReach,
      mouseClickWeights: this.mouseClickWeights.slice(),
      handSway: clamp(mouseReach - this.handFollow, -0.55, 0.55) * 0.52,
      shift: this.body.shift / FUFU_ART_UNITS, tilt: this.body.tilt, bob: breathing / FUFU_ART_UNITS,
      bobAmount: this.body.bob,
      leftWag: 0, rightWag: 0,
      cover: this.cover, sleep, annoyed, startled, starEyes,
      eyeClose: this.privacy ? 1 : Math.max(sleep, wakeEyeClose, blink, this.eyeSmile, this.smile * 0.19) * (1 - starEyes),
      eyeSmile: this.privacy ? 0 : this.eyeSmile * awake,
      smile: this.privacy ? 0 : this.smile * awake,
      mouthOpen: this.privacy ? 0 : regularMouthOpen + (FUFU_STAR_MOUTH_OPEN - regularMouthOpen) * starEyes,
      blush: this.expression.blush, happy: pet, petRelease, celebrating: delight && !grumpy && !this.privacy && sleep < 0.1,
    };
  }

  public finishFrame(pose: MotionFrame, dt: number, tailWagRateScale: number, quota?: QuotaContext): FufuPose {
    const { now, sleep, happy: pet, typing, annoyed, leftPonytail, rightPonytail } = pose;
    const awake = 1 - sleep;
    const lowQuota = quota?.motion.isLow ?? false;
    const q = this.privacy ? undefined : quota?.motion.frame(now, quota, sleep, pose.expressionCover, pose.usingInput,
      Math.max(pose.completionLight ?? 0, pose.errorFace ?? 0, pose.sweat?.strength ?? 0,
        pose.dizzy?.expression ?? 0, pose.update?.exclusive ? 1 : 0));
    // A refill borrows the happy wag without changing mood, petting, or key contact.
    const rebound = q?.rebound ?? 0;
    const lowHair = (q?.hair ?? 0) * (1 - rebound);
    this.happyWag = blend(this.happyWag, Math.max(Number(pet), rebound), 7, dt);
    const regularRate = avatarWagRate(false, this.expression.heat, typing && !lowQuota);
    const happyRate = avatarWagRate(true, this.expression.heat, typing) * 0.78;
    const wagRate = pet ? happyRate : regularRate + (happyRate - regularRate) * rebound;
    this.wagSpeed = blend(this.wagSpeed, wagRate * (1 - .55 * lowHair) * awake * tailWagRateScale + 0.0017 * sleep, 5, dt);
    this.wagPhase = (this.wagPhase + this.wagSpeed * dt * 1000) % (Math.PI * 2);
    const leftWagAmplitude = 0.075 - this.happyWag * 0.009;
    const rightWagAmplitude = (0.095 + this.expression.heat * 0.048) * (1 - this.happyWag) + 0.075 * this.happyWag;
    const wagAmount = (1 - 0.79 * sleep) * (1 - .60 * lowHair);
    const grumpy = this.grumpy;
    if (grumpy) {
      // Integrate the rate so a quota change mid-shake never rewinds the tails.
      const scale = lowQuota && grumpy.kind === 'typing' ? .5 : 1;
      grumpy.scale = blend(grumpy.scale ?? scale, scale, 12, dt);
      grumpy.phase += (now - grumpy.lastFrame) * .024 * grumpy.scale;
      grumpy.lastFrame = now;
    }
    const wag = (amplitude: number, phase: number, tap: FufuTapPose | null) => {
      const resting = Math.sin(this.wagPhase + phase) * amplitude * wagAmount;
      if (!grumpy || annoyed === 0) return resting;
      const shake = Math.sin(grumpy.phase + phase) * .16 * (grumpy.scale ?? 1);
      const strength = annoyed * (1 - ease(tap?.reach ?? 0));
      return resting + (shake - resting) * strength;
    };
    pose.leftWag = wag(leftWagAmplitude, 1.5, leftPonytail);
    pose.rightWag = wag(rightWagAmplitude, 0, rightPonytail);
    if (q) {
      pose.quota = q;
      if (lowQuota && grumpy?.kind === 'typing') q.mashLid = annoyed;
      if (this.lowPet && !q.transition && !sleep && !annoyed && !pose.startled && !pose.starEyes
          && !pose.dizzy && !pose.sweat && !pose.completionLight && !pose.errorTrouble) {
        q.petLid = this.lowPet;
      }
      // Don't reveal a blink that started behind an animated eyelid.
      if (q.petLid || q.mashLid) {
        this.lastQuotaLidAt = now;
        this.expression.blinkUntil = 0;
      }
      if (q.eyes && !q.transition) q.eyes *= ease((now - this.lastQuotaLidAt) / 600);
      pose.eyeClose = Math.max(pose.eyeClose, q.eyes);
      pose.eyeSmile = Math.max(pose.eyeSmile, q.cheer);
      pose.smile = Math.max(pose.smile, q.cheer);
      pose.mouthOpen = Math.max(pose.mouthOpen, q.cheer * .95);
      pose.tilt += q.droop * (.015 + .008 * Math.sin(now * .0022)) + .032 * q.rise;
      pose.bob = pose.bob * (1 - .35 * q.droop) + q.droop * .027 + q.drop * .022
        - q.surprise * .009 - q.rise * .052 + q.brace * .022 + q.sigh * .024;
    }
    return pose;
  }
}

/** Keep an already-extended limb on its current path when a new input arrives. */
export class FufuContactTrack<P> {
  private impact = -Infinity;
  private id = '';
  private retreating = false;
  private previous: P | null = null;
  private origin: P | null = null;
  private previousReach = 0;
  private originReach = 0;

  public approach(tap: FufuTapPose | null, rest: P, target: P | null) {
    if (!tap || !target) {
      this.impact = -Infinity;
      return { origin: rest, goal: rest, amount: 0, curve: 0 };
    }
    const retreating = tap.retreat > 0;
    if (tap.impactAt !== this.impact || tap.id !== this.id || retreating !== this.retreating) {
      this.impact = tap.impactAt;
      this.id = tap.id;
      this.retreating = retreating;
      this.origin = this.previous ?? rest;
      this.originReach = this.previousReach;
    }
    return retreating
      ? { origin: this.origin ?? rest, goal: rest, amount: tap.retreat, curve: this.originReach * (1 - tap.retreat) }
      : { origin: this.origin ?? rest, goal: target, amount: tap.reach, curve: this.originReach + (1 - this.originReach) * tap.reach };
  }

  public record(point: P, reach: number): void {
    this.previous = point;
    this.previousReach = reach;
  }
}

export class FufuEyeTracking {
  public readonly offset = { x: 0, y: 0 };

  public update(dt: number, target: Point | null, restY = 0, animatedRest = false): void {
    const x = target ? Math.tanh(target.x / 92) : 0;
    const y = target ? Math.tanh(target.y / 116) : 0;
    const diagonal = Math.sqrt(1 + 0.36 * x * x * y * y);
    const step = avatarGazeBlend(dt, target !== null);
    this.offset.x += (0.32 * x / diagonal - this.offset.x) * step;
    const goalY = target ? (y > 0 ? 0.245 : 0.22) * y / diagonal : restY;
    // A moving resting pose already has its own easing. Filtering it again
    // leaves the pupil moving after the head has stopped.
    if (!target && animatedRest) this.offset.y = restY;
    else this.offset.y += (goalY - this.offset.y) * step;
  }
}

/** Move the shoulder line toward an extended hand. The control itself keeps its exact contact. */
export function fufuReachOffset(reaches: ReadonlyArray<{ x: number; y: number; weight: number }>, comfort: number): Point {
  let x = 0;
  let y = 0;
  let weights = 0;
  for (const reach of reaches) {
    const distance = Math.hypot(reach.x, reach.y);
    if (distance <= comfort || reach.weight <= 0) continue;
    const excess = (distance - comfort) / distance * reach.weight;
    x += reach.x * excess;
    y += reach.y * excess;
    weights += reach.weight;
  }
  const total = Math.max(1, weights);
  return { x: clamp(x / total, -0.47, 0.47), y: clamp(y / total, 0, 0.23) };
}
