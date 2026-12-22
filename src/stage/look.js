/**
 * look.js: from HDR scene to finished picture.
 *
 *   scene → bloom → grade → trails → signal (tape, raster, dither) → present (tube, scale)
 *
 * Everything before `present` runs at the internal resolution, so a 480-line
 * look is really drawn with 480 lines.
 */
import * as THREE from 'three';

const VERTEX = /* glsl */ `
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const HEAD = /* glsl */ `
precision highp float;
in vec2 vUv;
layout(location = 0) out vec4 outColor;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;

const DOWN = `${HEAD}
uniform sampler2D tMap; uniform vec2 uTexel; uniform float uThreshold; uniform float uFirst;
vec3 tap(vec2 o) { return min(texture(tMap, vUv + o * uTexel).rgb, vec3(24.0)); }
void main() {
  vec3 c = tap(vec2(0)) * 0.125;
  c += (tap(vec2(-2, 2)) + tap(vec2(2, 2)) + tap(vec2(-2, -2)) + tap(vec2(2, -2))) * 0.03125;
  c += (tap(vec2(0, 2)) + tap(vec2(-2, 0)) + tap(vec2(2, 0)) + tap(vec2(0, -2))) * 0.0625;
  c += (tap(vec2(-1, 1)) + tap(vec2(1, 1)) + tap(vec2(-1, -1)) + tap(vec2(1, -1))) * 0.125;
  if (uFirst > 0.5) { float l = luma(c); c *= smoothstep(uThreshold, uThreshold + 0.7, l) * min(1.0, 4.0 / max(l, 4.0)); }
  outColor = vec4(c, 1.0);
}`;

const UP = `${HEAD}
uniform sampler2D tMap; uniform sampler2D tAdd; uniform vec2 uTexel; uniform float uSpread;
vec3 tap(vec2 o) { return texture(tMap, vUv + o * uTexel).rgb; }
void main() {
  vec3 c = tap(vec2(0)) * 4.0;
  c += (tap(vec2(-1, 0)) + tap(vec2(1, 0)) + tap(vec2(0, 1)) + tap(vec2(0, -1))) * 2.0;
  c += tap(vec2(-1, 1)) + tap(vec2(1, 1)) + tap(vec2(-1, -1)) + tap(vec2(1, -1));
  outColor = vec4(texture(tAdd, vUv).rgb + c / 16.0 * uSpread, 1.0);
}`;

const GRADE = `${HEAD}
uniform sampler2D tScene; uniform sampler2D tBloom; uniform sampler2D tTrail;
uniform float uBloom; uniform float uTrails; uniform float uTrailZoom; uniform float uTrailTurn;
uniform float uFlash; uniform float uAspect; uniform vec3 uBase; uniform vec3 uInk;
vec3 encode(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
void main() {
  vec3 c = texture(tScene, vUv).rgb + texture(tBloom, vUv).rgb * uBloom;
  c = c * (1.0 + uFlash * 2.5) + mix(vec3(1.0), uInk, 0.35) * uFlash * uFlash * 0.75;
  // Leave the palette alone below 0.7; roll highlights off toward white above it.
  float top = max(c.r, max(c.g, c.b));
  float rolled = top < 0.7 ? top : 0.7 + 0.3 * (1.0 - exp(-(top - 0.7) / 0.62));
  c *= rolled / max(top, 1e-5);
  c = mix(c, vec3(rolled), clamp((top - 1.1) * 0.22, 0.0, 0.8));
  c = encode(clamp(c, 0.0, 1.0));
  if (uTrails > 0.001) {
    vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
    float a = uTrailTurn * 0.035;
    p = mat2(cos(a), -sin(a), sin(a), cos(a)) * p * (1.0 - uTrailZoom * 0.03);
    vec3 base = encode(uBase);
    vec3 old = texture(tTrail, p / vec2(uAspect, 1.0) + 0.5).rgb;
    old = base + (old - base) * uTrails;
    // Whichever is further from the background wins, so trails work on white too.
    float dn = length(c - base), dt = length(old - base);
    c = mix(c, old, smoothstep(-0.03, 0.05, dt - dn));
  }
  outColor = vec4(c, 1.0);
}`;

