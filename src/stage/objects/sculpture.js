/**
 * sculpture.js: discs and chrome. The objects that are mostly about light.
 */
import * as THREE from 'three';
import { bakeHead, headAxis, headDistance, HEAD_BOTTOM, HEAD_TOP } from '../head.js';
import { coverUv, extrude } from './kit.js';

const LOCAL_VERTEX = {
  vertexHead: 'varying vec3 vLocal; varying vec3 vRadial;',
  vertex: [['#include <begin_vertex>', '#include <begin_vertex>\nvLocal = position; vRadial = normalMatrix * vec3(position.xy, 0.0);']],
};
const LIGHTS = /* glsl */ `
varying vec3 vLocal; varying vec3 vRadial;
uniform float uLevel; uniform float uHigh; uniform float uTime;
vec3 lampDir(int i) {
  if (i == 0) return normalize(vec3(-0.55, 0.65, 0.5));
  if (i == 1) return normalize(vec3(0.8, 0.25, 0.45));
  if (i == 2) return normalize(vec3(0.1, -0.75, 0.55));
  return normalize(vec3(-0.9, -0.1, 0.35));
}
vec3 spectrum(float x) {
  // x: 0 violet … 1 red
  vec3 c = vec3(1.0 - pow(abs(x - 0.86) * 3.4, 2.0), 1.0 - pow(abs(x - 0.52) * 3.8, 2.0), 1.0 - pow(abs(x - 0.18) * 4.2, 2.0));
  return max(c, 0.0);
}
`;

function annulus(inner, outer, depth, bevel = 0.012) {
  const shape = new THREE.Shape().absarc(0, 0, outer - bevel, 0, Math.PI * 2);
  shape.holes.push(new THREE.Path().absarc(0, 0, inner + bevel, 0, Math.PI * 2, true));
  const g = new THREE.ExtrudeGeometry(shape, { depth: depth - bevel * 2, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 72 });
  g.translate(0, 0, -(depth - bevel * 2) / 2);
  return g;
}

/** Light split by the pits of a pressed disc: grating runs along the radius. */
function diffraction(kit, options = {}) {
  return kit.patch(new THREE.MeshStandardMaterial({ color: 0xdfe3ea, metalness: 1, roughness: 0.2, envMapIntensity: 1.15, ...options }), {
    ...LOCAL_VERTEX,
    fragmentHead: LIGHTS,
    fragment: [['#include <opaque_fragment>', `
      {
        vec3 V = normalize(vViewPosition);
        vec3 R = normalize(vRadial);
        vec3 T = normalize(cross(normal, R));
        float ring = length(vLocal.xy);
        vec3 bows = vec3(0.0);
        for (int i = 0; i < 4; i++) {
          vec3 H = lampDir(i) + V;
          float across = dot(H, T);
          float u = abs(dot(H, R)) * 3.1;
          float w = exp(-across * across * 70.0) + 0.12 * exp(-across * across * 9.0);
          for (int n = 1; n <= 3; n++) bows += spectrum(u / float(n) * 1.25 - 0.32) * w / float(n);
        }
        float bands = 0.88 + 0.12 * sin(ring * 260.0) * sin(ring * 31.0);
        outgoingLight = outgoingLight * 0.95 + bows * bands * (0.62 + uHigh * 0.8);
      }
      #include <opaque_fragment>`]],
  });
}

export function disc(kit) {
  const group = new THREE.Group();
  const spinner = new THREE.Group();
  group.add(spinner);
  kit.mesh(annulus(0.72, 2.2, 0.05), diffraction(kit), null, spinner);
  kit.mesh(annulus(0.27, 0.71, 0.045), kit.clear(0xe8eef4, { opacity: 0.3 }), null, spinner);
  kit.mesh(new THREE.TorusGeometry(0.5, 0.012, 8, 72), kit.clear(0xffffff, { opacity: 0.6 }), [0, 0, 0.03], spinner);
  kit.mesh(annulus(2.2, 2.24, 0.055, 0.006), kit.clear(0xe8eef4, { opacity: 0.45 }), null, spinner);
  // Printed side.
  const print = new THREE.RingGeometry(0.72, 2.16, 96, 10);
  const label = kit.mesh(coverUv(print), kit.label({ roughness: 0.3, clearcoat: 0.8 }), [0, 0, -0.031], spinner);
  label.rotation.y = Math.PI;
  label.userData.keep = true;
  return {
    group,
    update({ time, state }) {
      spinner.rotation.z = -time * 1.2 * Math.sign(state.objectSpin || 1);
    },
  };
}

