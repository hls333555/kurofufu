export const AVATAR_MOUSE_HOLD_MS = 900;
export const AVATAR_GAZE_HOLD_MS = 950;
export const AVATAR_TYPING_HOLD_MS = 550;
export const AVATAR_TAIL_TRAVEL_MS = 65;
export const AVATAR_TAIL_HOLD_MS = 260;
export const AVATAR_TAIL_RETURN_MS = 220;
export const AVATAR_BLINK_MS = 135;
export const AVATAR_EDGE_PROTECTED_KEYS = new Set(['q', 'w', 'e', 'a', 's', 'd', 'z', 'x', 'c', 'space']);

export function avatarPunctuationFlourish(id: string, typingEnergy: number, sinceLastKey: number, hadRecentKey: boolean): boolean {
  return (id === 'enter' || id === 'np_ent') && (typingEnergy > 0.24 || (sinceLastKey < 450 && hadRecentKey));
}

export class DesktopAvatarExpression {
  private readonly keys: number[] = [];
  private moodKeyCount = 0;
  private moodChangedAt = -10000;
  private nextBlinkAt: number | null;
  public heat = 0;
  public typingEnergy = 0;
  public mood: 0 | 1 | 2 = 0;
  public blush = 0;
  public blinkUntil = 0;

  constructor(now?: number) {
    this.nextBlinkAt = now === undefined ? null : now + 3600 + Math.random() * 2600;
  }

  public keyDown(now: number): void {
    this.keys.push(now);
    this.moodKeyCount++;
  }

  public clearKeys(): void {
    this.keys.length = 0;
    this.moodKeyCount = 0;
    this.typingEnergy = 0;
  }

  public recentKeyCount(now: number, withinMs = AVATAR_GAZE_HOLD_MS): number {
    return this.keys.filter((at) => now - at <= withinMs).length;
  }

  public update(dt: number, now: number, happy: boolean, privacy: boolean, suppressTypingJoy = false): void {
    while (this.keys.length && now - this.keys[0] > 2800) this.keys.shift();
    this.typingEnergy += (Math.min(1, this.recentKeyCount(now) / 7) - this.typingEnergy) * (1 - Math.exp(-9 * dt));
    // Keep the full key history for smart ponytail taps and mash detection.
    // Only keys since the most recent suppression can contribute to joy.
    this.moodKeyCount = suppressTypingJoy ? 0 : Math.min(this.moodKeyCount, this.keys.length);
    const cps = this.moodKeyCount / 2.8;
    const targetHeat = privacy ? 0 : Math.min(1, Math.max(0, (cps - 2.4) / 5.4));
    const rate = targetHeat > this.heat ? 2.2 : 0.65;
    if (suppressTypingJoy) this.heat = 0;
    else this.heat += (targetHeat - this.heat) * (1 - Math.exp(-rate * dt));

    const dwell = now - this.moodChangedAt;
    let nextMood = this.mood;
    if (suppressTypingJoy) nextMood = 0;
    else if (this.mood === 0 && this.heat >= 0.40 && dwell >= 1400) nextMood = 1;
    else if (this.mood === 1 && this.heat >= 0.78 && dwell >= 1800) nextMood = 2;
    else if (this.mood === 1 && this.heat < 0.22 && dwell >= 2200) nextMood = 0;
    else if (this.mood === 2 && this.heat < 0.55 && dwell >= 2200) nextMood = 1;
    if (nextMood !== this.mood) this.moodChangedAt = now;
    this.mood = nextMood;
    const targetBlush = Math.max(
      this.heat * 0.92,
      happy ? 0.45 : 0,
      privacy ? 0.46 : 0,
      this.mood === 1 ? 0.55 : this.mood === 2 ? 0.85 : 0,
    );
    this.blush += (targetBlush - this.blush) * (1 - Math.exp(-3.2 * dt));

    this.nextBlinkAt ??= now + 3600 + Math.random() * 2600;
    if (now >= this.nextBlinkAt) {
      this.blinkUntil = now + AVATAR_BLINK_MS;
      this.nextBlinkAt = now + 4500 + Math.random() * 2700;
    }
  }
}

export function avatarWagRate(happy: boolean, typingHeat: number, typing: boolean): number {
  return happy ? 0.015 : typingHeat > 0.45 ? 0.014 : typing ? 0.0082 : 0.0042;
}

export function drawAvatarAngerMark(ctx: CanvasRenderingContext2D): void {
  ctx.lineCap = 'round';
  for (const [color, width] of [['#fbfaf3', 5.2], ['#e2483d', 2.6]] as const) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    for (const [x, y, start, end] of [
      [-6, -6, 0.05, 0.45], [6, -6, 0.55, 0.95], [6, 6, 1.05, 1.45], [-6, 6, 1.55, 1.95],
    ]) {
      ctx.beginPath();
      ctx.arc(x, y, 5.2, start * Math.PI, end * Math.PI);
      ctx.stroke();
    }
  }
}

