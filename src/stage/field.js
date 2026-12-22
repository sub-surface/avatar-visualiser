/**
 * field.js: draws the signal. One instanced quad per line segment, expanded in
 * screen space, so line weight is the same at 480p, in preview and at 4K. A
 * depth-only skin under the lines hides whatever is behind them.
 */
import * as THREE from 'three';
import { bakeHead, headAxis, HEAD_BOTTOM, HEAD_TOP } from './head.js';
import { FIELD_INDEX, FIELD_INFO, SHAPES_GLSL } from './field-shapes.js';
import { ROWS } from './history.js';

const COMMON = /* glsl */ `
precision highp float;
precision highp int;
uniform sampler2D tSignal;
uniform sampler2D tHead;
uniform int uModeA;
uniform int uModeB;
uniform float uMix;
uniform vec4 uTraitsA; // closed, waveform, towers, scope
uniform vec4 uTraitsB;
uniform float uHead;
uniform float uSpan;
uniform float uRows;
uniform float uCols;
uniform float uDisplace;
uniform float uContrast;
uniform float uRange;
uniform float uStereo;
uniform float uScale;
uniform float uLift;
uniform float uShape;
uniform float uTwist;
uniform float uCurl;
uniform float uSymmetry;
uniform float uMotion;
${SHAPES_GLSL}

vec4 signalAt(float u, float r) {
  return texture(tSignal, vec2(clamp(u, 0.001, 0.999), (uHead + r * uSpan + 0.5) / ${ROWS}.0));
}

/** x: displacement, y: right minus left, z: brightness 0..1 */
vec3 readSignal(vec4 traits, float x, float r) {
  if (traits.z > 0.5) {
    // Towers: whole cells rise together, with streets between them.
    vec2 cell = vec2(16.0, max(4.0, floor(16.0 * min(1.0, uRows / 48.0))));
    vec2 q = vec2(x, r) * cell;
    vec2 f = abs(fract(q) - 0.5);
    float inside = step(max(f.x, f.y), 0.36);
    x = (floor(q.x) + 0.5) / cell.x;
    r = (floor(q.y) + 0.5) / cell.y;
    vec4 v = signalAt(abs(x * 2.0 - 1.0) * uRange, r);
    float level = mix((v.r + v.g) * 0.5, x < 0.5 ? v.r : v.g, min(1.0, abs(uStereo)));
    level = pow(level, 1.0 + uContrast * 3.0) * (1.0 + uContrast * 0.5) * inside;
    return vec3(level * uDisplace, 0.0, level);
  }
  if (traits.y > 0.5) {
    vec2 w;
    if (traits.x > 0.5) {
      // Loop: fade the tail into a copy of the head so the ends agree.
      w = signalAt(0.15 + 0.85 * x, r).ba;
      w = mix(w, signalAt(0.15 + 0.85 * (x - 1.0), r).ba, smoothstep(0.85, 1.0, x));
    } else {
      w = signalAt(x, r).ba;
    }
    float side = r < 0.5 ? w.x : w.y;
    float v = mix((w.x + w.y) * 0.5, side, min(1.0, abs(uStereo)) * 0.5);
    return vec3(v * uDisplace * 1.5, (w.y - w.x) * uStereo, min(1.0, abs(v) * 1.8));
  }
  vec4 v = signalAt(abs(x * 2.0 - 1.0) * uRange, r);
  float side = (x < 0.5) == (uStereo >= 0.0) ? v.r : v.g;
  float level = mix((v.r + v.g) * 0.5, side, min(1.0, abs(uStereo)));
  level = pow(level, 1.0 + uContrast * 3.0) * (1.0 + uContrast * 0.5);
  return vec3(level * uDisplace, (v.g - v.r) * uStereo * 0.6, level);
}

vec4 pointFor(int mode, vec4 traits, float x, float r) {
  if (traits.w > 0.5) {
    // Vectorscope: the stereo image itself is the shape.
    float k = 0.006;
    vec2 w = (signalAt(x * 0.6, r).ba * 2.0 + signalAt(x * 0.6 + k, r).ba + signalAt(x * 0.6 - k, r).ba) * 0.25 * uDisplace;
    vec3 p = vec3((w.y - w.x) * (0.9 + abs(uStereo) * 0.6), (w.x + w.y) * 0.72, 0.0) * 4.6;
    p.xy = turn(r * uTwist + uMotion * 0.4) * p.xy;
    p.z = -r * (5.0 + uShape * 4.0);
    return vec4(p * uScale + vec3(0.0, uLift, 0.0), min(1.0, length(w) * 1.4));
  }
  vec3 v = readSignal(traits, x, r);
  return vec4(shapePoint(mode, x, r, v.x, v.y, uMotion), v.z);
}

vec4 fieldPoint(vec2 g) {
  vec4 a = pointFor(uModeA, uTraitsA, g.x, g.y);
  if (uMix <= 0.0001) return a;
  vec4 b = pointFor(uModeB, uTraitsB, g.x, g.y);
  return mix(a, b, uMix);
}
`;

