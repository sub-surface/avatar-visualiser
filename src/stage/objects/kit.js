/**
 * kit.js: shared parts bin for objects. Materials made here all understand the
 * scene's tear, wobble and finish settings, and share the artwork and the little
 * live screen.
 */
import * as THREE from 'three';

const TEAR_GLSL = /* glsl */ `
uniform float uTear; uniform float uWobble; uniform float uClock; uniform vec2 uGrid;
float tearHash(float n) { return fract(sin(n * 91.345) * 47453.5453); }
vec3 tearPoint(vec3 p) {
  if (uTear > 0.001) {
    float slice = floor(p.y * 7.0 + uClock * 3.0);
    float on = step(1.0 - uTear * 0.75, tearHash(slice + uClock * 17.0));
    p.x += on * (tearHash(slice * 3.7 + uClock) - 0.5) * uTear * 1.5;
  }
  return p;
}
vec4 wobbleClip(vec4 c) {
  if (uWobble > 0.001) { vec2 g = uGrid * mix(0.5, 0.09, uWobble); c.xy = floor(c.xy / c.w * g + 0.5) / g * c.w; }
  return c;
}
`;

const SCAN_FRAGMENT = /* glsl */ `
uniform vec3 uInk; uniform vec3 uPeak; uniform float uClock; uniform float uHit; uniform float uSweep;
varying vec3 vWorld; varying vec3 vNormalV; varying vec3 vView;
void main() {
  float lines = vWorld.y * 15.0;
  float f = fwidth(lines);
  float l = smoothstep(0.17 + f, 0.17 - f * 0.4, abs(fract(lines) - 0.5));
  float rim = pow(1.0 - abs(dot(normalize(vNormalV), normalize(vView))), 1.6);
  float sweep = exp(-pow((vWorld.y - uSweep) * 3.0, 2.0));
  float a = l * (0.3 + rim * 0.9 + sweep * 0.9) + rim * 0.12;
  gl_FragColor = vec4(mix(uInk, uPeak, clamp(rim * 0.8 + uHit * 0.4, 0.0, 1.0)) * (1.0 + sweep + uHit) * a, a * 0.85);
}
`;
const SCAN_VERTEX = /* glsl */ `
${TEAR_GLSL}
varying vec3 vWorld; varying vec3 vNormalV; varying vec3 vView;
#include <skinning_pars_vertex>
#include <morphtarget_pars_vertex>
void main() {
  #include <beginnormal_vertex>
  #include <morphnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <morphtarget_vertex>
  #include <skinning_vertex>
  vec4 w = modelMatrix * vec4(transformed, 1.0);
  w.xyz = tearPoint(w.xyz);
  vec4 v = viewMatrix * w;
  vWorld = w.xyz; vNormalV = normalMatrix * objectNormal; vView = -v.xyz;
  gl_Position = wobbleClip(projectionMatrix * v);
}
`;
const WIRE_VERTEX = /* glsl */ `
${TEAR_GLSL}
attribute vec3 aStart; attribute vec3 aEnd;
uniform vec2 uResolution; uniform float uWeight;
varying float vAcross; varying float vWide; varying float vFar;
void main() {
  vec3 a = tearPoint((modelMatrix * vec4(aStart, 1.0)).xyz);
  vec3 b = tearPoint((modelMatrix * vec4(aEnd, 1.0)).xyz);
  vec4 va = viewMatrix * vec4(a, 1.0), vb = viewMatrix * vec4(b, 1.0);
  // Lift lines just clear of the surface they lie on, by a fixed distance, so what is behind stays hidden.
  va.z = min(va.z + 0.02, -0.05); vb.z = min(vb.z + 0.02, -0.05);
  vec4 ca = wobbleClip(projectionMatrix * va), cb = wobbleClip(projectionMatrix * vb);
  vec2 sa = ca.xy / ca.w * uResolution, sb = cb.xy / cb.w * uResolution;
  vec2 d = sb - sa; float len = length(d); d = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  float px = max(1.0, uWeight * uResolution.y / 1080.0);
  vec4 c = position.x < 0.5 ? ca : cb;
  vec2 o = vec2(-d.y, d.x) * position.y * (px * 0.5 + 0.5) * 2.0 + d * (position.x * 2.0 - 1.0) * px * 0.6;
  c.xy += o / uResolution * c.w;
  gl_Position = c; vAcross = position.y * (px * 0.5 + 0.5); vWide = px * 0.5; vFar = -(position.x < 0.5 ? va.z : vb.z);
}
`;
const WIRE_FRAGMENT = /* glsl */ `
uniform vec3 uInk; uniform vec3 uPeak; uniform float uHit;
varying float vAcross; varying float vWide; varying float vFar;
void main() {
  float a = clamp(vWide - abs(vAcross) + 0.5, 0.0, 1.0);
  gl_FragColor = vec4(mix(uInk, uPeak, uHit * 0.7) * (1.0 + uHit * 1.2) * a, a);
}
`;