/** The sleeve widens from a round shoulder into the cuff, with a small side-specific bend. */
export function avatarSleevePaths(
  sx: number, sy: number, wx: number, wy: number, shoulder: number, middle: number, cuff: number, bend: number,
): { fill: Path2D; edges: Path2D } {
  const length = Math.max(0.00001, Math.hypot(wx - sx, wy - sy));
  const nx = (sy - wy) / length;
  const ny = (wx - sx) / length;
  const midX = (sx + wx) * 0.5 + nx * bend;
  const midY = (sy + wy) * 0.5 + ny * bend;
  const fill = new Path2D();
  const edges = new Path2D();

  for (const path of [fill, edges]) {
    path.moveTo(sx + nx * shoulder, sy + ny * shoulder);
    path.quadraticCurveTo(midX + nx * middle, midY + ny * middle, wx + nx * cuff, wy + ny * cuff);
    if (path === fill) path.lineTo(wx - nx * cuff, wy - ny * cuff);
    else path.moveTo(wx - nx * cuff, wy - ny * cuff);
    path.quadraticCurveTo(midX - nx * middle, midY - ny * middle, sx - nx * shoulder, sy - ny * shoulder);
  }
  fill.closePath();
  return { fill, edges };
}

export const AVATAR_PALM_X = 8.4;
export const AVATAR_PALM_Y = 8.2;
export const AVATAR_SLEEVE_BEND = 2.5;
export const AVATAR_HAND_FOLLOW = 26;

export function keyboardDepthScale(depth: number): number {
  return 0.955 + depth * 0.08;
}

export function avatarBodyClipY(keyboardCenterY: number, keyboardHeight: number): number {
  return keyboardCenterY - keyboardHeight * 0.36;
}

export type AvatarPoint = { x: number; y: number };

export function avatarRestHand(shoulder: AvatarPoint, side: -1 | 1, happy: boolean, now: number, scale = 1): AvatarPoint {
  const cheer = Math.sin(now * 0.016) * 5;
  return {
    x: shoulder.x + side * (happy ? 14 : 15) / scale,
    y: shoulder.y + (happy ? 4 - side * cheer : 34) / scale,
  };
}

export function avatarCoverOffset(now: number, side: -1 | 1): number {
  return -side * Math.sin(now * 0.008) * 1.4;
}

export function avatarGazePixels(dx: number, dy: number): AvatarPoint {
  return { x: Math.max(-4.6, Math.min(4.6, dx / 21)), y: Math.max(0, Math.min(4.3, dy / 29)) };
}

export function avatarGazeBlend(dt: number, hasTarget: boolean): number {
  return 1 - Math.exp(-(hasTarget ? 24 : 8.5) * dt);
}

export function avatarTailControl(root: AvatarPoint, tip: AvatarPoint, slap: number, rightLimit: number): AvatarPoint {
  const crossLeft = Math.max(0, Math.min(1, (root.x + 24 - tip.x) / 145));
  const nearX = Math.min(rightLimit - 18, Math.max(root.x + 94, tip.x + 42));
  const nearY = Math.min(root.y - 42, (root.y + tip.y) * 0.5 - 64);
  const farX = Math.min(rightLimit - 16, root.x + 104);
  const farY = Math.max(root.y + 28, tip.y - 14);
  const idleX = root.x + 52;
  const idleY = root.y - 6;
  return {
    x: idleX + (nearX + (farX - nearX) * crossLeft - idleX) * slap,
    y: idleY + (nearY + (farY - nearY) * crossLeft - idleY) * slap,
  };
}

/** BigFish's body springs and the interaction targets that feed them. */
export class DesktopAvatarBody {
  public shift = 0;
  public tilt = 0;
  public dive = 0;
  public bob = 0;
  private shiftTarget = 0;
  private tiltTarget = 0;
  private shiftSpeed = 0;
  private tiltSpeed = 0;

  public type(bias: number, is108: boolean, mouse: boolean, tail: boolean, pairedTail = false): void {
    this.bob = Math.min(1.1, this.bob + 0.72);
    if (mouse) return;
    this.shiftTarget = pairedTail ? 0 : tail ? (bias >= 0 ? -7 : 8) : bias * (is108 ? 22 : 13);
    this.tiltTarget = pairedTail ? 0 : tail ? (bias >= 0 ? -0.075 : 0.055) : bias * 0.095;
  }

  public preview(bias: number): void {
    this.bob = Math.min(1, this.bob + 0.55);
    this.shiftTarget = bias * 8;
    this.tiltTarget = bias * 0.065;
  }

  public privacyTyping(): void {
    this.bob = Math.min(0.65, this.bob + 0.42);
  }

  public update(
    dt: number, now: number, is108: boolean, typing: boolean, mouse: boolean, mouseX: number,
    privacy: boolean, privacyTypingAt: number,
  ): void {
    this.bob *= Math.exp(-12 * dt);
    if (privacy) {
      this.shiftTarget = 0;
      this.tiltTarget = Math.sin(now * 0.0042) * 0.032
        + (now - privacyTypingAt < 240 ? Math.sin(now * 0.04) * 0.024 : 0);
    } else if (mouse) {
      this.shiftTarget = (is108 ? -125 : -38) + (mouseX - 0.5) * 12;
      this.tiltTarget = -0.10;
    } else if (!typing) {
      this.shiftTarget = 0;
      this.tiltTarget = 0;
    }
    if (mouse && !privacy) this.dive += (8 - this.dive) * (1 - Math.exp(-10 * dt));
    else this.dive *= Math.exp(-9 * dt);
    this.shiftSpeed += ((this.shiftTarget - this.shift) * 160 - this.shiftSpeed * 18) * dt;
    this.shift += this.shiftSpeed * dt;
    this.tiltSpeed += ((this.tiltTarget - this.tilt) * 180 - this.tiltSpeed * 17) * dt;
    this.tilt += this.tiltSpeed * dt;
  }

  public breath(now: number): number {
    return Math.sin(now * 0.0034) * 2.2 + this.bob * 3.8 + this.dive;
  }
}