const SIGNAL = `${HEAD}
uniform sampler2D tMap; uniform sampler2D tTitles; uniform float uTitles;
uniform vec2 uSize; uniform float uFrame;
uniform float uChroma; uniform float uNoise; uniform float uBits; uniform float uDither;
uniform float uInterlace; uniform float uTracking; uniform float uJitter; uniform float uSoft;
const mat3 YIQ = mat3(0.299, 0.596, 0.211, 0.587, -0.274, -0.523, 0.114, -0.322, 0.312);
const mat3 RGB = mat3(1.0, 1.0, 1.0, 0.956, -0.272, -1.106, 0.621, -0.647, 1.703);
float bayer(vec2 p) {
  ivec2 q = ivec2(p) & 7; int v = 0;
  for (int i = 0; i < 3; i++) { int b = 2 - i; int x = (q.x >> i) & 1, y = (q.y >> i) & 1; v |= ((x ^ y) << (2 * b + 1)) | (y << (2 * b)); }
  return (float(v) + 0.5) / 64.0;
}
vec3 picture(vec2 uv) {
  vec3 c = texture(tMap, uv).rgb;
  if (uTitles > 0.5) { vec4 t = texture(tTitles, uv); c = c * (1.0 - t.a) + t.rgb; }
  return c;
}
void main() {
  vec2 uv = vUv;
  vec2 texel = 1.0 / uSize;
  float row = floor(uv.y * uSize.y);
  float field = mod(uFrame, 2.0);
  float lines = uSize.y / 480.0;

  if (uJitter > 0.001) {
    float band = floor(row / (2.0 * max(1.0, lines)));
    float n = hash(vec2(band, uFrame));
    uv.x += (n - 0.5) * 0.004 * uJitter;
    float tear = step(1.0 - 0.05 * uJitter, hash(vec2(floor(row / (18.0 * max(1.0, lines))), uFrame + 7.0)));
    uv.x += tear * (hash(vec2(uFrame, 3.0)) - 0.5) * 0.09 * uJitter;
  }
  float snow = 0.0;
  if (uTracking > 0.001) {
    // Head-switching noise along the bottom, and a loose band that rolls up the frame.
    float foot = smoothstep(0.045 * uTracking + 0.012, 0.0, uv.y);
    float roll = fract(uFrame * 0.0043);
    float bar = smoothstep(0.035, 0.0, abs(uv.y - roll)) * step(0.35, uTracking) * (uTracking - 0.35);
    float bend = foot * 0.05 + bar * 0.03;
    uv.x += bend * (hash(vec2(row, uFrame)) - 0.35);
    snow = (foot * 0.9 + bar * 1.3) * step(0.62, hash(vec2(floor(uv.x * uSize.x / (5.0 * max(1.0, lines))), row + uFrame * 31.0)));
    float drop = step(1.0 - 0.0035 * uTracking, hash(vec2(row, uFrame * 1.7)));
    snow += drop * step(0.4, hash(vec2(floor(uv.x * 14.0), row + uFrame)));
  }
  if (uInterlace > 0.001) uv.y += (field - 0.5) * texel.y * uInterlace;

  vec3 c = picture(uv);
  if (uSoft > 0.001) c = mix(c, (picture(uv + vec2(0.0, texel.y)) + picture(uv - vec2(0.0, texel.y))) * 0.5, uSoft * 0.5);
  if (uChroma > 0.001) {
    // Tape keeps brightness sharp and smears colour to the right.
    vec3 q = YIQ * c;
    vec2 iq = vec2(0.0); float total = 0.0;
    float reach = uChroma * uSize.x * 0.0052;
    for (int i = 0; i < 9; i++) {
      float t = float(i) / 8.0; float w = exp(-t * 2.2);
      iq += (YIQ * picture(uv - vec2((t * 2.0 - 0.35) * reach * texel.x, 0.0))).yz * w; total += w;
    }
    q.yz = mix(q.yz, iq / total, min(1.0, uChroma * 1.6));
    float ring = q.x - (YIQ * picture(uv - vec2(texel.x * 1.6 * max(1.0, lines), 0.0))).x;
    q.x += ring * uChroma * 0.28;
    c = RGB * q;
  }
  if (uNoise > 0.001) {
    vec2 g = floor(vUv * uSize / max(1.0, lines * 0.75));
    float n = hash(g + uFrame * 13.7) + hash(g * 1.3 + uFrame * 7.1) - 1.0;
    float streak = hash(vec2(floor(g.x * 0.22) + uFrame, g.y)) - 0.5;
    c += (n * 0.16 + streak * 0.07 * step(0.15, uNoise)) * uNoise * (1.0 - 0.45 * luma(c));
  }
  c += snow;
  if (uBits < 7.5 || uDither > 0.001) {
    float levels = exp2(uBits) - 1.0;
    c += (bayer(vUv * uSize) - 0.5) * uDither / levels;
    c = floor(clamp(c, 0.0, 1.0) * levels + 0.5) / levels;
  }
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const PRESENT = `${HEAD}
uniform sampler2D tMap; uniform sampler2D tTitles; uniform float uTitles;
uniform vec2 uSize; uniform vec2 uOutput; uniform float uFrame;
uniform float uScanlines; uniform float uCurve; uniform float uVignette; uniform float uAspect;
vec3 sharp(vec2 uv) {
  vec2 scale = uOutput / uSize;
  if (scale.x < 1.01) return texture(tMap, uv).rgb;
  // Bilinear only across the pixel edge: crisp pixels without shimmer.
  vec2 p = uv * uSize;
  vec2 f = fract(p) - 0.5;
  vec2 region = 0.5 - 0.5 / scale;
  f = (f - clamp(f, -region, region)) * scale + 0.5;
  return texture(tMap, (floor(p) + f) / uSize).rgb;
}
void main() {
  vec2 uv = vUv;
  float mask = 1.0;
  if (uCurve > 0.001) {
    vec2 d = uv - 0.5;
    uv = 0.5 + d * (1.0 + dot(d, d) * uCurve * 0.42) * (1.0 - uCurve * 0.045);
    vec2 e = abs(uv - 0.5) - 0.5;
    vec2 px = 1.5 / uOutput;
    float corner = 0.03 * uCurve;
    float edge = length(max(e * vec2(uAspect, 1.0) + corner, 0.0)) - corner;
    mask = smoothstep(px.y, -px.y, edge);
  }
  vec3 c = sharp(uv);
  if (uScanlines > 0.001) {
    float lines = uSize.y < 600.0 ? uSize.y : uOutput.y / max(3.0, floor(uOutput.y / 360.0));
    float l = luma(c);
    float s = 0.5 + 0.5 * cos((uv.y * lines - 0.5) * 6.2831853);
    float beam = mix(0.42, 0.86, l);
    float visible = smoothstep(1.4, 2.2, uOutput.y / lines);
    c *= mix(1.0, mix(beam, 1.16, s), uScanlines * visible);
    // Aperture grille.
    float grille = max(1.0, floor(uOutput.y / 1080.0 + 0.5));
    float k = mod(floor(gl_FragCoord.x / grille), 3.0);
    vec3 stripe = vec3(k < 0.5 ? 1.0 : 0.72, k > 0.5 && k < 1.5 ? 1.0 : 0.72, k > 1.5 ? 1.0 : 0.72);
    c *= mix(vec3(1.0), stripe * 1.2, uScanlines * 0.55);
  }
  if (uTitles > 0.5) { vec4 t = texture(tTitles, uv); c = c * (1.0 - t.a) + t.rgb; }
  vec2 v = (vUv - 0.5) * vec2(mix(1.0, uAspect, 0.35), 1.0);
  c *= 1.0 - uVignette * smoothstep(0.18, 0.95, length(v) * 1.25) * 0.85;
  // A whisper of noise so dark gradients don't band in 8-bit video.
  c += (hash(gl_FragCoord.xy + uFrame) - 0.5) / 255.0;
  outColor = vec4(c * mask, 1.0);
}`;

const makeUniforms = (names) => Object.fromEntries(names.map((name) => [name, { value: 0 }]));

function material(fragmentShader) {
  const names = [...fragmentShader.matchAll(/uniform (\w+) (\w+);/g)];
  const uniforms = makeUniforms(names.map((m) => m[2]));
  for (const [, type, name] of names) {
    if (type === 'vec2') uniforms[name].value = new THREE.Vector2();
    if (type === 'vec3') uniforms[name].value = new THREE.Color();
    if (type === 'sampler2D') uniforms[name].value = null;
  }
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false });
}

const BLOOM_LEVELS = 5;
const SHORT_SIDE = { 480: 480, 240: 240, 144: 144 };

/** Size the scene is actually drawn at. */
export function internalSize(resolution, width, height) {
  const short = SHORT_SIDE[resolution];
  const scale = short ? Math.min(1, short / Math.min(width, height)) : 1;
  const even = (n) => Math.max(2, Math.round((n * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}

export class LookPipeline {
  constructor(renderer) {
    this.renderer = renderer;
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.down = material(DOWN);
    this.up = material(UP);
    this.grade = material(GRADE);
    this.signal = material(SIGNAL);
    this.present = material(PRESENT);
    this.targets = null;
    this.trailIndex = 0;
    this.heldFrame = null;
  }

  allocate(width, height, samples) {
    const t = this.targets;
    if (t && t.width === width && t.height === height && t.samples === samples) return;
    this.release();
    const half = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    const make = (w, h, options) => new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), options);
    const chain = [];
    for (let i = 1; i <= BLOOM_LEVELS; i++) chain.push(make(width >> i, height >> i, half));
    this.targets = {
      width, height, samples,
      // Nothing reads the depth afterwards, and resolving it is very slow on Windows.
      scene: make(width, height, { ...half, depthBuffer: true, samples, resolveDepthBuffer: false, resolveStencilBuffer: false }),
      down: chain,
      up: chain.slice(0, -1).map((c) => make(c.width, c.height, half)),
      trail: [make(width, height, half), make(width, height, half)],
      signal: make(width, height, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false }),
    };
    this.reset();
  }

  /** Forget trails and held frames (after a seek, or before an export). */
  reset() {
    this.heldFrame = null;
    this.fresh = true;
    if (!this.targets) return;
    const previous = this.renderer.getRenderTarget();
    for (const target of this.targets.trail) {
      this.renderer.setRenderTarget(target);
      this.renderer.clear();
    }
    this.renderer.setRenderTarget(previous);
  }

  pass(mat, target) {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.camera);
  }

  /**
   * @param {(target) => void} drawScene renders the 3D scene into the target
   * @param {object} state resolved scene
   * @param {{time:number, dt:number, frameIndex:number, titles:THREE.Texture|null, titlesInSignal:boolean, width:number, height:number, still?:boolean}} options `still`: time has stopped
   */
  render(drawScene, state, { time, dt, frameIndex, titles, titlesInSignal, width, height, still = false }) {
    const size = internalSize(state.resolution, width, height);
    // Low-res looks keep their jaggies: that is the look.
    this.allocate(size.width, size.height, state.resolution === 'full' ? 4 : 0);
    const t = this.targets;
    const renderer = this.renderer;
    const autoClear = renderer.autoClear;

    const cadence = state.cadence === 'full' ? 0 : Number(state.cadence);
    const held = cadence ? Math.floor(time * cadence + 1e-4) : null;
    // Standing still, every draw is wanted: something was just edited. Trails keep
    // running then, so what was there before fades instead of sticking.
    if (held === null || held !== this.heldFrame || still) {
      this.heldFrame = held;
      const step = still ? 4 / 60 : held === null ? dt : 1 / cadence;
      const shownFrame = held === null ? frameIndex : held;
      renderer.autoClear = true;
      renderer.setRenderTarget(t.scene);
      renderer.clear();
      drawScene(t.scene);

      renderer.autoClear = false;
      const d = this.down.uniforms;
      let source = t.scene;
      const bright = luminance(state.base);
      for (let i = 0; i < t.down.length; i++) {
        d.tMap.value = source.texture;
        d.uTexel.value.set(1 / source.width, 1 / source.height);
        d.uFirst.value = i === 0 ? 1 : 0;
        d.uThreshold.value = 0.32 + bright * 1.1;
        this.pass(this.down, t.down[i]);
        source = t.down[i];
      }
      const u = this.up.uniforms;
      u.uSpread.value = 0.92;
      for (let i = t.up.length - 1; i >= 0; i--) {
        u.tMap.value = source.texture;
        u.tAdd.value = t.down[i].texture;
        u.uTexel.value.set(1 / source.width, 1 / source.height);
        this.pass(this.up, t.up[i]);
        source = t.up[i];
      }

      const g = this.grade.uniforms;
      const from = t.trail[this.trailIndex];
      const to = t.trail[1 - this.trailIndex];
      g.tScene.value = t.scene.texture;
      g.tBloom.value = source.texture;
      g.tTrail.value = from.texture;
      g.uBloom.value = state.bloom * 0.4;
      // The buffers start out black, which would show as a dark start on light scenes.
      g.uTrails.value = state.trails > 0.001 && !this.fresh ? Math.pow(state.trails, step * 60) : 0;
      this.fresh = false;
      g.uTrailZoom.value = state.trailZoom * step * 60;
      g.uTrailTurn.value = state.trailTurn * step * 60;
      g.uFlash.value = state.flash;
      g.uAspect.value = size.width / size.height;
      g.uBase.value.set(state.base);
      g.uInk.value.set(state.ink);
      this.pass(this.grade, to);
      this.trailIndex = 1 - this.trailIndex;

      const s = this.signal.uniforms;
      s.tMap.value = to.texture;
      s.tTitles.value = titles;
      s.uTitles.value = titles && titlesInSignal ? 1 : 0;
      s.uSize.value.set(size.width, size.height);
      s.uFrame.value = shownFrame % 4096;
      s.uChroma.value = state.chroma;
      s.uNoise.value = state.noise;
      s.uBits.value = state.bits;
      s.uDither.value = state.dither;
      s.uInterlace.value = state.interlace;
      s.uTracking.value = state.tracking;
      s.uJitter.value = state.jitter;
      s.uSoft.value = state.resolution === '480' ? 0.35 : 0;
      this.pass(this.signal, t.signal);
      renderer.autoClear = autoClear;
    }

    const p = this.present.uniforms;
    p.tMap.value = t.signal.texture;
    p.tTitles.value = titles;
    p.uTitles.value = titles && !titlesInSignal ? 1 : 0;
    p.uSize.value.set(size.width, size.height);
    p.uOutput.value.set(width, height);
    p.uFrame.value = frameIndex % 4096;
    p.uScanlines.value = state.scanlines;
    p.uCurve.value = state.curve;
    p.uVignette.value = state.vignette;
    p.uAspect.value = width / height;
    this.pass(this.present, null);
  }

  /** Compile every pass at once, without holding up the page. */
  prime(state, width, height) {
    const size = internalSize(state.resolution, width, height);
    this.allocate(size.width, size.height, state.resolution === 'full' ? 4 : 0);
    const compile = (materials, target) => {
      const batch = new THREE.Group();
      for (const m of materials) batch.add(new THREE.Mesh(this.quad.geometry, m));
      this.renderer.setRenderTarget(target);
      return this.renderer.compileAsync(batch, this.camera, this.quadScene);
    };
    const waits = [compile([this.down, this.up, this.grade, this.signal], this.targets.signal), compile([this.present], null)];
    this.renderer.setRenderTarget(null);
    return Promise.all(waits);
  }

  release() {
    const t = this.targets;
    if (!t) return;
    for (const target of [t.scene, ...t.down, ...t.up, ...t.trail, t.signal]) target.dispose();
    this.targets = null;
  }

  dispose() {
    this.release();
    this.quad.geometry.dispose();
    for (const m of [this.down, this.up, this.grade, this.signal, this.present]) m.dispose();
  }
}

const scratch = new THREE.Color();
/** Perceived brightness of a hex colour, 0..1 linear. */
export function luminance(hex) {
  scratch.set(hex);
  return scratch.r * 0.2126 + scratch.g * 0.7152 + scratch.b * 0.0722;
}
