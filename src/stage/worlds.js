/**
 * worlds.js: the space around the subject. The sky also lights the scene: the same
 * shader is rendered into the reflection map, so chrome always reflects the world it
 * is standing in. Each world compiles separately, because one shader holding all of
 * them took seconds to build on a first visit.
 */
import * as THREE from 'three';
import { WORLDS } from '../core/schema.js';
import { createRandom } from '../core/dsp.js';
import { luminance } from './look.js';

export const WORLD_INDEX = Object.freeze(Object.fromEntries(WORLDS.map((name, i) => [name, i])));

/** Is this scene's background light enough to need dark lettering? */
export const isLight = ({ world, worldAmount, base, ink }) => {
  const own = luminance(base);
  if (world === 'aqua') return own > 0.3;
  if (world === 'clouds') return luminance(ink) * Math.min(1, worldAmount) * 0.5 + own * 0.5 > 0.3;
  return own > 0.35;
};

const SKY_VERTEX = /* glsl */ `
out vec3 vDirection;
out vec4 vClip;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vDirection = world.xyz - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * world;
  gl_Position.z = gl_Position.w * 0.99999;
  vClip = gl_Position;
}
`;

const SKY_FRAGMENT = /* glsl */ `
precision highp float;
precision highp int;
uniform float uOpacity;
uniform vec3 uBase;
uniform vec3 uInk;
uniform vec3 uPeak;
uniform vec3 uForward;
uniform vec3 uEye;
uniform float uTime;
uniform float uAmount;
uniform float uPulse;
uniform float uHigh;
uniform float uEnv;
uniform float uLight;
uniform float uLightAngle;
uniform sampler2D tArt;
uniform sampler2D tImage;
uniform float uImageAspect;
uniform float uFrame;
in vec3 vDirection;
in vec4 vClip;
layout(location = 0) out vec4 outColor;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.1; a *= 0.5; }
  return v;
}
float line(float v, float w) { float f = fwidth(v); return smoothstep(w + f, w, abs(fract(v - 0.5) - 0.5)) * clamp(w / max(f, 1e-4) + 0.25, 0.0, 1.0); }

vec2 cubeUv(vec3 d, out float face) {
  vec3 a = abs(d);
  if (a.z >= a.x && a.z >= a.y) { face = d.z > 0.0 ? 0.0 : 1.0; return d.xy / a.z; }
  if (a.x >= a.y) { face = d.x > 0.0 ? 2.0 : 3.0; return d.zy / a.x; }
  face = d.y > 0.0 ? 4.0 : 5.0; return d.xz / a.y;
}

float starLayer(vec3 d, float scale, float density) {
  float face;
  vec2 p = cubeUv(d, face) * scale;
  vec2 id = floor(p);
  float h = hash(id + face * 17.0);
  if (h > density) return 0.0;
  vec2 c = vec2(hash(id + 3.1), hash(id + 9.7)) * 0.7 + 0.15;
  float r = length(fract(p) - c);
  float px = fwidth(p.x) + 1e-4;
  float size = 0.012 + 0.05 * pow(hash(id + 5.5), 9.0);
  float twinkle = 0.75 + 0.25 * sin(uTime * 3.0 + h * 900.0) + uHigh * 0.6;
  return smoothstep(size + px, size - px, r) * min(1.0, size / px) * twinkle * (0.35 + 0.65 * hash(id + 1.3));
}

vec3 worldColour(vec3 d) {
  float centre = max(0.0, dot(d, uForward));
  vec3 base = uBase;
  float up = d.y;

#if WORLD == ${WORLD_INDEX.void}
  {
    return base * mix(0.62, 1.0 + 0.9 * uAmount, pow(centre, 7.0));

  }
#elif WORLD == ${WORLD_INDEX.grid}
  {
    vec3 sky = mix(base, uPeak * 0.32, exp(-max(0.0, up) * 5.0) * uAmount);
    sky += uPeak * exp(-abs(up) * 26.0) * 0.75 * uAmount * (1.0 + uPulse);
    if (up < 0.0) {
      float t = (uEye.y + 3.2) / max(1e-4, -up);
      vec2 q = uEye.xz + d.xz * t;
      vec2 g = q * 0.42 + vec2(0.0, -uTime * 1.6);
      float l = max(line(g.x, 0.012), line(g.y, 0.012));
      float ring = exp(-pow((length(q) - fract(uTime * 0.5) * 60.0) * 0.12, 2.0)) * uPulse;
      float fade = exp(-t * 0.028);
      sky = base * 0.6 + uPeak * exp(up * 14.0) * 0.25 * uAmount;
      sky += (uInk * l * (0.8 + ring * 3.0) + uInk * ring * 0.08) * fade * uAmount;
    }
    return sky;

  }
#elif WORLD == ${WORLD_INDEX.dusk}
  {
    float h = up;
    if (h < 0.0) h = -h + 0.03 * sin(120.0 * pow(-up, 0.6) - uTime * 4.0) * smoothstep(0.0, -0.3, up);
    vec3 sky = mix(uInk * 0.95, uPeak * 0.62, smoothstep(0.0, 0.2, h));
    sky = mix(sky, base, smoothstep(0.12, 0.62, h));
    vec3 q = vec3(d.x, h, d.z);
    vec2 s = vec2(atan(q.x, -q.z), h - 0.115);
    float r = length(s);
    float disc = smoothstep(0.155, 0.152, r);
    float bands = step(0.5 + (0.5 - clamp((h - 0.02) / 0.3, 0.0, 1.0)) * 0.9, fract(h * 42.0 + uTime * 0.25) + 0.42);
    vec3 sun = mix(uPeak * 1.5, uInk * 1.9, smoothstep(0.03, 0.3, h));
    sky = mix(sky, sun, disc * mix(1.0, bands, smoothstep(0.24, 0.12, h)));
    sky += uPeak * exp(-r * 6.0) * 0.35 * (1.0 + uPulse);
    // Water: darker towards the viewer, with haze hiding the seam.
    if (up < 0.0) sky = mix(sky * vec3(0.62, 0.5, 0.6), base * 0.7, smoothstep(0.0, -0.7, up));
    sky += uInk * exp(-abs(up) * 38.0) * 0.32;
    return mix(base, sky, clamp(uAmount, 0.0, 1.0)) * max(1.0, uAmount);

  }
#elif WORLD == ${WORLD_INDEX.stars}
  {
    float face;
    vec2 p = cubeUv(d, face);
    vec2 q = vec2(atan(d.x, -d.z) * 1.2, up * 2.2);
    float n = fbm(q * 1.4 + vec2(uTime * 0.03, 0.0));
    float m = fbm(q * 2.3 + n * 2.0 - uTime * 0.02);
    vec3 c = base * 0.55;
    c += uPeak * pow(smoothstep(0.42, 0.95, m), 1.6) * 0.42 * uAmount * (1.0 + uPulse * 0.8);
    c += uInk * pow(smoothstep(0.5, 1.0, n * 0.6 + m * 0.5), 2.2) * 0.4 * uAmount;
    c += vec3(1.0, 0.97, 0.92) * (starLayer(d, 26.0, 0.32) + starLayer(d.yzx, 58.0, 0.24) * 0.6) * (0.4 + uAmount * 0.6);
    return c;

  }
#elif WORLD == ${WORLD_INDEX.slate}
  {
    float g = smoothstep(-0.55, 0.75, up);
    vec3 c = mix(mix(base, uInk, 0.34 * uAmount), base * 0.7, g);
    c = mix(c, base * 0.5, smoothstep(-0.05, -0.62, up) * 0.65);
    float floorGlow = exp(-pow((up + 0.2) * 7.0, 2.0));
    return c + uPeak * floorGlow * 0.08 * (1.0 + uPulse * 2.0);

  }
#elif WORLD == ${WORLD_INDEX.phosphor}
  {
    vec2 s = vec2(atan(d.x, -d.z) / 3.14159, asin(clamp(up, -1.0, 1.0)) / 1.5708);
    float major = max(line(s.x * 12.0, 0.012), line(s.y * 6.0, 0.012));
    float minor = max(line(s.x * 60.0, 0.03), line(s.y * 30.0, 0.03));
    float sweep = pow(1.0 - fract(s.x * 0.5 + 0.5 - uTime * 0.12), 7.0);
    vec3 c = base * 0.7 + uInk * (major * 0.22 + minor * 0.05) * uAmount;
    c += uInk * sweep * (0.05 + major * 0.35 + minor * 0.12) * uAmount * (1.0 + uPulse);
    return c;

  }
#elif WORLD == ${WORLD_INDEX.memory}
  {
    // The console's system menu: deep fog with slow columns of light in it.
    vec2 q = vec2(atan(d.x, -d.z) * 1.4, up * 1.5);
    float fogA = fbm(q * vec2(1.6, 0.9) + vec2(uTime * 0.05, -uTime * 0.03));
    float fogB = fbm(q * vec2(3.1, 0.6) - vec2(uTime * 0.04, 0.0) + fogA);
    float shafts = pow(fogB, 2.4) * exp(-pow(up * 1.5, 2.0));
    vec3 c = base * (0.45 + 0.5 * fogA);
    c += uInk * shafts * 0.62 * uAmount * (1.0 + uPulse * 0.7);
    c += uPeak * pow(fogA, 4.0) * 0.7 * uAmount;
    return c;

  }
#elif WORLD == ${WORLD_INDEX.aqua}
  {
    // Deep below, lit from above, with slow light moving through it.
    float depth = smoothstep(-0.75, 0.85, up + 0.12 * sin(d.x * 3.0 + uTime * 0.2) + 0.05 * sin(d.x * 7.0 - uTime * 0.33));
    vec3 c = mix(mix(base * 0.7, uPeak, 0.06), mix(mix(base, uPeak, 0.6), vec3(1.0), 0.22), depth);
    c += uPeak * 0.16 * pow(max(0.0, 1.0 - abs(d.x * 0.9 + 0.25 * up - 0.12 * sin(uTime * 0.15))), 3.0) * depth;
    vec2 q = vec2(atan(d.x, -d.z) * 1.6, up * 1.6);
    float grain = fwidth(q.y) * 1.5; // measured here: derivatives are undefined after a branch
    for (int i = 0; i < 3; i++) {
      float s = 2.4 + float(i) * 1.8;
      vec2 g = q * s + vec2(float(i) * 3.7, -uTime * (0.12 + 0.05 * float(i)));
      vec2 id = floor(g);
      float h = hash(id + float(i) * 31.0);
      if (h > 0.42) continue;
      vec2 o = vec2(hash(id + 2.0), hash(id + 8.0)) * 0.4 - 0.2;
      float r = length(fract(g) - 0.5 - o);
      float R = 0.1 + 0.18 * hash(id + 4.0) + uPulse * 0.03;
      float px = grain * s;
      float rim = smoothstep(R, R - px, r) * (0.12 + 0.75 * pow(min(1.0, r / R), 5.0));
      float spark = smoothstep(0.05 + px, 0.0, length(fract(g) - 0.5 - o + vec2(R * 0.35, -R * 0.4)));
      c = mix(c, vec3(1.0), (rim * 0.55 + spark * 0.8) * uAmount);
    }
    return c;

  }
#elif WORLD == ${WORLD_INDEX.clouds}
  {
    float h = abs(up) + 0.09;
    vec2 q = d.xz / h * 0.55 + vec2(uTime * 0.06, uTime * 0.1);
    float n = fbm(q + fbm(q * 0.7 + 3.0) * 0.8);
    float cover = smoothstep(0.36, 0.68, n) * smoothstep(0.0, 0.26, abs(up) + 0.06);
    vec3 sky = mix(mix(base, uInk, 0.42), base * 0.72, smoothstep(0.0, 0.6, abs(up)));
    float shade = smoothstep(0.35, 0.95, fbm(q * 1.7 + 0.35));
    vec3 cloud = mix(uInk * 1.05, mix(base, uPeak, 0.6), shade * 0.65);
    return mix(sky, cloud, cover * clamp(uAmount, 0.0, 1.0)) + uPeak * uPulse * 0.05;

  }
#elif WORLD == ${WORLD_INDEX.paper}
  {
    float g = smoothstep(-0.9, 0.35, up);
    vec3 c = mix(base * 0.8, base * 1.02, g);
    c *= mix(1.0, 0.86 + 0.14 * pow(centre, 2.0), uAmount);
    return c * (1.0 - uPulse * 0.03);

  }
#elif WORLD == ${WORLD_INDEX.art}
  {
    vec2 q = vec2(atan(d.x, -d.z), up * 1.1) * 0.55;
    q = q * mat2(0.98, -0.17, 0.17, 0.98) + vec2(sin(uTime * 0.07), cos(uTime * 0.05)) * 0.12;
    vec2 uv = abs(fract(q * 0.5 + 0.25) * 2.0 - 1.0);
    vec3 c = textureLod(tArt, uv, 5.4).rgb * 0.45 + textureLod(tArt, uv, 6.6).rgb * 0.55;
    c = mix(base, c, clamp(uAmount, 0.0, 1.0)) * mix(0.32, 0.85, pow(centre, 3.0));
    return c * (1.0 + uPulse * 0.4);
  }
#else
  vec2 uv;
  if (uEnv > 0.5) {
    // Reflections come from every side, so there it wraps around, mirrored.
    vec2 q = d.xy / max(0.2, abs(d.z)) * vec2(1.0 / max(1.0, uImageAspect), min(1.0, uImageAspect)) * 1.15;
    uv = 1.0 - abs(1.0 - mod(q * 0.5 + 0.5, 2.0));
  } else {
    // Behind the subject it fills the frame, and shifts a little as the camera turns.
    vec2 fit = uFrame > uImageAspect ? vec2(1.0, uImageAspect / uFrame) : vec2(uFrame / uImageAspect, 1.0);
    uv = 0.5 + vClip.xy / vClip.w * 0.44 * fit + uForward.xy * 0.055;
  }
  uv.y = 1.0 - uv.y; // the picture's first row is its top
  return mix(base, texture(tImage, uv).rgb, clamp(uAmount, 0.0, 1.0)) * (1.0 + uPulse * 0.25);
#endif
}

/** Studio softboxes, only seen in reflections. Chrome needs something to say. */
vec3 studio(vec3 d) {
  float a = uLightAngle;
  vec3 q = vec3(cos(a) * d.x - sin(a) * d.z, d.y, sin(a) * d.x + cos(a) * d.z);
  vec3 white = mix(vec3(1.0), uInk, 0.18);
  float key = smoothstep(0.34, 0.3, abs(q.x + 0.1)) * smoothstep(0.5, 0.56, q.y) * smoothstep(0.99, 0.94, q.y) * step(0.0, q.z + 0.5);
  float left = smoothstep(0.13, 0.11, abs(atan(q.x, q.z) + 1.25)) * smoothstep(0.75, 0.7, abs(q.y));
  float right = smoothstep(0.05, 0.04, abs(atan(q.x, q.z) - 0.95)) * smoothstep(0.85, 0.8, abs(q.y));
  float rim = smoothstep(0.1, 0.08, abs(abs(atan(q.x, q.z)) - 2.7)) * smoothstep(0.8, 0.7, abs(q.y));
  float horizon = exp(-pow((d.y + 0.03) * 16.0, 2.0));
  return white * (key * 7.0 + right * 5.0) + mix(white, uPeak, 0.55) * left * 4.2 + uPeak * rim * 3.4 + uInk * horizon * 0.35;
}

void main() {
  vec3 d = normalize(vDirection);
  vec3 c = worldColour(d);
  if (uEnv > 0.5) {
    float bright = dot(uBase, vec3(0.2126, 0.7152, 0.0722));
    // In a dark world add light; in a bright one, cut dark shapes into it.
    vec3 s = studio(d);
    c = c * mix(1.5, 0.85, smoothstep(0.1, 0.5, bright)) + s * uLight;
    c *= 1.0 - smoothstep(0.15, 0.6, bright) * smoothstep(0.02, -0.12, d.y) * smoothstep(-0.75, -0.3, d.y) * 0.8;
  }
  outColor = vec4(c * uOpacity, uOpacity);
}
`;

