import * as THREE from 'three';
import { AVATAR_SLEEVE_BEND, avatarCoverOffset, avatarRestHand } from './desktopAvatar';
import {
  FUFU_ART_UNITS, FUFU_MOUSE_BUTTONS, FUFU_PALM_COLOR, FUFU_PALM_SCALE, FUFU_SLEEVE, FufuContactTrack, FufuEyeTracking, fufuReachOffset,
  fufuSleeveHalfWidth, type FufuPose,
} from './fufuMotion';
import { FufuPonytailMesh, curvedFacePatch, plushMaterial as fabric, StitchedEye, StitchedMouth, stuffedLock, stuffedMitten } from './fufuPlush3d';
import { KeyboardAndMouse3D, TaperTube3D, mix, smoothstep } from './keyboard3d';

const HAIR = '#63b8bd';
const CLOTH = '#383d50';
const SKIN = '#f4ded3';
const UP = new THREE.Vector3(0, 1, 0);
const FRONT = new THREE.Vector3(0, 0, 1);
const PALM_X = 0.070 * FUFU_PALM_SCALE;
const PALM_Y = 0.057 * FUFU_PALM_SCALE;
const PALM_Z = 0.068 * FUFU_PALM_SCALE;
const KEY_PAD_FORWARD = 0.34;
const EYE_X = 0.332;
const EYE_Y = -0.156;
const BODY_PIXEL_SCALE = 104;
const NEUTRAL_YAW = -0.12;
const SHOULDER = { x: 0.218, y: 0.776, z: 0.114 };

const faceDepth = (x: number, y: number) =>
  0.03 + 0.475 * Math.sqrt(Math.max(0.03, 1 - (x / 0.746) ** 2 - ((y + 0.025) / 0.523) ** 2));

export class FufuRenderer3D {
  public readonly group = new THREE.Group();
  private readonly body = new THREE.Group();
  private readonly torso = new THREE.Group();
  private readonly head = new THREE.Group();
  private readonly sphere = new THREE.SphereGeometry(1, 32, 24);
  private readonly hairMat = fabric(HAIR);
  private readonly ponytailMat = new THREE.MeshStandardMaterial({ color: HAIR, roughness: 0.97 });
  private readonly hairShade = fabric('#47a9af');
  private readonly cloth = fabric(CLOTH);
  private readonly sleeveMat = fabric('#ffffff');
  private readonly innerCuff = fabric('#263741');
  private readonly cuffKnit = fabric('#65b9be');
  private readonly cuffRing = new THREE.TorusGeometry(FUFU_SLEEVE.cuff / FUFU_ART_UNITS - 0.008, 0.012, 10, 30);
  private readonly skin = fabric(SKIN);
  private readonly palmSkin = new THREE.MeshStandardMaterial({ color: FUFU_PALM_COLOR, roughness: 0.97, vertexColors: true });
  private readonly rim = fabric('#db7fa3');
  private readonly blush = new THREE.MeshBasicMaterial({ color: '#e98590', transparent: true, opacity: 0.32, depthWrite: false });
  private readonly eyes: StitchedEye[] = [];
  private readonly arms: ReturnType<FufuRenderer3D['arm']>[] = [];
  private readonly hair: FufuPonytailMesh[] = [];
  private readonly line = new THREE.CubicBezierCurve3(
    new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(),
  );
  private readonly hairTracks = [new FufuContactTrack<THREE.Vector3>(), new FufuContactTrack<THREE.Vector3>()];
  private readonly hitRings: THREE.Mesh[] = [];
  private readonly drops: THREE.Mesh[] = [];
  private readonly sparkles: THREE.Mesh[] = [];
  private readonly mouth: StitchedMouth;
  private readonly heart: THREE.Mesh;
  public readonly face: THREE.Mesh;
  private readonly eyeTracking = new FufuEyeTracking();
  private readonly reach = { x: 0, y: 0 };