export function vinyl(kit) {
  const group = new THREE.Group();
  const spinner = new THREE.Group();
  group.add(spinner);
  const wax = kit.patch(new THREE.MeshStandardMaterial({ color: 0x08080a, metalness: 0.2, roughness: 0.32, envMapIntensity: 0.55 }), {
    ...LOCAL_VERTEX,
    fragmentHead: `${LIGHTS} uniform vec3 uInk; uniform vec3 uPeak; uniform float uKick; uniform float uReact;`,
    fragment: [['#include <opaque_fragment>', `
      {
        vec3 V = normalize(vViewPosition);
        vec3 T = normalize(cross(normal, normalize(vRadial)));
        float ring = length(vLocal.xy);
        float angle = atan(vLocal.y, vLocal.x);
        float cut = fract(sin(floor(ring * 150.0) * 12.9898) * 43758.5);
        float gap = 1.0;
        for (int i = 0; i < 4; i++) gap *= smoothstep(0.0, 0.018, abs(ring - (0.98 + float(i) * 0.29)));
        float groove = (0.55 + 0.45 * cut) * mix(0.35, 1.0, gap) * smoothstep(0.76, 0.8, ring) * smoothstep(2.17, 2.13, ring);
        groove *= 0.85 + 0.15 * sin(ring * 420.0 + sin(angle * 9.0 + ring * 30.0) * 1.2);
        float shine = 0.0;
        for (int i = 0; i < 3; i++) {
          float across = dot(normalize(lampDir(i) + V), T);
          shine += pow(sqrt(max(0.0, 1.0 - across * across)), 190.0) * (i == 0 ? 1.0 : 0.6);
        }
        outgoingLight += mix(vec3(0.9), uInk, 0.35) * shine * groove * 0.55;
        // The needle's place in the song, as a lit groove.
        float lit = exp(-pow((ring - mix(2.08, 0.86, uTime)) * 60.0, 2.0));
        outgoingLight += uPeak * lit * (0.25 + uKick * uReact * 1.6);
      }
      #include <opaque_fragment>`]],
    uniforms: { uTime: { value: 0 } },
  });
  const progress = { value: 0 };
  const compile = wax.onBeforeCompile;
  wax.onBeforeCompile = (shader) => { compile(shader); shader.uniforms.uTime = progress; };
  kit.mesh(annulus(0.04, 2.2, 0.06, 0.02), wax, null, spinner);
  for (const side of [1, -1]) {
    const label = kit.mesh(coverUv(new THREE.RingGeometry(0.04, 0.74, 72, 8)), kit.label(), [0, 0, side * 0.038], spinner);
    if (side < 0) label.rotation.y = Math.PI;
    label.userData.keep = true;
  }
  return {
    group,
    update({ time, frame }) {
      spinner.rotation.z = -time * ((33.333 / 60) * Math.PI * 2);
      progress.value = frame.progress;
    },
  };
}

/** Radius of a sparkle: four long points, four short ones. */
function sparkle(angle) {
  const astroid = (a, sharp) => (Math.abs(Math.cos(a)) ** sharp + Math.abs(Math.sin(a)) ** sharp) ** (-1 / sharp);
  const long = astroid(angle, 0.5) * 2.35;
  const short = astroid(angle + Math.PI / 4, 0.5) * 1.12;
  const k = 6;
  return (long ** k + short ** k) ** (1 / k);
}