const PREMULTIPLIED = { transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor };

export class Kit {
  /** @param {{art: THREE.Texture, screen: THREE.Texture}} textures */
  constructor(textures) {
    this.textures = textures;
    this.uniforms = {
      uTear: { value: 0 }, uWobble: { value: 0 }, uClock: { value: 0 }, uGrid: { value: new THREE.Vector2(1920, 1080) },
      uResolution: { value: new THREE.Vector2(1920, 1080) }, uWeight: { value: 1.6 },
      uInk: { value: new THREE.Color() }, uPeak: { value: new THREE.Color() }, uBase: { value: new THREE.Color() },
      uHit: { value: 0 }, uKick: { value: 0 }, uSub: { value: 0 }, uMid: { value: 0 }, uHigh: { value: 0 }, uLevel: { value: 0 },
      uTime: { value: 0 }, uSweep: { value: 0 }, uReact: { value: 1 },
    };
    this.owned = new Set();
    this.chrome = this.patch(new THREE.MeshStandardMaterial({ color: 0xf4f6fa, metalness: 1, roughness: 0.055, envMapIntensity: 1.25 }));
    this.glass = this.patch(new THREE.MeshPhysicalMaterial({
      color: 0x0c1016, metalness: 0, roughness: 0.04, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide,
      envMapIntensity: 1.6, clearcoat: 1, clearcoatRoughness: 0.03, iridescence: 0.8, iridescenceIOR: 1.35,
    }), {
      // Fresnel opacity: clear when faced head-on, bright at the rim.
      fragment: [['#include <opaque_fragment>', `
        float facing = abs(dot(normalize(vViewPosition), normal));
        diffuseColor.a = mix(0.92, 0.12, pow(facing, 0.65)) + dot(outgoingLight, vec3(0.12));
        #include <opaque_fragment>`]],
    });
    this.scan = this.keep(new THREE.ShaderMaterial({ vertexShader: SCAN_VERTEX, fragmentShader: SCAN_FRAGMENT, uniforms: this.uniforms, side: THREE.DoubleSide, depthWrite: false, ...PREMULTIPLIED }));
    this.wire = this.keep(new THREE.ShaderMaterial({ vertexShader: WIRE_VERTEX, fragmentShader: WIRE_FRAGMENT, uniforms: this.uniforms, side: THREE.DoubleSide, depthWrite: false, ...PREMULTIPLIED }));
    this.wireSkin = this.patch(new THREE.MeshBasicMaterial({ polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2 }));
    this.wireSkin.color = this.uniforms.uBase.value;
    this.wireOpen = this.keep(new THREE.MeshBasicMaterial({ visible: false })); // lines only, for parts that are see-through anyway
    this.wireQuad = new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]);
  }

  keep(resource) {
    this.owned.add(resource);
    return resource;
  }

  /**
   * Teach a built-in material to tear and wobble.
   * `fragment`/`vertex`: lists of [chunk, replacement] pairs; `uniforms`: extra uniforms;
   * `fragmentHead`/`vertexHead`: declarations. Kit uniforms are always available by name.
   */
  patch(material, { fragment, vertex, uniforms = {}, fragmentHead = '', vertexHead = '' } = {}) {
    const shared = this.uniforms;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, shared, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${TEAR_GLSL}\n${vertexHead}`)
        .replace('#include <project_vertex>', `
          vec4 mvPosition = vec4(transformed, 1.0);
          vec4 tornWorld = modelMatrix * mvPosition;
          tornWorld.xyz = tearPoint(tornWorld.xyz);
          mvPosition = viewMatrix * tornWorld;
          gl_Position = wobbleClip(projectionMatrix * mvPosition);`);
      for (const [chunk, code] of vertex ?? []) shader.vertexShader = shader.vertexShader.replace(chunk, code);
      if (fragmentHead) shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${fragmentHead}`);
      for (const [chunk, code] of fragment ?? []) shader.fragmentShader = shader.fragmentShader.replace(chunk, code);
    };
    const key = [vertexHead, vertex, fragmentHead, fragment].flat(3).join('|');
    material.customProgramCacheKey = () => key;
    return this.keep(material);
  }

  /** Moulded plastic with a clear coat. */
  plastic(color, options = {}) {
    return this.patch(new THREE.MeshPhysicalMaterial({ color, roughness: 0.42, metalness: 0, clearcoat: 0.35, clearcoatRoughness: 0.28, ...options }));
  }

  /** Tinted see-through plastic: the translucent-console look. */
  clear(color, options = {}) {
    return this.patch(new THREE.MeshPhysicalMaterial({
      color, roughness: 0.12, transparent: true, opacity: 0.38, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.3, side: THREE.DoubleSide, depthWrite: false, ...options,
    }));
  }

  metal(color = 0xc9ccd2, options = {}) {
    return this.patch(new THREE.MeshStandardMaterial({ color, metalness: 1, roughness: 0.28, ...options }));
  }

  /** Printed artwork: follows whatever cover is loaded. Use with coverUv(). */
  label(options = {}) {
    return this.patch(new THREE.MeshPhysicalMaterial({ map: this.textures.art, roughness: 0.5, clearcoat: 0.25, clearcoatRoughness: 0.4, ...options }));
  }

  /** A lit display showing the live screen (scope, spectrum, track name). */
  display(options = {}) {
    return this.patch(new THREE.MeshPhysicalMaterial({
      color: 0x050506, emissive: 0xffffff, emissiveMap: this.textures.screen, emissiveIntensity: 1.5, roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05, ...options,
    }));
  }

  /** Self-lit indicator. Set material.emissiveIntensity from update(). */
  lamp(color, intensity = 1) {
    return this.patch(new THREE.MeshStandardMaterial({ color: 0x080808, emissive: color, emissiveIntensity: intensity, roughness: 0.4 }));
  }

  mesh(geometry, material, position, parent) {
    const mesh = new THREE.Mesh(this.keep(geometry), material);
    if (position) mesh.position.set(...position);
    parent?.add(mesh);
    return mesh;
  }

  /** Rounded slab, centred, `depth` along z. */
  slab(width, height, depth, radius = 0.12, bevel = 0.05) {
    return extrude(roundedRect(width - bevel * 2, height - bevel * 2, Math.max(0.001, radius - bevel)), depth, bevel);
  }

  /**
   * Swap every mesh in `root` to a finish. Native materials are remembered.
   * mesh.userData: `keep` (screens, labels) stays itself in chrome and glass;
   * `edgeAngle` or `edges` (Float32Array of xyz pairs) shape the wireframe;
   * `fluid` marks geometry that changes every frame.
   */
  finish(root, name) {
    root.traverse((node) => {
      if (node.userData.isWire) return;
      if (!node.isMesh) return;
      node.userData.native ??= { material: node.material, renderOrder: node.renderOrder };
      const native = node.userData.native;
      const keepsPicture = node.userData.keep; // screens and labels survive chrome and glass
      node.material = native.material;
      node.renderOrder = native.renderOrder;
      if (name === 'chrome' && !keepsPicture) node.material = this.chrome;
      if (name === 'glass' && !keepsPicture) node.material = this.glass;
      if (name === 'scan' || (name === 'wire' && node.userData.fluid)) node.material = this.scan;
      else if (name === 'wire') {
        node.material = native.material.transparent ? this.wireOpen : this.wireSkin;
        if (!node.userData.wire) node.userData.wire = this.wireFor(node);
      }
      if (node.userData.wire) node.userData.wire.visible = name === 'wire';
      if (node.material.transparent && !native.renderOrder) node.renderOrder = 4;
    });
  }

  wireFor(mesh) {
    let points = mesh.userData.edges;
    if (!points) {
      const edges = new THREE.EdgesGeometry(mesh.geometry, mesh.userData.edgeAngle ?? 24);
      points = edges.attributes.position.array;
      edges.dispose();
    }
    const count = points.length / 6;
    const geometry = this.keep(new THREE.InstancedBufferGeometry());
    geometry.setAttribute('position', new THREE.BufferAttribute(this.wireQuad, 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const data = new THREE.InstancedInterleavedBuffer(new Float32Array(points), 6);
    geometry.setAttribute('aStart', new THREE.InterleavedBufferAttribute(data, 3, 0));
    geometry.setAttribute('aEnd', new THREE.InterleavedBufferAttribute(data, 3, 3));
    geometry.instanceCount = count;
    const wire = new THREE.Mesh(geometry, this.wire);
    wire.frustumCulled = false;
    wire.renderOrder = 3;
    wire.userData.isWire = true;
    mesh.add(wire);
    return wire;
  }

  dispose() {
    for (const resource of this.owned) resource.dispose();
    this.owned.clear();
  }
}

export function roundedRect(width, height, radius, shape = new THREE.Shape()) {
  const w = width / 2;
  const h = height / 2;
  const r = Math.min(radius, w, h);
  shape.moveTo(-w + r, -h);
  shape.lineTo(w - r, -h).quadraticCurveTo(w, -h, w, -h + r);
  shape.lineTo(w, h - r).quadraticCurveTo(w, h, w - r, h);
  shape.lineTo(-w + r, h).quadraticCurveTo(-w, h, -w, h - r);
  shape.lineTo(-w, -h + r).quadraticCurveTo(-w, -h, -w + r, -h);
  return shape;
}

/** Extrude a Shape to total `depth` (bevels included), centred on z. */
export function extrude(shape, depth, bevel = 0.04, segments = 3) {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, depth - bevel * 2), bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: segments, curveSegments: 20,
  });
  geometry.translate(0, 0, -Math.max(0.001, depth - bevel * 2) / 2);
  return geometry;
}

/** Give a flat geometry UVs that crop square artwork to fill it ("cover"). */
export function coverUv(geometry) {
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  const w = max.x - min.x;
  const h = max.y - min.y;
  const side = Math.max(w, h);
  const cx = (min.x + max.x) / 2;
  const cy = (min.y + max.y) / 2;
  const { position } = geometry.attributes;
  const uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    uv[i * 2] = (position.getX(i) - cx) / side + 0.5;
    uv[i * 2 + 1] = (position.getY(i) - cy) / side + 0.5;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry;
}

/** UVs that stretch the full picture over the geometry's bounds: for displays. */
export function fitUv(geometry) {
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  const { position } = geometry.attributes;
  const uv = new Float32Array(position.count * 2);
  for (let i = 0; i < position.count; i++) {
    uv[i * 2] = (position.getX(i) - min.x) / (max.x - min.x || 1);
    uv[i * 2 + 1] = (position.getY(i) - min.y) / (max.y - min.y || 1);
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry;
}