  constructor() {
    this.group.add(this.body);
    this.body.scale.setScalar(0.87);
    this.body.add(this.torso);
    this.torso.add(this.head);
    this.torso.rotation.y = NEUTRAL_YAW;
    this.sleeveMat.vertexColors = true;
    const sky = new THREE.HemisphereLight('#fff8f2', '#d8d2d0', 1.9);
    const key = new THREE.DirectionalLight('#fff1e9', 1.28);
    key.position.set(-3, 6, 5);
    const fill = new THREE.DirectionalLight('#c5f6ff', 0.72);
    fill.position.set(4, 5, -2);
    this.group.add(sky, key, fill, key.target, fill.target);

    const vest = fabric('#cbd4de');
    const collar = fabric('#e0e7eb');
    this.oval(this.torso, vest, [0, 0.60, 0], [0.34, 0.37, 0.228]);
    this.oval(this.torso, this.skin, [0, 0.925, 0.03], [0.17, 0.12, 0.14]);
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.277, 0.434, 0.37, 14), this.cloth);
    skirt.position.set(0, 0.32, 0);
    skirt.scale.z = 0.69;
    this.torso.add(skirt);
    const hem = new THREE.Mesh(new THREE.CylinderGeometry(0.407, 0.433, 0.065, 14), this.hairMat);
    hem.position.set(0, 0.167, 0);
    hem.scale.z = 0.694;
    this.torso.add(hem);
    const pleatMat = fabric('#494b5b');
    for (let i = 0; i < 12; i++) {
      const a = i * Math.PI / 6;
      const pleat = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.027, 0.32, 5), pleatMat);
      pleat.position.set(Math.sin(a) * 0.359, 0.337, Math.cos(a) * 0.249);
      pleat.rotation.set(-Math.cos(a) * 0.25, 0, Math.sin(a) * 0.39);
      this.torso.add(pleat);
    }
    for (const side of [-1, 1]) {
      this.oval(this.torso, this.cloth, [side * 0.172, 0.105, 0.06], [0.123, 0.12, 0.159]);
      const lapel = this.oval(this.torso, collar, [side * 0.114, 0.855, 0.195], [0.107, 0.064, 0.057]);
      lapel.rotation.z = side * 0.41;
    }
    this.oval(this.torso, this.hairShade, [0, 0.772, 0.249], [0.052, 0.062, 0.029]);
    const tie = new THREE.Shape();
    tie.moveTo(-0.045, 0.125);
    tie.lineTo(0.044, 0.125);
    tie.lineTo(0.075, -0.107);
    tie.lineTo(0.005, -0.167);
    tie.lineTo(-0.062, -0.103);
    tie.closePath();
    const tieMesh = new THREE.Mesh(new THREE.ExtrudeGeometry(tie, {
      depth: 0.012, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 2, steps: 1,
    }), this.hairMat);
    tieMesh.position.set(0, 0.618, 0.225);
    this.torso.add(tieMesh);

    this.head.position.set(0, 1.465, 0.095);
    this.head.scale.y = 1.085;
    this.head.rotation.x = 0.06;
    this.oval(this.head, this.hairShade, [0, 0.12, -0.118], [0.779, 0.687, 0.523]);
    this.face = this.oval(this.head, this.skin, [0, -0.025, 0.030], [0.746, 0.523, 0.475]);
    const crown = this.oval(this.head, this.hairMat, [0, 0.425, -0.032], [0.753, 0.386, 0.507]);
    crown.rotation.x = -0.11;

    const mainFringe = new THREE.Shape();
    mainFringe.moveTo(-0.088, 0.754);
    mainFringe.bezierCurveTo(0.080, 0.774, 0.232, 0.658, 0.260, 0.422);
    mainFringe.bezierCurveTo(0.281, 0.223, 0.210, 0.050, 0.235, -0.059);
    mainFringe.bezierCurveTo(0.254, -0.147, 0.256, -0.161, 0.202, -0.156);
    mainFringe.bezierCurveTo(-0.050, -0.120, -0.192, 0.085, -0.243, 0.299);
    mainFringe.bezierCurveTo(-0.285, 0.520, -0.238, 0.693, -0.088, 0.754);
    const fringeSurface = (x: number, y: number) => 0.028
      + 0.545 * Math.sqrt(Math.max(0.04, 1 - (x / 0.945) ** 2 - ((y - 0.24) / 0.822) ** 2));
    this.head.add(new THREE.Mesh(stuffedLock(mainFringe, new THREE.Vector2(0.008, 0.367), fringeSurface, 0.11), this.hairMat));

    for (const side of [-1, 1] as const) {
      const swept = new THREE.Shape();
      const m = (x: number) => x * side;
      swept.moveTo(m(0.095), 0.738);
      swept.bezierCurveTo(m(0.530), 0.793, m(0.727), 0.455, m(0.764), 0.194);
      swept.bezierCurveTo(m(0.797), -0.018, m(0.700), -0.211, m(0.561), -0.318);
      swept.bezierCurveTo(m(0.475), -0.402, m(0.516), -0.320, m(0.558), -0.242);
      swept.bezierCurveTo(m(0.597), -0.084, m(0.516), 0.096, m(0.342), 0.239);
      swept.bezierCurveTo(m(0.186), 0.359, m(0.191), 0.619, m(0.095), 0.738);
      const wingDepth = (x: number, y: number) => fringeSurface(x, y) - 0.052;
      this.head.add(new THREE.Mesh(stuffedLock(swept, new THREE.Vector2(m(0.475), 0.32), wingDepth, 0.135), this.hairMat));
      const clip = new THREE.Group();
      clip.position.set(side * 0.652, 0.51, 0.022);
      clip.rotation.z = side * 0.39;
      this.head.add(clip);
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.174, 0.26, 0.213), this.cloth);
      clip.add(band);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.230, 0.015), this.rim);
      stripe.position.z = 0.110;
      clip.add(stripe);
      const tail = new FufuPonytailMesh(side, this.ponytailMat);
      this.group.add(tail.mesh);
      this.hair.push(tail);
      const eye = new StitchedEye(curvedFacePatch(side * EYE_X, EYE_Y, 0.361, 0.291, faceDepth), side);
      this.eyes.push(eye);
      this.head.add(eye.mesh);
      this.arms.push(this.arm(side));
      for (let i = 0; i < 3; i++) {
        const x = side * 0.489 + (i - 1) * 0.030;
        const y = -0.238 + (i - 1) * 0.005;
        const stitch = new TaperTube3D(6, 5, this.blush);
        stitch.update((u, out) => {
          const cx = x + (u - 0.5) * 0.017;
          const cy = y + (u - 0.5) * 0.034;
          return out.set(cx, cy, faceDepth(cx, cy) + 0.007);
        }, (u) => 0.006 * (0.35 + Math.sin(u * Math.PI) * 0.65));
        this.head.add(stitch.mesh);
      }
    }
    this.mouth = new StitchedMouth(curvedFacePatch(0, -0.282, 0.255, 0.194, faceDepth));
    this.head.add(this.mouth.mesh);

    const fxMat = new THREE.MeshBasicMaterial({ color: '#83e4dd', transparent: true, depthWrite: false });
    for (let i = 0; i < 4; i++) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 25), fxMat.clone());
      ring.rotation.x = -Math.PI / 2;
      ring.renderOrder = 10;
      this.group.add(ring);
      this.hitRings.push(ring);
      const drop = this.oval(this.group, fxMat.clone(), [0, 0, 0], [0.025, 0.041, 0.025]);
      this.drops.push(drop);
      this.sparkles.push(this.oval(this.group, fxMat.clone(), [0, 0, 0], [0.025, 0.025, 0.025]));
    }
    fxMat.dispose();
    const heart = new THREE.Shape();
    heart.moveTo(0, -0.07);
    heart.bezierCurveTo(-0.23, 0.08, -0.10, 0.19, 0, 0.10);
    heart.bezierCurveTo(0.10, 0.19, 0.23, 0.08, 0, -0.07);
    this.heart = new THREE.Mesh(new THREE.ShapeGeometry(heart), new THREE.MeshBasicMaterial({
      color: '#edaac2', transparent: true, depthWrite: false, side: THREE.DoubleSide,
    }));
    this.group.add(this.heart);
  }

  private oval(parent: THREE.Object3D, material: THREE.Material, p: readonly number[], scale: readonly number[]): THREE.Mesh {
    const mesh = new THREE.Mesh(this.sphere, material);
    mesh.position.set(p[0], p[1], p[2]);
    mesh.scale.set(scale[0], scale[1], scale[2]);
    parent.add(mesh);
    return mesh;
  }

  private arm(side: -1 | 1) {
    const sleeve = new TaperTube3D(30, 14, this.sleeveMat);
    const along = sleeve.mesh.geometry.attributes.along;
    const seam = new THREE.Color('#303844');
    const knit = new THREE.Color('#414653');
    const trim = new THREE.Color('#65b9be');
    const color = new THREE.Color();
    const rgb = new Float32Array(along.count * 3);
    for (let i = 0; i < along.count; i++) {
      const u = along.getX(i);
      color.copy(knit);
      if (u < 0.12) color.lerp(trim, 0.58 * Math.max(0, 1 - Math.abs(u - 0.066) / 0.052));
      if (u > 0.78) color.lerp(seam, smoothstep(0.78, 0.88, u)).lerp(trim, smoothstep(0.86, 0.98, u));
      color.toArray(rgb, i * 3);
    }
    sleeve.mesh.geometry.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    const lining = new THREE.Mesh(new THREE.CircleGeometry(FUFU_SLEEVE.cuff / FUFU_ART_UNITS * 0.95, 28), this.innerCuff);
    const hem = new THREE.Mesh(this.cuffRing, this.cuffKnit);
    this.group.add(sleeve.mesh, lining, hem);
    const upper = this.oval(this.group, this.skin, [0, 0, 0], [0.074, 0.089, 0.076]);
    const palm = new THREE.Mesh(stuffedMitten(side === -1 ? 1 : -1), this.palmSkin);
    palm.scale.set(PALM_X, PALM_Y, PALM_Z);
    this.group.add(palm);
    return { sleeve, lining, hem, upper, palm, track: new FufuContactTrack<THREE.Vector3>() };
  }

  public draw(pose: FufuPose, desk: KeyboardAndMouse3D, dt: number): void {
    this.body.position.set(pose.shift * 0.72, -pose.bob + 0.018, 0.24);
    this.body.rotation.z = -pose.tilt;
    this.body.scale.set(0.87 * (1 + pose.bobAmount * 0.022), 0.87 * (1 - pose.bobAmount * 0.018), 0.87);

    const mouseBase = desk.mouseContactWorld(null);
    const mouse = mouseBase.clone();
    for (const [i, button] of FUFU_MOUSE_BUTTONS.entries()) {
      const weight = pose.mouseClickWeights[i];
      if (weight > 0) mouse.addScaledVector(desk.mouseContactWorld(button).sub(mouseBase), weight);
    }
    const target = (id: string | null | undefined) => id && desk.getKeyById(id) ? desk.keyTopWorld(id) : null;
    const gazeTarget = pose.lookMouse ? mouse : target(pose.lookKey);
    const controls = ([-1, 1] as const).map((side) => {
      const tap = side < 0 ? pose.left : pose.right;
      return { side, tap, key: target(tap?.id) };
    });
    const reaches = controls.flatMap(({ side, tap, key }) => {
      if (pose.happy || pose.cover > 0.01 || pose.mouseHeld) return [];
      const grip = side < 0 ? pose.mouseReach : 0;
      const goal = grip > 0.45 ? mouse : key;
      if (!goal) return [];
      const shoulder = this.torso.localToWorld(new THREE.Vector3(side * SHOULDER.x, SHOULDER.y, SHOULDER.z));
      return [{
        x: goal.x - shoulder.x,
        y: goal.z - shoulder.z + Math.max(0, shoulder.y - goal.y - 0.29) * 0.56,
        weight: grip > 0.45 ? grip : tap?.reach ?? 0,
      }];
    });
    const offset = fufuReachOffset(reaches, 0.66);
    const settle = 1 - Math.exp(-23 * dt);
    this.reach.x += (offset.x - this.reach.x) * settle;
    this.reach.y += (offset.y - this.reach.y) * settle;
    this.body.position.x += this.reach.x;
    this.body.position.y -= this.reach.y * 0.24;
    this.body.position.z += this.reach.y * 0.87;

    this.body.updateWorldMatrix(true, true);
    const look = gazeTarget ? this.head.worldToLocal(gazeTarget.clone()) : null;
    this.eyeTracking.update(dt, look ? {
      x: look.x * BODY_PIXEL_SCALE,
      // Use the desk's elevated view so different rows also change the apparent gaze height.
      y: ((EYE_Y - look.y) * 0.91 + (look.z - faceDepth(0, EYE_Y)) * 0.42) * BODY_PIXEL_SCALE,
    } : null);
    const gaze = this.eyeTracking.offset;
    for (const eye of this.eyes) eye.draw(gaze.x, gaze.y, pose.eyeClose, pose.eyeSmile);
    this.blush.opacity = 0.45 + pose.blush * 0.38;
    this.mouth.draw(pose.smile, pose.mouthOpen);

    const hairTaps = [pose.leftPonytail, pose.rightPonytail];
    const hairTargets = hairTaps.map((tap) => target(tap?.id));

    for (const [i, { side, tap, key }] of controls.entries()) {
      const wag = side < 0 ? pose.leftWag : pose.rightWag;

      const root = this.head.localToWorld(new THREE.Vector3(side * 0.57, 0.50, -0.087));
      const rest = this.body.localToWorld(new THREE.Vector3(side * (1.00 + wag), 0.28 - wag * 0.5, 0.055 + wag));
      const hairTarget = hairTargets[i];
      const hairTap = hairTarget ? hairTaps[i] : null;
      const track = this.hairTracks[i];
      const path = track.approach(hairTap, rest, hairTarget);
      const active = path.curve;
      const tip = path.origin.clone().lerp(path.goal, path.amount);
      if (hairTap && hairTap.retreat === 0) tip.y += hairTap.lift * 0.14;
      track.record(tip, active);
      const edge = desk.boardGroup.position.x + side * (desk.getBoardWidth() * 0.5 + 0.36);
      this.hair[i].update(root, tip, edge, hairTap?.flex ?? 0, active);
      desk.setContactShadow(i, this.hair[i].lower, tip, 0.14, active * 0.42);

      const mouseReach = side < 0 && !pose.happy ? pose.mouseReach : 0;
      const shoulderX = side * SHOULDER.x;
      const shoulder = this.torso.localToWorld(new THREE.Vector3(shoulderX - side * 0.018, SHOULDER.y + 0.011, SHOULDER.z));
      const restHand = avatarRestHand({ x: shoulderX, y: -0.768 }, side, pose.happy, pose.now, 120);
      restHand.x += pose.handSway * (side < 0 ? 0.13 : 0.19);
      restHand.y -= pose.handSway * 0.043;
      const arm = this.arms[i];
      const relaxed = this.torso.localToWorld(new THREE.Vector3(restHand.x, -restHand.y, pose.happy ? 0.35 : 0.41));
      const keyTap = key && !pose.happy ? tap : null;
      // The lower front of the rounded palm is the point that lands on the keycap.
      const keyHand = key?.clone().add(new THREE.Vector3(0, PALM_Y * Math.sqrt(1 - KEY_PAD_FORWARD ** 2), -PALM_Z * KEY_PAD_FORWARD)) ?? null;
      const handPath = arm.track.approach(keyTap, relaxed, keyHand);
      const hand = handPath.origin.clone().lerp(handPath.goal, handPath.amount);
      if (keyTap) {
        hand.x += side * keyTap.sway * 0.028;
        if (keyTap.retreat === 0) hand.y += keyTap.lift * 0.040;
      }
      if (mouseReach > 0) {
        hand.lerp(mouse.clone().addScaledVector(UP, PALM_Y), mouseReach);
        hand.y += Math.sin(mouseReach * Math.PI) * 0.022;
      }
      const eyeAt = side * EYE_X;
      const coverY = EYE_Y - avatarCoverOffset(pose.now, side) / BODY_PIXEL_SCALE;
      const cover = this.head.localToWorld(new THREE.Vector3(eyeAt, coverY, faceDepth(eyeAt, coverY) + PALM_Z + 0.032));
      hand.lerp(cover, pose.cover);
      arm.track.record(hand, Math.max(keyTap?.reach ?? 0, mouseReach, pose.cover));

      arm.palm.position.copy(hand);
      const shoulderAxis = hand.clone().sub(shoulder).normalize();
      const sleeveTop = shoulder.clone().addScaledVector(shoulderAxis, 0.070);
      const raisedTop = this.body.localToWorld(new THREE.Vector3(side * (EYE_X - 0.022), 0.760, 0.275));
      raisedTop.x = cover.x - side * 0.021;
      sleeveTop.lerp(raisedTop, pose.cover);
      const upper = sleeveTop.clone().sub(shoulder);
      arm.upper.position.copy(shoulder).lerp(sleeveTop, 0.36);
      arm.upper.scale.set(0.072, upper.length() * 0.55 + 0.052, 0.067);
      arm.upper.quaternion.setFromUnitVectors(UP, upper.normalize());

      const axis = hand.clone().sub(sleeveTop).normalize();
      const wristInset = Math.min(0.047, hand.distanceTo(sleeveTop) * 0.36);
      const wrist = hand.clone().addScaledVector(axis, -wristInset);
      const center = sleeveTop.clone().lerp(wrist, 0.5);
      const normal = new THREE.Vector3(-axis.y, axis.x, 0).normalize();
      center.addScaledVector(normal, side * AVATAR_SLEEVE_BEND / FUFU_ART_UNITS);
      center.z += 0.102 * pose.cover;
      this.line.v0.copy(sleeveTop);
      this.line.v1.copy(sleeveTop).lerp(center, 2 / 3);
      this.line.v2.copy(wrist).lerp(center, 2 / 3);
      this.line.v3.copy(wrist);
      arm.sleeve.update((u, out) => this.line.getPoint(u, out), (u) => {
        const width = fufuSleeveHalfWidth(u) / FUFU_ART_UNITS;
        return width * mix(0.90, 1, smoothstep(0, 0.10, u));
      });
      const wristNormal = wrist.clone().sub(this.line.v2).normalize();
      arm.lining.position.copy(wrist).addScaledVector(wristNormal, -0.015);
      arm.lining.quaternion.setFromUnitVectors(FRONT, wristNormal);
      arm.hem.position.copy(wrist).addScaledVector(wristNormal, 0.003);
      arm.hem.quaternion.copy(arm.lining.quaternion);
      desk.setContactShadow(i + 2, wrist, hand, 0.114, 0.34);
    }

    for (let i = 0; i < this.hitRings.length; i++) {
      const sideIndex = Math.floor(i / 2);
      const mark = i % 2;
      const hairTarget = hairTargets[sideIndex];
      const tap = hairTaps[sideIndex];
      const age = tap ? (pose.now - tap.impactAt) / 430 : -1;
      const ring = this.hitRings[i];
      const drop = this.drops[i];
      const sparkle = this.sparkles[i];
      ring.visible = drop.visible = sparkle.visible = Boolean(hairTarget && tap && tap.reach > 0.98 && age >= 0 && age < 1);
      if (hairTarget && ring.visible) {
        ring.position.copy(hairTarget).addScaledVector(UP, 0.012 + mark * 0.002);
        ring.scale.setScalar(0.054 + mark * 0.06 + age * 0.27);
        (ring.material as THREE.MeshBasicMaterial).opacity = (1 - age) * 0.8;
        drop.position.copy(hairTarget);
        drop.position.x += (mark ? -1 : 1) * (0.08 + age * 0.14);
        drop.position.y += Math.sin(Math.PI * age) * 0.28;
        (drop.material as THREE.MeshBasicMaterial).opacity = (1 - age) * 0.85;
        sparkle.position.copy(drop.position).add(new THREE.Vector3((mark ? -1 : 1) * 0.05, 0.035, -0.055));
        (sparkle.material as THREE.MeshBasicMaterial).opacity = (1 - age) * 0.62;
      }
    }
    const heartAge = (pose.now % 1320) / 1320;
    this.heart.visible = pose.smile > 0.64 && !gazeTarget && pose.cover < 0.15;
    this.heart.position.copy(this.head.localToWorld(new THREE.Vector3(0.69 + heartAge * 0.14, 0.48 + heartAge * 0.41, 0.34)));
    this.heart.scale.setScalar(0.65 + heartAge * 0.26);
    (this.heart.material as THREE.MeshBasicMaterial).opacity = Math.sin(heartAge * Math.PI) * pose.smile * 0.83;
  }
}