const LINE_VERTEX = /* glsl */ `
${COMMON}
uniform vec2 uResolution;
uniform float uWeight;
uniform int uStyle;      // 0 lines, 1 mesh, 2 ribs, 3 points
uniform float uRibs;
uniform float uWobble;
out vec3 vData;          // energy, history, view distance
out float vAcross;
out float vWidth;
flat out float vThin;

vec4 project(vec3 p, out float dist) {
  vec4 view = modelViewMatrix * vec4(p, 1.0);
  dist = -view.z;
  // Clip behind-camera ends against the near plane instead of letting them flip.
  view.z = min(view.z, -0.05);
  vec4 clip = projectionMatrix * view;
  if (uWobble > 0.0) {
    vec2 grid = uResolution * mix(1.0, 0.18, uWobble);
    clip.xy = floor(clip.xy / clip.w * grid * 0.5 + 0.5) / (grid * 0.5) * clip.w;
  }
  return clip;
}

void main() {
  int id = gl_InstanceID;
  int cols = int(uCols);
  int rows = int(uRows);
  vec2 g0, g1;
  bool dots = uStyle == 3;
  int across = uStyle == 2 ? 0 : rows * cols;
  if (dots) {
    g0 = g1 = vec2((float(id % cols) + 0.5) / uCols, float(id / cols) / max(1.0, uRows - 1.0));
  } else if (id < across) {
    float r = float(id / cols) / max(1.0, uRows - 1.0);
    float c = float(id % cols);
    g0 = vec2(c / uCols, r);
    g1 = vec2((c + 1.0) / uCols, r);
  } else {
    id -= across;
    float c = (floor(float(id / (rows - 1)))) / uRibs;
    float k = float(id % (rows - 1));
    g0 = vec2(c, k / (uRows - 1.0));
    g1 = vec2(c, (k + 1.0) / (uRows - 1.0));
  }
  vec4 a = fieldPoint(g0);
  float da, db;
  vec4 ca = project(a.xyz, da);
  vec2 corner = position.xy; // x: 0..1 along, y: -1..1 across
  float px = uWeight * uResolution.y / 1080.0;
  float energy;

  if (dots) {
    float size = max(1.0, px * (1.1 + a.w * 2.4));
    gl_Position = ca;
    gl_Position.xy += (corner * vec2(2.0, 1.0) - vec2(1.0, 0.0)) * size / uResolution * ca.w;
    vAcross = 0.0;
    vWidth = 1.0;
    vThin = min(1.0, px);
    vData = vec3(a.w, g0.y, da);
    return;
  }

  vec4 b = fieldPoint(g1);
  vec4 cb = project(b.xyz, db);
  vec2 sa = ca.xy / ca.w * uResolution * 0.5;
  vec2 sb = cb.xy / cb.w * uResolution * 0.5;
  vec2 along = sb - sa;
  float len = length(along);
  along = len > 1e-4 ? along / len : vec2(1.0, 0.0);
  vec2 normal = vec2(-along.y, along.x);
  float halfWidth = max(px, 1.0) * 0.5 + 0.5;
  vec4 c = corner.x < 0.5 ? ca : cb;
  // Overlap neighbours by half a width so joins stay closed on sharp turns.
  vec2 offset = normal * corner.y * halfWidth + along * (corner.x * 2.0 - 1.0) * max(px, 1.0) * 0.3;
  gl_Position = c + vec4(offset * 2.0 / uResolution * c.w, 0.0, 0.0);
  if (da < 0.05 && db < 0.05) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vAcross = corner.y * halfWidth;
  vWidth = max(px, 1.0) * 0.5;
  vThin = clamp(px, 0.62, 1.0);
  vData = corner.x < 0.5 ? vec3(a.w, g0.y, da) : vec3(b.w, g1.y, db);
}
`;