export function star(kit) {
  const group = new THREE.Group();
  const rings = 40;
  const spokes = 320;
  const positions = [];
  const index = [];
  for (const side of [1, -1]) {
    const offset = positions.length / 3;
    for (let r = 0; r <= rings; r++) {
      const rho = Math.sin((r / rings) * Math.PI * 0.5);
      for (let s = 0; s < spokes; s++) {
        const a = (s / spokes) * Math.PI * 2;
        const R = sparkle(a);
        const z = side * 0.52 * Math.sqrt(Math.max(0, 1 - rho * rho)) * (0.25 + 0.75 * Math.exp(-((rho * R) ** 2) * 0.55));
        positions.push(Math.cos(a) * R * rho, Math.sin(a) * R * rho, z);
      }
    }
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < spokes; s++) {
        const a = offset + r * spokes + s;
        const b = offset + r * spokes + ((s + 1) % spokes);
        const c = a + spokes;
        const d = b + spokes;
        if (side > 0) index.push(a, c, b, b, c, d);
        else index.push(a, b, c, b, d, c);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const body = kit.mesh(geometry, kit.chrome, null, group);
  body.userData.edgeAngle = 12;
  const ring = kit.mesh(new THREE.TorusGeometry(1.62, 0.045, 20, 160), kit.chrome, null, group);
  ring.userData.edgeAngle = 10;
  return {
    group,
    update({ time, frame, react }) {
      body.scale.set(1 + frame.env.hit * 0.05 * react, 1 + frame.env.hit * 0.05 * react, 1 + frame.env.sub * 0.8 * react);
      ring.rotation.set(1.25 + Math.sin(time * 0.31) * 0.3, time * 0.6, 0);
      ring.scale.setScalar(1 + frame.env.kick * 0.09 * react);
    },
  };
}

export function blob(kit) {
  const group = new THREE.Group();
  const source = new THREE.IcosahedronGeometry(1, 30);
  // Weld the icosphere so normals are smooth.
  const map = new Map();
  const points = [];
  const index = [];
  const p = source.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
    if (!map.has(key)) { map.set(key, points.length / 3); points.push(p.getX(i), p.getY(i), p.getZ(i)); }
    index.push(map.get(key));
  }
  source.dispose();
  const unit = new Float32Array(points);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex(index);
  const body = kit.mesh(geometry, kit.chrome, null, group);
  body.userData.fluid = true; // keeps changing shape, so "wire" is drawn as scanlines
  body.frustumCulled = false;
  const drops = [0, 1, 2].map(() => kit.mesh(new THREE.SphereGeometry(1, 40, 28), kit.chrome, null, group));
  for (const drop of drops) drop.userData.fluid = true;
  return {
    group,
    update({ time, frame, react }) {
      const out = geometry.attributes.position.array;
      const { sub, mid, high, hit } = frame.env;
      const t = time * 0.7;
      const big = 0.085 + sub * 0.13 * react;
      const small = 0.022 + mid * 0.07 * react;
      const tiny = (high * 0.016 + hit * 0.012) * react;
      for (let i = 0; i < unit.length; i += 3) {
        const x = unit[i], y = unit[i + 1], z = unit[i + 2];
        const r = 1.62
          + big * (Math.sin(x * 2.1 + t) * Math.cos(y * 1.7 - t * 0.8) + Math.sin(z * 2.3 - t * 1.1 + y * 1.2))
          + small * (Math.sin(y * 5.1 + t * 1.9 + x * 2.0) + Math.cos(z * 4.7 - t * 1.6))
          + tiny * Math.sin(x * 13 + t * 5) * Math.sin(y * 12 - t * 4) * Math.sin(z * 14);
        out[i] = x * r; out[i + 1] = y * r; out[i + 2] = z * r;
      }
      geometry.attributes.position.needsUpdate = true;
      geometry.computeVertexNormals();
      drops.forEach((drop, i) => {
        const a = time * (0.5 + i * 0.17) + i * 2.1;
        const away = 2.05 + Math.sin(time * 0.6 + i) * 0.25 + hit * 0.25 * react;
        drop.position.set(Math.cos(a) * away, Math.sin(a * 0.8 + i) * 0.9, Math.sin(a) * away);
        drop.scale.setScalar(0.11 + i * 0.05 + sub * 0.05 * react);
      });
    },
  };
}

export function bust(kit) {
  const group = new THREE.Group();
  const { radius, rows, angles } = bakeHead(180, 200);
  const positions = [];
  const normals = [];
  const index = [];
  const S = 1.36;
  const e = 0.004;
  for (let r = 0; r < rows; r++) {
    const y = HEAD_BOTTOM + ((HEAD_TOP - HEAD_BOTTOM) * r) / (rows - 1);
    const zc = headAxis(y);
    for (let a = 0; a < angles; a++) {
      const th = (a / angles) * Math.PI * 2;
      const R = radius[r * angles + a];
      const x = Math.sin(th) * R;
      const z = zc + Math.cos(th) * R;
      positions.push(x * S, (y + 0.3) * S, z * S);
      const n = new THREE.Vector3(
        headDistance(x + e, y, z) - headDistance(x - e, y, z),
        headDistance(x, y + e, z) - headDistance(x, y - e, z),
        headDistance(x, y, z + e) - headDistance(x, y, z - e),
      ).normalize();
      normals.push(n.x, n.y, n.z);
      if (r + 1 < rows) {
        const b = (a + 1) % angles;
        const i = r * angles;
        index.push(i + a, i + b, i + angles + a, i + b, i + angles + b, i + angles + a);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setIndex(index);
  const skin = kit.patch(new THREE.MeshPhysicalMaterial({ color: 0xb9bdc6, metalness: 0.92, roughness: 0.2, clearcoat: 0.6, clearcoatRoughness: 0.1 }));
  const body = kit.mesh(geometry, skin, null, group);
  // Contours instead of facets: slices of the head, with a few meridians.
  const contours = [];
  const link = (i, j) => contours.push(...positions.slice(i * 3, i * 3 + 3), ...positions.slice(j * 3, j * 3 + 3));
  for (let r = 0; r < rows; r += 5) for (let a = 0; a < angles; a += 2) link(r * angles + a, r * angles + ((a + 2) % angles));
  for (let a = 0; a < angles; a += 10) for (let r = 0; r + 2 < rows; r += 2) link(r * angles + a, (r + 2) * angles + a);
  body.userData.edges = new Float32Array(contours);
  const plinth = kit.mesh(new THREE.CylinderGeometry(1.62, 1.74, 0.16, 96), skin, [0, -2.33, -0.42], group);
  plinth.scale.z = 0.52;
  return {
    group,
    update({ frame, react }) {
      group.position.y = frame.env.sub * 0.05 * react;
    },
  };
}

export { annulus, diffraction, extrude };