const CUBE_VERTEX = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime;
uniform float uPulse;
varying vec3 vNormalV;
varying vec3 vView;
varying float vDepth;
varying float vSeed;
mat3 spin(vec3 a, float t) {
  float c = cos(t), s = sin(t), k = 1.0 - c;
  return mat3(k*a.x*a.x+c, k*a.x*a.y+a.z*s, k*a.x*a.z-a.y*s, k*a.x*a.y-a.z*s, k*a.y*a.y+c, k*a.y*a.z+a.x*s, k*a.x*a.z+a.y*s, k*a.y*a.z-a.x*s, k*a.z*a.z+c);
}
void main() {
  float t = uTime * (0.1 + aSeed.w * 0.2);
  vec3 axis = normalize(aSeed.xyz * 2.0 - 1.0 + 0.01);
  mat3 m = spin(axis, t * 1.6 + aSeed.w * 6.28);
  vec3 centre = (aSeed.xyz * 2.0 - 1.0) * vec3(15.0, 8.0, 9.0);
  centre.z -= 9.0;
  centre.y = mod(centre.y + t * 1.4 + 8.0, 16.0) - 8.0;
  centre.x += sin(t + aSeed.x * 20.0) * 0.8;
  float size = 0.22 + aSeed.w * aSeed.w * 0.85 + uPulse * 0.05;
  vec4 view = viewMatrix * vec4(centre + m * position * size, 1.0);
  vNormalV = normalize(mat3(viewMatrix) * m * normal);
  vView = normalize(-view.xyz);
  vDepth = -view.z;
  vSeed = aSeed.x;
  gl_Position = projectionMatrix * view;
}
`;
const CUBE_FRAGMENT = /* glsl */ `
uniform vec3 uInk;
uniform vec3 uPeak;
uniform float uAlpha;
varying vec3 vNormalV;
varying vec3 vView;
varying float vDepth;
varying float vSeed;
void main() {
  float f = pow(1.0 - abs(dot(normalize(vNormalV), normalize(vView))), 1.7);
  float glint = pow(max(0.0, dot(reflect(-vView, normalize(vNormalV)), normalize(vec3(0.4, 0.8, 0.5)))), 24.0);
  vec3 c = mix(uInk, uPeak, vSeed) * (0.05 + f * 0.6) + glint * 1.1;
  float a = uAlpha * exp(-max(0.0, vDepth - 9.0) * 0.07);
  gl_FragColor = vec4(c * a, (0.05 + f * 0.25) * a);
}
`;

const BOXED = new Set(['memory']);

export class World {
  constructor(renderer, textures) {
    this.renderer = renderer;
    this.uniforms = {
      uOpacity: { value: 1 },
      uBase: { value: new THREE.Color() }, uInk: { value: new THREE.Color() }, uPeak: { value: new THREE.Color() },
      uForward: { value: new THREE.Vector3(0, 0, -1) }, uEye: { value: new THREE.Vector3() },
      uTime: { value: 0 }, uAmount: { value: 1 }, uPulse: { value: 0 }, uHigh: { value: 0 },
      uEnv: { value: 0 }, uLight: { value: 1 }, uLightAngle: { value: 0 },
      tArt: { value: textures.art }, tImage: { value: textures.image }, uImageAspect: { value: 1 }, uFrame: { value: 1 },
    };
    /** Second sky, drawn over the first during a morph. */
    this.over = { uOpacity: { value: 0 } };
    this.inEnv = { uEnv: { value: 1 }, uEye: { value: new THREE.Vector3() } };
    this.materials = new Map();
    const geometry = new THREE.IcosahedronGeometry(60, 3);
    const dome = (order, scene) => {
      const mesh = new THREE.Mesh(geometry);
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      scene.add(mesh);
      return mesh;
    };
    this.group = new THREE.Group();
    this.group.name = 'world';
    this.sky = dome(-10, this.group);
    this.skyOver = dome(-9, this.group);
    this.envScene = new THREE.Scene();
    this.envSky = dome(-10, this.envScene);
    this.envSkyOver = dome(-9, this.envScene);

    const cube = new THREE.InstancedBufferGeometry().copy(new THREE.BoxGeometry(1, 1, 1));
    const random = createRandom(2000);
    const seeds = new Float32Array(56 * 4).map(() => random());
    cube.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    cube.instanceCount = 56;
    this.cubes = new THREE.Mesh(cube, new THREE.ShaderMaterial({
      vertexShader: CUBE_VERTEX, fragmentShader: CUBE_FRAGMENT,
      uniforms: { uTime: this.uniforms.uTime, uPulse: this.uniforms.uPulse, uInk: this.uniforms.uInk, uPeak: this.uniforms.uPeak, uAlpha: { value: 1 } },
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }));
    this.cubes.frustumCulled = false;
    this.cubes.renderOrder = -5;
    this.group.add(this.cubes);

    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envTarget = null;
    this.envKey = '';
  }

  /** @param {string} world @param {'sky'|'over'|'env'|'envOver'} role */
  materialFor(world, role) {
    const key = `${world}/${role}`;
    if (!this.materials.has(key)) {
      const over = role === 'over' || role === 'envOver';
      this.materials.set(key, new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, vertexShader: SKY_VERTEX, fragmentShader: SKY_FRAGMENT, defines: { WORLD: WORLD_INDEX[world] },
        uniforms: { ...this.uniforms, ...(over ? this.over : {}), ...(role.startsWith('env') ? this.inEnv : {}) },
        side: THREE.BackSide, depthWrite: false, depthTest: true, transparent: over,
        ...(over ? { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor } : {}),
      }));
    }
    return this.materials.get(key);
  }

  get environment() {
    return this.envTarget?.texture ?? null;
  }

  update(state, frame, camera, forward) {
    const u = this.uniforms;
    const from = state.previous?.world ?? state.world;
    const blend = from === state.world ? 0 : state.mix;
    this.over.uOpacity.value = blend;
    this.sky.material = this.materialFor(from, 'sky');
    this.envSky.material = this.materialFor(from, 'env');
    this.skyOver.visible = this.envSkyOver.visible = blend > 0.0001;
    if (blend > 0.0001) {
      this.skyOver.material = this.materialFor(state.world, 'over');
      this.envSkyOver.material = this.materialFor(state.world, 'envOver');
    }
    u.uBase.value.set(state.base);
    u.uInk.value.set(state.inkNow ?? state.ink);
    u.uPeak.value.set(state.peakNow ?? state.peak);
    u.uForward.value.copy(forward);
    u.uEye.value.copy(camera.position);
    u.uFrame.value = camera.aspect;
    u.uTime.value = frame.time * state.worldMotion;
    u.uAmount.value = state.worldAmount;
    u.uPulse.value = frame.env.kick * state.worldReact;
    u.uHigh.value = frame.env.high * state.worldReact;
    u.uLight.value = state.light;
    u.uLightAngle.value = (state.lightAngle * Math.PI) / 180;
    this.sky.position.copy(camera.position);
    this.skyOver.position.copy(camera.position);
    const boxed = (BOXED.has(state.world) ? state.mix : 0) + (BOXED.has(from) && from !== state.world ? 1 - state.mix : 0);
    this.cubes.visible = boxed > 0.01;
    this.cubes.material.uniforms.uAlpha.value = boxed * Math.min(1, state.worldAmount);
  }

  /** Refresh reflections when what they show has changed. Costs about a millisecond. */
  updateEnvironment(state, frame, textureVersion) {
    const from = state.previous?.world ?? state.world;
    const step = state.previous ? Math.round(state.mix * 12) : 1;
    // Slow worlds drift; twice a second is plenty for a blurred reflection.
    const drift = ['memory', 'clouds', 'art', 'stars', 'aqua'].includes(state.world) ? Math.floor(frame.time * state.worldMotion * 2) : 0;
    const key = [from, state.world, step, state.base, state.ink, state.peak, state.light.toFixed(2), Math.round(state.lightAngle), state.worldAmount.toFixed(2), drift, textureVersion].join();
    if (key === this.envKey) return this.environment;
    this.envKey = key;
    const pulse = this.uniforms.uPulse.value;
    this.uniforms.uPulse.value = 0;
    const next = this.pmrem.fromScene(this.envScene, 0, 0.1, 100);
    this.uniforms.uPulse.value = pulse;
    this.envTarget?.dispose();
    this.envTarget = next;
    return this.environment;
  }

  /** Forget the rendered reflections; they went with the graphics context. */
  recover(renderer) {
    this.pmrem.dispose();
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envTarget = null;
    this.envKey = '';
  }

  dispose() {
    this.envTarget?.dispose();
    this.pmrem.dispose();
    this.sky.geometry.dispose();
    for (const material of this.materials.values()) material.dispose();
    this.cubes.geometry.dispose();
    this.cubes.material.dispose();
  }
}