const LINE_FRAGMENT = /* glsl */ `
precision highp float;
uniform vec3 uInk;
uniform vec3 uPeak;
uniform vec3 uBase;
uniform float uOpacity;
uniform float uGlow;
uniform float uFog;
uniform float uFogScale;
uniform float uFade;
in vec3 vData;
in float vAcross;
in float vWidth;
flat in float vThin;
layout(location = 0) out vec4 outColor;
void main() {
  float edge = clamp(vWidth - abs(vAcross) + 0.5, 0.0, 1.0);
  float e = clamp(vData.x, 0.0, 1.0);
  vec3 colour = mix(uInk, uPeak, smoothstep(0.12, 0.72, e));
  float lift = 0.88 + e * (0.35 + uGlow * 2.2);
  float away = 1.0 - exp(-max(0.0, vData.z / uFogScale - 0.45) * uFog * 2.4);
  float alpha = uOpacity * edge * vThin * mix(1.0, 1.0 - vData.y * 0.85, uFade);
  colour = mix(colour * lift, uBase, away * 0.9);
  alpha *= 1.0 - away * 0.55;
  if (alpha < 0.003) discard;
  outColor = vec4(colour * alpha, alpha);
}
`;

const SKIN_VERTEX = /* glsl */ `
${COMMON}
uniform vec2 uCells;
out float vDistance;
out float vEnergy;
void main() {
  int cols = int(uCells.x);
  vec2 cell = vec2(float(gl_InstanceID % cols), float(gl_InstanceID / cols));
  vec4 p = fieldPoint((cell + position.xy) / uCells);
  vec4 view = modelViewMatrix * vec4(p.xyz, 1.0);
  vDistance = -view.z;
  vEnergy = p.w;
  gl_Position = projectionMatrix * view;
}
`;

const SKIN_FRAGMENT = /* glsl */ `
precision highp float;
uniform vec3 uBase;
uniform vec3 uInk;
uniform float uSolid;
in float vDistance;
in float vEnergy;
layout(location = 0) out vec4 outColor;
void main() {
  outColor = vec4((uBase * 0.8 + uInk * (0.0015 + vEnergy * 0.012)) * uSolid, uSolid);
}
`;

const traitsFor = (field, source) => [
  FIELD_INFO[field].closed ? 1 : 0,
  source === 'waveform' ? 1 : 0,
  field === 'towers' ? 1 : 0,
  field === 'scope' ? 1 : 0,
];

const STYLE_INDEX = { lines: 0, mesh: 1, ribs: 2, points: 3 };

