import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { drawFufuEye, drawFufuMouth, getFufuAtlas } from './fufuFace';
import { fufuPonytail, fufuPonytailProfile } from './fufuPonytail';

export function plushMaterial(color: string): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color, roughness: 0.97 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vClothPoint;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvClothPoint = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vClothPoint;
        float clothHash(vec3 p) {
          p = fract(p * vec3(0.1031, 0.1030, 0.0973));
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 fibreCell = vClothPoint * vec3(132.0, 88.0, 118.0);
        float grain = clothHash(floor(fibreCell)) - 0.5;
        float twist = clothHash(floor(fibreCell * 0.52)) - 0.5;
        diffuseColor.rgb *= 1.0 + grain * 0.17 + twist * 0.065;`);
  };
  return material;
}

export function stuffedMitten(thumbSide: -1 | 1): THREE.BufferGeometry {
  const base = new THREE.SphereGeometry(1, 28, 22);
  base.deleteAttribute('uv');
  base.deleteAttribute('normal');
  const geometry = mergeVertices(base);
  base.dispose();
  const points = geometry.attributes.position;
  const colors = new Float32Array(points.count * 3);
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i);
    const y = points.getY(i);
    const z = points.getZ(i);
    const inner = THREE.MathUtils.smoothstep(x * thumbSide, 0.14, 0.76);
    const thumb = Math.exp(-10 * (z - 0.31) ** 2 - 8 * (y - 0.14) ** 2);
    const notch = Math.exp(-40 * (z - 0.68) ** 2 - 12 * (y - 0.24) ** 2);
    const width = 0.88 + 0.19 * THREE.MathUtils.smoothstep(z, -0.68, 0.43);
    const roundedFront = z + 0.08 * x * x * THREE.MathUtils.smoothstep(z, 0.50, 0.93);
    points.setXYZ(i, x * width + thumbSide * inner * (0.34 * thumb - 0.19 * notch), y, roundedFront);
    const crease = notch * Math.exp(-40 * (x * thumbSide - 0.52) ** 2);
    colors[i * 3] = 1 - 0.12 * crease;
    colors[i * 3 + 1] = 1 - 0.23 * crease;
    colors[i * 3 + 2] = 1 - 0.24 * crease;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

function subdividePonytail(geometry: THREE.BufferGeometry): void {
  const positions = Array.from(geometry.attributes.position.array);
  let faces = Array.from(geometry.index!.array);
  for (let pass = 0; pass < 5; pass++) {
    const midpoints = new Map<number, number>();
    const stride = positions.length / 3;
    const next: number[] = [];
    const split = (a: number, b: number) => {
      const x = positions[3 * a] - positions[3 * b];
      const y = positions[3 * a + 1] - positions[3 * b + 1];
      const z = positions[3 * a + 2] - positions[3 * b + 2];
      if (x * x + y * y + z * z <= 0.18 ** 2) return [];
      const edge = Math.min(a, b) * stride + Math.max(a, b);
      let midpoint = midpoints.get(edge);
      if (midpoint === undefined) {
        midpoint = positions.length / 3;
        for (let axis = 0; axis < 3; axis++) positions.push((positions[3 * a + axis] + positions[3 * b + axis]) * 0.5);
        midpoints.set(edge, midpoint);
      }
      return [midpoint];
    };
    for (let i = 0; i < faces.length; i += 3) {
      const [a, b, c] = [faces[i], faces[i + 1], faces[i + 2]];
      const edge = [a, ...split(a, b), b, ...split(b, c), c, ...split(c, a)];
      if (edge.length === 3) {
        next.push(a, b, c);
      } else {
        const center = positions.length / 3;
        for (let axis = 0; axis < 3; axis++) {
          positions.push((positions[3 * a + axis] + positions[3 * b + axis] + positions[3 * c + axis]) / 3);
        }
        for (let j = 0; j < edge.length; j++) next.push(edge[j], edge[(j + 1) % edge.length], center);
      }
    }
    if (midpoints.size === 0) break;
    faces = next;
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(faces);
}

/** A single padded volume from the same silhouette used by Canvas. */
export class FufuPonytailMesh {
  public readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  public readonly lower = new THREE.Vector3();
  private readonly source: THREE.BufferAttribute;
  private readonly scale = 180;

  constructor(private readonly side: -1 | 1, material: THREE.MeshStandardMaterial) {
    const profile = fufuPonytailProfile(side);
    const x = (v: number) => (v - profile.root.x) / this.scale;
    const y = (v: number) => -(v - profile.root.y) / this.scale;
    const shape = new THREE.Shape();
    shape.moveTo(x(profile.start.x), y(profile.start.y));
    for (const [a, b, c, d, e, f] of profile.outline) shape.bezierCurveTo(x(a), y(b), x(c), y(d), x(e), y(f));
    const padded = new THREE.ExtrudeGeometry(shape, {
      depth: 0.068, steps: 1, curveSegments: 7, bevelSegments: 4,
      bevelThickness: 0.048, bevelSize: 0.030, bevelOffset: -0.030,
    });
    padded.deleteAttribute('normal');
    padded.deleteAttribute('uv');
    const geometry = mergeVertices(padded);
    padded.dispose();
    // Shared edge points keep the curved caps closed as they deform.
    subdividePonytail(geometry);
    this.source = (geometry.attributes.position as THREE.BufferAttribute).clone();
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
  }

  public update(root: THREE.Vector3, tip: THREE.Vector3, edge: number, flex: number, reach: number): void {
    const { profile, map } = fufuPonytail(this.side, { x: root.x, y: -root.y }, { x: tip.x, y: -tip.y }, edge, flex, reach);
    const geometry = this.mesh.geometry;
    const target = geometry.attributes.position;
    const height = profile.tip.y - profile.root.y;
    // Keep the striking left lock ahead of the forearm, with both attachments fixed.
    const forward = this.side < 0 ? reach * 0.43 : 0;
    const depthAt = (u: number) => THREE.MathUtils.lerp(root.z, tip.z, u * u * (3 - 2 * u))
      + forward * 4 * u * u * (1 - u * u);
    const lower = map(profile.spine[6], profile.root.y + height * (6 / 7));
    this.lower.set(lower.x, -lower.y, depthAt(6 / 7));
    for (let i = 0; i < target.count; i++) {
      const x = profile.root.x + this.source.getX(i) * this.scale;
      const y = profile.root.y - this.source.getY(i) * this.scale;
      const point = map(x, y);
      const u = Math.max(0, Math.min(1, (y - profile.root.y) / height));
      const depth = depthAt(u) + (this.source.getZ(i) - 0.034)
        * (0.30 + 0.75 * Math.sin(Math.PI * u));
      target.setXYZ(i, point.x, -point.y, depth);
    }
    target.needsUpdate = true;
    geometry.computeVertexNormals();
  }
}

/** A padded lock whose curved silhouette follows the front of the round face. */
export function stuffedLock(
  outline: THREE.Shape,
  center: THREE.Vector2,
  surface: (x: number, y: number) => number,
  depth: number,
): THREE.BufferGeometry {
  const edge = outline.getSpacedPoints(48).slice(0, -1);
  if (THREE.ShapeUtils.isClockWise(edge)) edge.reverse();
  const segments = edge.length;
  const rings = 13;
  const points: number[] = [];
  const faces: number[] = [];
  // A single hemisphere parameterization joins the front and back along the outline.
  for (let ring = 0; ring <= rings; ring++) {
    const angle = 0.001 + (Math.PI - 0.002) * ring / rings;
    const radius = Math.sin(angle);
    const thickness = Math.cos(angle);
    for (let i = 0; i < segments; i++) {
      const x = center.x + (edge[i].x - center.x) * radius;
      const y = center.y + (edge[i].y - center.y) * radius;
      points.push(x, y, surface(x, y) + depth * thickness);
      if (ring === rings) continue;
      const a = ring * segments + i;
      const b = ring * segments + (i + 1) % segments;
      faces.push(a, a + segments, b, b, a + segments, b + segments);
    }
  }
  const last = rings * segments;
  for (let i = 1; i < segments - 1; i++) {
    faces.push(0, i, i + 1, last, last + i + 1, last + i);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex(faces);
  geometry.computeVertexNormals();
  return geometry;
}

export function curvedFacePatch(
  x0: number, y0: number, width: number, height: number, surface: (x: number, y: number) => number,
): THREE.PlaneGeometry {
  const geo = new THREE.PlaneGeometry(width, height, 12, 10);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + x0;
    const y = pos.getY(i) + y0;
    pos.setXYZ(i, x, y, surface(x, y) + 0.006);
  }
  geo.computeVertexNormals();
  return geo;
}

function stitchedPatch(geometry: THREE.PlaneGeometry, width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    map, transparent: true, depthWrite: false, alphaTest: 0.025,
  }));
  return { mesh, context: canvas.getContext('2d')! };
}

export class StitchedEye {
  public readonly mesh: ReturnType<typeof stitchedPatch>['mesh'];
  private readonly context: CanvasRenderingContext2D;
  private readonly art = getFufuAtlas();
  private previous = '';

  constructor(geometry: THREE.PlaneGeometry, private readonly side: -1 | 1) {
    const { mesh, context } = stitchedPatch(geometry, 156, 132);
    this.mesh = mesh;
    this.context = context;
  }

  public draw(gazeX: number, gazeY: number, close: number, smile: number): void {
    if (!this.art.complete || !this.art.naturalWidth) return;
    const x = Math.round(gazeX * 512);
    const y = Math.round(gazeY * 512);
    const lid = Math.round(close * 32);
    const arc = Math.round(smile * 32);
    const state = `${x}|${y}|${lid}|${arc}`;
    if (state === this.previous) return;
    this.previous = state;
    const ctx = this.context;
    ctx.clearRect(0, 0, 156, 132);
    ctx.save();
    ctx.translate(78, 66);
    ctx.scale(101, 110);
    drawFufuEye(ctx, this.art, this.side, { x: x / 512, y: y / 512 }, lid / 32, arc / 32);
    ctx.restore();
    this.mesh.material.map!.needsUpdate = true;
  }
}

export class StitchedMouth {
  public readonly mesh: ReturnType<typeof stitchedPatch>['mesh'];
  private readonly context: CanvasRenderingContext2D;
  private previous = '';

  constructor(geometry: THREE.PlaneGeometry) {
    const { mesh, context } = stitchedPatch(geometry, 128, 100);
    this.mesh = mesh;
    this.context = context;
  }

  public draw(smile: number, open: number): void {
    const curve = Math.round(smile * 64);
    const gap = Math.round(open * 64);
    const state = `${curve}|${gap}`;
    if (state === this.previous) return;
    this.previous = state;
    const ctx = this.context;
    ctx.clearRect(0, 0, 128, 100);
    ctx.save();
    ctx.translate(64, 42);
    ctx.scale(93, 86);
    drawFufuMouth(ctx, curve / 64, gap / 64);
    ctx.restore();
    this.mesh.material.map!.needsUpdate = true;
  }
}