function headTexture() {
  const { radius, rows, angles } = bakeHead();
  const data = new Uint16Array(rows * angles * 2);
  for (let r = 0; r < rows; r++) {
    const centre = headAxis(HEAD_BOTTOM + ((HEAD_TOP - HEAD_BOTTOM) * r) / (rows - 1));
    for (let a = 0; a < angles; a++) {
      const i = r * angles + a;
      data[i * 2] = THREE.DataUtils.toHalfFloat(radius[i]);
      data[i * 2 + 1] = THREE.DataUtils.toHalfFloat(centre);
    }
  }
  const texture = new THREE.DataTexture(data, angles, rows, THREE.RGFormat, THREE.HalfFloatType);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

export class SignalField {
  constructor(history) {
    this.history = history;
    this.group = new THREE.Group();
    this.group.name = 'field';
    const shared = {
      tSignal: { value: history.texture },
      tHead: { value: null },
      uModeA: { value: 0 }, uModeB: { value: 0 }, uMix: { value: 0 },
      uTraitsA: { value: new THREE.Vector4() }, uTraitsB: { value: new THREE.Vector4() },
      uInk: { value: new THREE.Color() }, uPeak: { value: new THREE.Color() }, uBase: { value: new THREE.Color() },
    };
    for (const name of ['uHead', 'uSpan', 'uRows', 'uCols', 'uDisplace', 'uContrast', 'uRange', 'uStereo', 'uScale', 'uLift', 'uShape', 'uTwist', 'uCurl', 'uSymmetry', 'uMotion']) {
      shared[name] = { value: 0 };
    }
    this.uniforms = {
      ...shared,
      uResolution: { value: new THREE.Vector2(1920, 1080) },
      uWeight: { value: 1.4 }, uStyle: { value: 0 }, uRibs: { value: 32 }, uWobble: { value: 0 },
      uOpacity: { value: 1 }, uGlow: { value: 0.5 }, uFog: { value: 0.2 }, uFogScale: { value: 12 }, uFade: { value: 0.4 },
      uCells: { value: new THREE.Vector2(128, 64) }, uSolid: { value: 1 },
    };

    const quad = new THREE.InstancedBufferGeometry();
    quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    this.lineMaterial = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: LINE_VERTEX, fragmentShader: LINE_FRAGMENT, uniforms: this.uniforms,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    });
    this.lines = new THREE.Mesh(quad, this.lineMaterial);

    const cell = new THREE.InstancedBufferGeometry();
    cell.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3));
    cell.setIndex([0, 1, 2, 0, 2, 3]);
    const skin = (more) => new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: SKIN_VERTEX, fragmentShader: SKIN_FRAGMENT, uniforms: this.uniforms,
      transparent: true, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 6,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      ...more,
    });
    // Depth first, then colour on the nearest surface only. In one pass a
    // see-through skin shows its own far side wherever that happened to draw first.
    this.depthMaterial = skin({ colorWrite: false });
    this.skinMaterial = skin({ depthWrite: false });
    this.depth = new THREE.Mesh(cell, this.depthMaterial);
    this.skin = new THREE.Mesh(cell, this.skinMaterial);

    for (const mesh of [this.depth, this.skin, this.lines]) {
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }
    this.depth.renderOrder = 0.5;
    this.skin.renderOrder = 1;
    this.lines.renderOrder = 2;
  }

  /** Do any slow, once-only work a field needs. */
  prepare(field) {
    const { tHead } = this.uniforms;
    if (field === 'head' && !tHead.value) tHead.value = headTexture();
  }

  /** @param {object} state resolved scene @param {object} frame signal frame */
  update(state, frame, { width, height, distance }) {
    const from = state.previous?.field ?? state.field;
    const to = state.field;
    // "none" has no geometry: hold the other shape and fade instead.
    const a = from === 'none' ? to : from;
    const b = to === 'none' ? from : to;
    this.group.visible = !(a === 'none' && b === 'none');
    if (!this.group.visible) return;
    let presence = 1;
    if (from === 'none' && to !== 'none') presence = state.mix;
    if (to === 'none' && from !== 'none') presence = 1 - state.mix;

    const u = this.uniforms;
    if (a === 'head' || b === 'head') this.prepare('head');
    u.uModeA.value = FIELD_INDEX[a];
    u.uModeB.value = FIELD_INDEX[b];
    u.uMix.value = a === b ? 0 : state.mix;
    u.uTraitsA.value.fromArray(traitsFor(a, state.source));
    u.uTraitsB.value.fromArray(traitsFor(b, state.source));
    u.uHead.value = this.history.head - this.history.scroll;
    u.uSpan.value = 4 + state.history * (ROWS - 12);
    // Strands and scopes turn to static with a full stack of rows.
    const sparse = ['scope', 'helix'].includes(to === 'none' ? from : to);
    const rows = Math.max(2, Math.round(sparse ? Math.min(state.rows / 5, 18) : state.rows));
    const cols = Math.max(8, Math.round(state.detail));
    u.uRows.value = rows;
    u.uCols.value = cols;
    u.uDisplace.value = state.displace * presence;
    u.uContrast.value = state.contrast;
    u.uRange.value = state.range;
    u.uStereo.value = state.stereo;
    u.uScale.value = state.fieldScale * (0.6 + 0.4 * presence);
    u.uLift.value = state.fieldLift;
    u.uShape.value = state.shape;
    u.uTwist.value = state.twist;
    u.uCurl.value = state.curl;
    u.uSymmetry.value = state.symmetry;
    u.uMotion.value = frame.time * state.flow * 0.5;
    u.uInk.value.set(state.inkNow ?? state.ink);
    u.uPeak.value.set(state.peakNow ?? state.peak);
    u.uBase.value.set(state.base);
    u.uResolution.value.set(width, height);
    u.uWeight.value = state.weight;
    u.uWobble.value = state.wobble;
    u.uOpacity.value = state.opacity * presence;
    u.uGlow.value = state.glow;
    u.uFog.value = state.fog;
    u.uFogScale.value = Math.max(4, distance);

    const style = STYLE_INDEX[state.style];
    const ribs = Math.max(4, Math.min(cols, Math.round(rows * 0.9)));
    u.uStyle.value = style;
    u.uRibs.value = ribs;
    const across = rows * cols;
    const down = (ribs + 1) * (rows - 1);
    this.lines.geometry.instanceCount = style === 1 ? across + down : style === 2 ? down : across;

    const info = FIELD_INFO[state.mix > 0.5 ? b : a];
    const solid = info.fill && style !== 3 ? state.solid * presence : 0;
    this.skin.visible = this.depth.visible = solid > 0.02;
    u.uSolid.value = solid;
    const cellsX = cols > 256 ? Math.round(cols / 2) : cols;
    const cellsY = (a === 'towers' || b === 'towers') ? Math.max(rows - 1, 96) : Math.max(24, Math.min(160, rows - 1));
    u.uCells.value.set(cellsX, cellsY);
    this.skin.geometry.instanceCount = cellsX * cellsY;
  }

  dispose() {
    this.lines.geometry.dispose();
    this.skin.geometry.dispose();
    this.lineMaterial.dispose();
    this.skinMaterial.dispose();
    this.depthMaterial.dispose();
    this.uniforms.tHead.value?.dispose();
  }
}
