/**
 * hardware.js: things you could hold. Tapes, discs, cartridges and the machines
 * that play them, modelled from outlines with rounded corners and true fillets.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { coverUv, fitUv } from './kit.js';
import { diffraction } from './sculpture.js';

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;

/* ── Outlines ─────────────────────────────────────────────────────────────
   A path is a list of { x, y, nx, ny, mx, my }: a point, its outward normal, and
   the direction to move in when the whole outline grows or shrinks by one unit. */

/**
 * Round off a list of [x, y, radius] corners.
 * Closed outlines come out anticlockwise. Open ones are profiles for `lathe`:
 * listed from the front centre outwards, then back.
 */
function trace(corners, { open = false, steps = 0 } = {}) {
  let list = corners;
  if (!open) {
    let area = 0;
    for (let i = 0; i < list.length; i++) {
      const [ax, ay] = list[i];
      const [bx, by] = list[(i + 1) % list.length];
      area += ax * by - bx * ay;
    }
    if (area < 0) list = [...list].reverse();
  }
  const side = open ? -1 : 1;
  const n = list.length;
  const path = [];
  path.creases = [];
  const heading = (a, b) => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { x: (b[0] - a[0]) / length, y: (b[1] - a[1]) / length, length };
  };
  // Arcs that meet exactly repeat a point, which upsets the triangulator.
  const same = (a, x, y, nx, ny) => a && Math.abs(a.x - x) + Math.abs(a.y - y) < 1e-7 && a.nx * nx + a.ny * ny > 0.999;
  const push = (x, y, nx, ny, mx = nx, my = ny) => {
    if (!same(path[path.length - 1], x, y, nx, ny)) path.push({ x, y, nx, ny, mx, my });
  };
  for (let i = 0; i < n; i++) {
    const [x, y, radius = 0] = list[i];
    const into = open && i === 0 ? null : heading(list[(i + n - 1) % n], list[i]);
    const out = open && i === n - 1 ? null : heading(list[i], list[(i + 1) % n]);
    if (!into || !out) {
      const d = into ?? out;
      push(x, y, d.y * side, -d.x * side);
      path.creases.push({ x, y });
      continue;
    }
    const turn = Math.atan2(into.x * out.y - into.y * out.x, into.x * out.x + into.y * out.y);
    const n1 = { x: into.y * side, y: -into.x * side };
    const n2 = { x: out.y * side, y: -out.x * side };
    if (Math.abs(turn) < 0.01) { push(x, y, n1.x, n1.y); continue; }
    if (radius <= 0) {
      const k = 1 + n1.x * n2.x + n1.y * n2.y;
      const mx = (n1.x + n2.x) / k;
      const my = (n1.y + n2.y) / k;
      push(x, y, n1.x, n1.y, mx, my);
      push(x, y, n2.x, n2.y, mx, my);
      path.creases.push({ x, y, hard: true });
      continue;
    }
    const half = Math.tan(Math.abs(turn) / 2);
    const reach = Math.min(radius * half, into.length * (open && i === 1 ? 1 : 0.5), out.length * (open && i === n - 2 ? 1 : 0.5));
    const r = reach / half;
    const sign = Math.sign(turn);
    const cx = x - into.x * reach - into.y * sign * r;
    const cy = y - into.y * reach + into.x * sign * r;
    const count = steps || Math.max(2, Math.ceil(Math.abs(turn) / Math.min(0.5, 2 * Math.acos(1 - Math.min(0.5, 0.0009 / r)))));
    for (let k = 0; k <= count; k++) {
      const a = (turn * k) / count;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const nx = n1.x * c - n1.y * s;
      const ny = n1.x * s + n1.y * c;
      push(cx + nx * side * sign * r, cy + ny * side * sign * r, nx, ny);
    }
    if (Math.abs(turn) > 0.35) path.creases.push(path[path.length - 1 - Math.floor(count / 2)]);
  }
  const end = path[path.length - 1];
  if (!open && same(path[0], end.x, end.y, end.nx, end.ny)) path.pop();
  return path;
}

/** Rounded rectangle. `radius` is one number, or [top left, top right, bottom right, bottom left]. */
function rect(width, height, radius = 0, x = 0, y = 0, options) {
  const w = width / 2;
  const h = height / 2;
  const [tl, tr, br, bl] = Array.isArray(radius) ? radius : [radius, radius, radius, radius];
  return trace([[x - w, y - h, bl], [x + w, y - h, br], [x + w, y + h, tr], [x - w, y + h, tl]], options);
}

function circle(radius, x = 0, y = 0, count = Math.max(16, Math.ceil(TAU / (2 * Math.acos(1 - 0.0009 / radius))))) {
  const path = [];
  path.creases = [];
  for (let i = 0; i < count; i++) {
    const nx = Math.cos((i / count) * TAU);
    const ny = Math.sin((i / count) * TAU);
    path.push({ x: x + nx * radius, y: y + ny * radius, nx, ny, mx: nx, my: ny });
  }
  return path;
}

/** The same outline seen as the wall of a hole. */
function hole(path) {
  const out = [...path].reverse().map((p) => ({ x: p.x, y: p.y, nx: -p.nx, ny: -p.ny, mx: -p.mx, my: -p.my }));
  out.creases = path.creases;
  out.fillet = path.fillet;
  return out;
}

const grow = (path, by) => path.map((p) => ({ ...p, x: p.x + p.mx * by, y: p.y + p.my * by }));

/* ── Solids ───────────────────────────────────────────────────────────────
   Every solid carries `userData.edges`, a hand-picked wireframe: outlines and
   corners, without the triangles and bevel steps. */

function geometryOf(positions, normals, index, edges = [], colours = null) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  if (colours) g.setAttribute('color', new THREE.Float32BufferAttribute(colours, 4));
  g.setIndex(index);
  g.userData.edges = edges;
  return g;
}

function loop(edges, path, z, inset = 0) {
  for (let i = 0; i < path.length; i++) {
    const a = path[i];
    const b = path[(i + 1) % path.length];
    if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < 1e-6) continue;
    edges.push(a.x - a.mx * inset, a.y - a.my * inset, z, b.x - b.mx * inset, b.y - b.my * inset, z);
  }
}

/** Steps down the side of a slab: [inset, z, how much the normal faces out, how much it faces up]. */
function wallLayers(front, rear, bevel, rise, back, lift, steps) {
  const layers = [];
  if (bevel > 0) {
    for (let k = 0; k <= steps; k++) {
      const a = (k / steps) * Math.PI * 0.5;
      layers.push([bevel * (1 - Math.sin(a)), front - rise * (1 - Math.cos(a)), Math.sin(a), Math.cos(a)]);
    }
  } else layers.push([0, front, 1, 0]);
  if (back > 0) {
    for (let k = steps; k >= 0; k--) {
      const a = (k / steps) * Math.PI * 0.5;
      layers.push([back * (1 - Math.sin(a)), rear + lift * (1 - Math.cos(a)), Math.sin(a), -Math.cos(a)]);
    }
  } else layers.push([0, rear, 1, 0]);
  return layers;
}

/**
 * Extrude an outline into a slab with filleted edges.
 * `z` is the middle; `rise` makes the fillet deeper than it is wide; `back` is the rear
 * fillet and `inner` the one round holes (or set `fillet` on a hole's path); `faces: 'front'` leaves the back open;
 * `wire: 'outline'` keeps the holes out of the wireframe.
 */
function solid(path, { holes = [], depth, bevel = 0, rise = bevel, back = bevel, inner = bevel, z = 0, steps = 3, faces = 'both', wire = true } = {}) {
  const front = z + depth / 2;
  const rear = z - depth / 2;
  const open = faces === 'front';
  const rearBevel = open ? 0 : back;
  const outside = wallLayers(front, rear, bevel, rise, rearBevel, back === bevel ? rise : back, steps);

  const positions = [];
  const normals = [];
  const index = [];
  const edges = [];
  const walls = [path, ...holes.map(hole)];
  const profiles = walls.map((wall, w) => {
    if (!w) return outside;
    const round = wall.fillet ?? inner;
    return wallLayers(front, rear, round, round, open ? 0 : Math.min(round, back || round), Math.min(round, back || round), steps);
  });
  walls.forEach((wall, w) => {
    const layers = profiles[w];
    const start = positions.length / 3;
    const n = wall.length;
    for (const [inset, at, out, up] of layers) {
      for (const p of wall) {
        positions.push(p.x - p.mx * inset, p.y - p.my * inset, at);
        normals.push(p.nx * out, p.ny * out, up);
      }
    }
    for (let j = 0; j + 1 < layers.length; j++) {
      for (let i = 0; i < n; i++) {
        const k = (i + 1) % n;
        if (Math.abs(wall[i].x - wall[k].x) + Math.abs(wall[i].y - wall[k].y) < 1e-7) continue;
        const a = start + j * n + i;
        const b = a + n;
        const d = start + j * n + k;
        index.push(a, b, d + n, a, d + n, d);
      }
    }
    if (!wire || (w && wire === 'outline')) return;
    const round = w ? wall.fillet ?? inner : bevel;
    loop(edges, wall, front - round * 0.3, round * 0.3);
    if (depth > 0.05) {
      loop(edges, wall, rear + rearBevel * 0.3, rearBevel * 0.3);
      for (const c of wall.creases ?? []) if (c.hard) edges.push(c.x, c.y, front - round, c.x, c.y, rear + rearBevel);
    }
  });
  const cap = (up) => {
    const start = positions.length / 3;
    const flat = walls.map((wall, w) => {
      const [inset] = profiles[w].at(up > 0 ? 0 : -1);
      return wall.map((p) => new THREE.Vector2(p.x - p.mx * inset, p.y - p.my * inset));
    });
    for (const ring of flat) for (const p of ring) { positions.push(p.x, p.y, up > 0 ? front : rear); normals.push(0, 0, up); }
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(flat[0], flat.slice(1))) {
      if (up > 0) index.push(start + a, start + b, start + c);
      else index.push(start + c, start + b, start + a);
    }
  };
  cap(1);
  if (!open) cap(-1);
  return geometryOf(positions, normals, index, edges);
}

/** Turn a profile of [radius, z, rounding] corners about the z axis. List it from the front centre. `spokes` adds lengthwise lines to the wireframe. */
function lathe(corners, { segments = 72, wire = true, spokes = 0 } = {}) {
  const path = trace(corners, { open: true });
  const positions = [];
  const normals = [];
  const index = [];
  const edges = [];
  const row = segments + 1;
  for (const p of path) {
    for (let k = 0; k <= segments; k++) {
      const c = Math.cos((k / segments) * TAU);
      const s = Math.sin((k / segments) * TAU);
      positions.push(p.x * c, p.x * s, p.y);
      normals.push(p.nx * c, p.nx * s, p.ny);
    }
  }
  for (let j = 0; j + 1 < path.length; j++) {
    if (Math.abs(path[j].x - path[j + 1].x) + Math.abs(path[j].y - path[j + 1].y) < 1e-7) continue;
    for (let k = 0; k < segments; k++) {
      const a = j * row + k;
      const b = a + row;
      if (path[j + 1].x > 1e-6) index.push(a, b, b + 1);
      if (path[j].x > 1e-6) index.push(a, b + 1, a + 1);
    }
  }
  if (wire) {
    const count = Math.min(56, segments);
    for (const { x: r, y: z } of path.creases) {
      if (r < 0.01) continue;
      for (let k = 0; k < count; k++) {
        const a = (k / count) * TAU;
        const b = ((k + 1) / count) * TAU;
        edges.push(Math.cos(a) * r, Math.sin(a) * r, z, Math.cos(b) * r, Math.sin(b) * r, z);
      }
    }
    for (let k = 0; k < spokes; k++) {
      const c = Math.cos((k / spokes) * TAU);
      const s = Math.sin((k / spokes) * TAU);
      for (let j = 0; j + 1 < path.length; j++) edges.push(path[j].x * c, path[j].x * s, path[j].y, path[j + 1].x * c, path[j + 1].x * s, path[j + 1].y);
    }
  }
  return geometryOf(positions, normals, index, edges);
}

/** Skin a run of equal-length outlines, front to back: [path, z]. `ribs` picks which become wire loops. */
function loft(sections, { ribs = [0, sections.length - 1], front = false, back = false } = {}) {
  const n = sections[0][0].length;
  const positions = [];
  const normals = [];
  const index = [];
  const edges = [];
  const last = sections.length - 1;
  const v = new THREE.Vector3();
  sections.forEach(([path, z], j) => {
    const [before, zBefore] = sections[Math.max(0, j - 1)];
    const [after, zAfter] = sections[Math.min(last, j + 1)];
    path.forEach((p, i) => {
      const out = (after[i].x - before[i].x) * p.nx + (after[i].y - before[i].y) * p.ny;
      const fall = zBefore - zAfter;
      v.set(p.nx * fall, p.ny * fall, out).normalize();
      positions.push(p.x, p.y, z);
      normals.push(v.x, v.y, v.z);
    });
    if (ribs.includes(j)) loop(edges, path, z);
  });
  for (let j = 0; j < last; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * n + i;
      const d = j * n + ((i + 1) % n);
      index.push(a, a + n, d + n, a, d + n, d);
    }
  }
  const cap = (j, up) => {
    const [path, z] = sections[j];
    const start = positions.length / 3;
    for (const p of path) { positions.push(p.x, p.y, z); normals.push(0, 0, up); }
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(path.map((p) => new THREE.Vector2(p.x, p.y)), [])) {
      if (up > 0) index.push(start + a, start + b, start + c);
      else index.push(start + c, start + b, start + a);
    }
  };
  if (front) cap(0, 1);
  if (back) cap(last, -1);
  return geometryOf(positions, normals, index, edges);
}

/** A sheet filling an outline whose height is height(x, y): bulging glass, dished keys. */
function dome(path, height, rings = 14) {
  const positions = [];
  const normals = [];
  const index = [];
  const edges = [];
  const n = path.length;
  const e = 0.002;
  const v = new THREE.Vector3();
  let cx = 0;
  let cy = 0;
  for (const p of path) { cx += p.x / n; cy += p.y / n; }
  for (let j = 0; j <= rings; j++) {
    for (const p of path) {
      const x = cx + ((p.x - cx) * j) / rings;
      const y = cy + ((p.y - cy) * j) / rings;
      v.set(height(x - e, y) - height(x + e, y), height(x, y - e) - height(x, y + e), e * 2).normalize();
      positions.push(x, y, height(x, y));
      normals.push(v.x, v.y, v.z);
    }
  }
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * n + i;
      const d = j * n + ((i + 1) % n);
      if (j) index.push(a, a + n, d);
      index.push(a + n, d + n, d);
    }
  }
  path.forEach((p, i) => {
    const q = path[(i + 1) % n];
    edges.push(p.x, p.y, height(p.x, p.y), q.x, q.y, height(q.x, q.y));
  });
  return geometryOf(positions, normals, index, edges);
}

/** Move a geometry and its wireframe. Rotation is applied first, x then y then z. */
function place(geometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const matrix = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz, 'ZYX')).setPosition(x, y, z);
  geometry.applyMatrix4(matrix);
  const { edges } = geometry.userData;
  const v = new THREE.Vector3();
  for (let i = 0; i < (edges?.length ?? 0); i += 3) {
    v.set(edges[i], edges[i + 1], edges[i + 2]).applyMatrix4(matrix);
    edges[i] = v.x; edges[i + 1] = v.y; edges[i + 2] = v.z;
  }
  return geometry;
}

/** `join` disposes of what it is given, so repeats need their own copy. */
const copy = (geometry) => {
  const g = geometry.clone();
  g.userData = { edges: [...(geometry.userData.edges ?? [])] };
  return g;
};

/** Many pieces of one material become one mesh. */
function join(pieces) {
  if (pieces.length === 1) return pieces[0];
  const edges = [];
  for (const piece of pieces) for (const value of piece.userData.edges) edges.push(value);
  const g = mergeGeometries(pieces);
  for (const piece of pieces) piece.dispose();
  g.userData = { edges };
  return g;
}

function add(kit, parent, pieces, material, position) {
  const geometry = join([pieces].flat());
  const mesh = kit.mesh(geometry, material, position, parent);
  mesh.userData.edges = new Float32Array(geometry.userData.edges);
  return mesh;
}

/* ── Surfaces ─────────────────────────────────────────────────────────── */

/** See-through plastic that keeps its highlights and thickens at grazing angles. */
function tinted(kit, color, { sheer = 0.75, ...options } = {}) {
  return kit.patch(new THREE.MeshPhysicalMaterial({
    color, roughness: 0.1, transparent: true, opacity: 0.34, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.25,
    side: THREE.DoubleSide, depthWrite: false, ...options,
  }), {
    fragment: [['#include <opaque_fragment>', `
      float facing = abs(dot(normalize(vViewPosition), normal));
      float shine = max(0.0, dot(outgoingLight, vec3(0.3333)) - 0.12);
      diffuseColor.a = clamp(mix(min(1.0, diffuseColor.a * 2.4), diffuseColor.a, pow(facing, 0.6)) + shine * ${sheer.toFixed(3)}, 0.0, 1.0);
      #include <opaque_fragment>`]],
  });
}

/** Darken a surface towards the back of a recess, where no light would reach. Depths are local z. */
function sunken(kit, material, from, to, floor = 0.2) {
  return kit.patch(material, {
    vertexHead: 'varying float vSunk;',
    vertex: [['#include <begin_vertex>', `#include <begin_vertex>\nvSunk = mix(${floor.toFixed(3)}, 1.0, smoothstep(${from.toFixed(3)}, ${to.toFixed(3)}, position.z));`]],
    fragmentHead: 'varying float vSunk;',
    fragment: [['#include <opaque_fragment>', 'outgoingLight *= vSunk;\n#include <opaque_fragment>']],
  });
}

/** Wound tape: the edges of thousands of turns, faintly uneven. */
function wound(kit) {
  return kit.patch(new THREE.MeshPhysicalMaterial({ color: 0x33211a, roughness: 0.36, clearcoat: 0.5, clearcoatRoughness: 0.3 }), {
    vertexHead: 'varying float vRing;',
    vertex: [['#include <begin_vertex>', '#include <begin_vertex>\nvRing = length(position.xy);']],
    fragmentHead: 'varying float vRing;',
    fragment: [['#include <opaque_fragment>', `
      float turns = sin(vRing * 71.0) * sin(vRing * 23.0 + 1.0) * 0.5 + sin(vRing * 210.0) * 0.25;
      outgoingLight *= 0.92 + 0.22 * turns;
      #include <opaque_fragment>`]],
  });
}

const SHADES = new WeakMap();
/** There are no cast shadows, so parts that meet get a soft dark line painted where they do. */
function shadeMaterial(kit) {
  if (!SHADES.has(kit)) {
    SHADES.set(kit, kit.patch(new THREE.MeshBasicMaterial({ color: 0x000000, vertexColors: true, transparent: true, depthWrite: false })));
  }
  return SHADES.get(kit);
}

/** Soft shadow along an outline, fading out over `width`. Negative width fades inwards. Nothing falls below `floor`. */
function shade(path, z, width, strength = 0.5, floor = -Infinity) {
  const positions = [];
  const normals = [];
  const colours = [];
  const index = [];
  const n = path.length;
  const steps = [[0, 1], [0.3, 0.5], [0.62, 0.16], [1, 0]];
  for (const [t, dark] of steps) {
    for (const p of path) {
      positions.push(p.x + p.mx * width * t, Math.max(p.y + p.my * width * t, floor), z);
      normals.push(0, 0, 1);
      colours.push(1, 1, 1, dark * strength);
    }
  }
  for (let j = 0; j + 1 < steps.length; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * n + i;
      const d = j * n + ((i + 1) % n);
      if (width > 0) index.push(a, a + n, d + n, a, d + n, d);
      else index.push(a, d + n, a + n, a, d, d + n);
    }
  }
  return geometryOf(positions, normals, index, [], colours);
}

function addShades(kit, parent, pieces) {
  const mesh = add(kit, parent, pieces, shadeMaterial(kit));
  mesh.userData.keep = true;
  mesh.userData.dressing = 'shade';
  mesh.renderOrder = 7; // after any see-through shell it sits on
  return mesh;
}

/**
 * Printed ink. `draw(g)` works in hundredths of a unit, y down, from the centre.
 * With `paper` the background is opaque and `color` is ignored. `corner` rounds the sheet.
 */
function print(kit, parent, width, height, position, draw, { color = 0xffffff, paper = null, density = 300, corner = 0, ...options } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * density);
  canvas.height = Math.round(height * density);
  const g = canvas.getContext('2d');
  g.fillStyle = paper ?? '#000';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.translate(canvas.width / 2, canvas.height / 2);
  g.scale(density / 100, density / 100);
  g.fillStyle = g.strokeStyle = paper ? '#1c1d22' : '#fff';
  g.textBaseline = 'middle';
  draw(g);
  const texture = kit.keep(new THREE.CanvasTexture(canvas));
  texture.anisotropy = 8;
  texture.colorSpace = paper ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  const material = kit.patch(new THREE.MeshStandardMaterial(paper
    ? { map: texture, roughness: 0.62, ...options }
    : { color, alphaMap: texture, transparent: true, depthWrite: false, roughness: 0.8, envMapIntensity: 0.5, ...options }));
  const mesh = kit.mesh(fitUv(dome(rect(width, height, corner), () => 0, 1)), material, position, parent);
  mesh.userData.keep = true;
  mesh.userData.edges = new Float32Array(0);
  mesh.userData.dressing = paper ? 'paper' : 'ink';
  if (!paper) mesh.renderOrder = 8;
  return mesh;
}

const SANS = 'Arial, Helvetica, sans-serif';
function text(g, string, x, y, size, { weight = 600, align = 'left', spacing = 0 } = {}) {
  g.font = `${weight} ${size}px ${SANS}`;
  g.textAlign = align;
  if ('letterSpacing' in g) g.letterSpacing = `${spacing}px`;
  g.fillText(string, x, y);
}

/** Ink and painted shadows belong to the solid finishes only. */
function dresser(group) {
  const list = [];
  group.traverse((node) => { if (node.userData.dressing) list.push(node); });
  return (finish) => {
    for (let i = 0; i < list.length; i++) {
      const kind = list[i].userData.dressing;
      list[i].visible = finish === 'native' || finish === 'chrome' || (finish === 'glass' && kind !== 'shade');
    }
  };
}

/** A label: artwork on card, thick enough to catch an edge. */
function sticker(kit, parent, path, z, { holes = [], thickness = 0.014, ...options } = {}) {
  const mesh = add(kit, parent, solid(path, { holes, depth: thickness, bevel: 0.004, steps: 2, z: z + thickness / 2 }), kit.label(options));
  coverUv(mesh.geometry);
  mesh.userData.keep = true;
  return mesh;
}

/** Crosshead screw as [metal, slot] geometry, facing +z with its head at z = 0. */
function screw(radius) {
  const a = radius * 0.64;
  const b = radius * 0.19;
  const cross = trace([[-b, -a], [b, -a], [b, -b], [a, -b], [a, b], [b, b], [b, a], [-b, a], [-b, b], [-a, b], [-a, -b], [-b, -b]]);
  return [
    solid(circle(radius), { holes: [cross], depth: radius * 0.6, bevel: radius * 0.2, inner: radius * 0.05, z: -radius * 0.3 }),
    solid(circle(radius * 0.7), { depth: 0.004, z: -radius * 0.42, wire: false }),
  ];
}

/** Drop copies of a screw at [x, y, z, turn, facing back?] places. */
function screws(kit, parent, radius, places, metal, dark) {
  const [head, slot] = screw(radius);
  const heads = [];
  const slots = [];
  for (const [x, y, z, turn = 0, rear = false] of places) {
    heads.push(place(copy(head), x, y, z, 0, rear ? Math.PI : 0, turn));
    slots.push(place(copy(slot), x, y, z, 0, rear ? Math.PI : 0, turn));
  }
  head.dispose();
  slot.dispose();
  add(kit, parent, heads, metal);
  add(kit, parent, slots, dark);
}

/* ── Cassette ─────────────────────────────────────────────────────────── */

const REEL = { x: 0.846, y: 0.14, empty: 0.47, full: 0.97, speed: 1.9 };
const ROLLER = { x: 1.72, y: -1.02, r: 0.1 };

export function cassette(kit) {
  const group = new THREE.Group();
  const shell = tinted(kit, 0x2b3139, { opacity: 0.5 });
  const pane = tinted(kit, 0x9aa4ae, { opacity: 0.08, sheer: 0.3 });
  const cream = kit.plastic(0xe9e6dd, { roughness: 0.5 });
  const metal = kit.metal(0xcfd2d8, { roughness: 0.22 });
  const dark = kit.plastic(0x0b0c0e, { roughness: 0.7, clearcoat: 0 });
  const tape = wound(kit);

  const hubs = [circle(0.275, -REEL.x, REEL.y), circle(0.275, REEL.x, REEL.y)];
  const guides = [circle(0.075, -0.45, -1.0), circle(0.075, 0.45, -1.0), rect(0.13, 0.13, 0.03, -0.98, -1.02), rect(0.13, 0.13, 0.03, 0.98, -1.02)];
  const view = rect(1.0, 0.5, 0.09, 0, REEL.y);
  const body = rect(4, 2.55, 0.13);
  const nose = trace([[-1.42, -1.262, 0.05], [1.42, -1.262, 0.05], [1.26, -0.7, 0.07], [-1.26, -0.7, 0.07]]);
  const half = solid(body, { holes: [...hubs, ...guides, view], depth: 0.142, bevel: 0.034, z: 0.079, faces: 'front' });
  const lip = solid(nose, { holes: guides, depth: 0.062, bevel: 0.022, z: 0.181, faces: 'front' });
  const pieces = [half, lip];
  for (const g of [half, lip]) pieces.push(place(copy(g), 0, 0, 0, 0, Math.PI));
  add(kit, group, pieces, shell).renderOrder = 6;

  const glass = solid(view, { depth: 0.02, bevel: 0.006, z: 0.122 });
  add(kit, group, [glass, place(copy(glass), 0, 0, 0, 0, Math.PI)], pane).renderOrder = 5;

  // Reels: toothed hubs, each carrying a pack of tape that is scaled to its radius.
  const teeth = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU;
    const at = (r, da, round) => [Math.cos(a + da) * r, Math.sin(a + da) * r, round];
    teeth.push(at(0.21, -0.16, 0.014), at(0.128, -0.17, 0.012), at(0.128, 0.17, 0.012), at(0.21, 0.16, 0.014));
    for (let k = 1; k < 5; k++) teeth.push(at(0.212, 0.16 + ((TAU / 6 - 0.32) * k) / 5, 0.12));
  }
  const bore = trace(teeth);
  const rim = [];
  for (let i = 0; i < 3; i++) rim.push(rect(0.07, 0.026, 0.012, 0, 0.312).map((p) => {
    const c = Math.cos((i / 3) * TAU);
    const s = Math.sin((i / 3) * TAU);
    const turn = (x, y) => [x * c - y * s, x * s + y * c];
    const [x, y] = turn(p.x, p.y);
    const [nx, ny] = turn(p.nx, p.ny);
    return { x, y, nx, ny, mx: nx, my: ny };
  }));
  const hubGeometry = join([
    solid(circle(0.258), { holes: [bore], depth: 0.25, bevel: 0.016 }),
    solid(circle(0.37), { holes: [circle(0.25), ...rim], depth: 0.16, bevel: 0.014 }),
  ]);
  const packGeometry = solid(circle(1, 0, 0, 120), { holes: [circle(0.465, 0, 0, 72)], depth: 0.12, bevel: 0.006 });
  // The first few turns stay put, so scaling the pack never uncovers its middle.
  const coreGeometry = solid(circle(0.466), { holes: [circle(0.25)], depth: 0.118, wire: false });
  const reels = [-1, 1].map((side) => {
    const spinner = new THREE.Group();
    spinner.position.set(side * REEL.x, REEL.y, 0);
    group.add(spinner);
    add(kit, spinner, side < 0 ? hubGeometry : copy(hubGeometry), cream);
    add(kit, spinner, side < 0 ? coreGeometry : copy(coreGeometry), tape);
    const pack = add(kit, spinner, side < 0 ? packGeometry : copy(packGeometry), tape);
    const strip = add(kit, group, place(solid(rect(1, 0.012, 0), { depth: 0.12 })), tape);
    return { spinner, pack, strip, side };
  });

  // The tape path across the bottom, with its rollers and pressure pad.
  const roller = lathe([[0, 0.1], [ROLLER.r, 0.1, 0.012], [ROLLER.r, -0.1, 0.012], [0, -0.1]], { segments: 28 });
  add(kit, group, [place(copy(roller), -ROLLER.x, ROLLER.y), place(roller, ROLLER.x, ROLLER.y)], cream);
  add(kit, group, solid(rect(ROLLER.x * 2, 0.012, 0, 0, ROLLER.y - ROLLER.r), { depth: 0.12 }), tape);
  add(kit, group, [
    solid(rect(0.86, 0.018, 0.006, 0, -0.98), { depth: 0.1, bevel: 0.004 }),
    solid(rect(0.86, 0.3, 0.02, 0, -0.93), { depth: 0.012, bevel: 0.003, z: -0.075 }),
  ], kit.metal(0xb98a5a, { roughness: 0.3 }));
  add(kit, group, solid(rect(0.24, 0.09, 0.02, 0, -1.05), { depth: 0.12, bevel: 0.01 }), kit.plastic(0xb9a98e, { roughness: 0.95, clearcoat: 0 }));

  // Labels, one a side.
  const window = rect(2.62, 0.84, 0.2, 0, REEL.y);
  const outline = rect(3.56, 1.72, 0.09, 0, 0.27);
  const shades = [];
  for (const side of [0, 1]) {
    const face = new THREE.Group();
    face.rotation.y = side * Math.PI;
    group.add(face);
    sticker(kit, face, outline, 0.151, { holes: [window] });
    print(kit, face, 3.36, 0.36, [0, 0.89, 0.172], (g) => {
      g.fillRect(-160, -10.5, 21, 21);
      g.fillStyle = '#f1ede2';
      text(g, side ? 'B' : 'A', -149.5, 0.8, 17, { weight: 700, align: 'center' });
      g.fillStyle = '#8d8a84';
      g.fillRect(-130, -3.4, 232, 0.55);
      g.fillRect(-130, 9.6, 232, 0.55);
      g.fillStyle = '#1c1d22';
      text(g, '60', 160, -2.6, 16, { weight: 700, align: 'right', spacing: -0.6 });
      text(g, 'TYPE II  120µs', 160, 10.4, 4.4, { align: 'right', spacing: 0.3 });
    }, { paper: '#f1ede2', corner: 0.02 });
    print(kit, face, 1.0, 0.12, [0, REEL.y - 0.33, 0.159], (g) => {
      for (let i = 0; i <= 10; i++) g.fillRect(-42 + i * 8.4 - 0.3, -4, 0.6, i % 5 ? 3 : 5);
    }, { color: 0xe7e9ee });
    shades.push(place(shade(nose, 0.158, 0.07, 0.42, -1.262), 0, 0, 0, 0, side * Math.PI));
  }
  addShades(kit, group, shades);

  const corners = [];
  for (const rear of [false, true]) {
    const z = rear ? -1 : 1;
    for (const [x, y, turn] of [[-1.875, 1.15, 0.3], [1.875, 1.15, 1.1], [-1.875, -1.15, 0.7], [1.875, -1.15, 0.15]]) corners.push([x, y, z * 0.162, turn, rear]);
    corners.push([0, -0.86, z * 0.224, 0.5, rear]);
  }
  screws(kit, group, 0.078, corners, metal, dark);

  const dress = dresser(group);
  const wind = REEL.full ** 2 - REEL.empty ** 2;
  return {
    group,
    update({ time, frame, state }) {
      dress(state.finish);
      for (let i = 0; i < 2; i++) {
        const { spinner, pack, strip, side } = reels[i];
        const wrapped = side < 0 ? 1 - frame.progress : frame.progress;
        const radius = Math.sqrt(REEL.empty ** 2 + wrapped * wind);
        pack.scale.set(radius, radius, 1);
        // Tape moves at a steady speed, so each hub turns at speed / radius. This is that, integrated.
        spinner.rotation.z = (REEL.speed * time * 2) / (radius + (side < 0 ? REEL.full : REEL.empty));
        // Tangent from the pack to the roller in the corner.
        const dx = REEL.x - ROLLER.x;
        const dy = REEL.y - ROLLER.y;
        const gap = Math.hypot(dx, dy);
        const a = Math.atan2(dy, dx) - Math.acos((ROLLER.r - radius) / gap);
        const nx = Math.cos(a);
        const ny = Math.sin(a);
        const ax = ROLLER.x + nx * ROLLER.r;
        const ay = ROLLER.y + ny * ROLLER.r;
        const bx = REEL.x + nx * radius;
        const by = REEL.y + ny * radius;
        strip.position.set(((ax + bx) / 2) * side, (ay + by) / 2, 0);
        strip.rotation.z = Math.atan2(by - ay, (bx - ax) * side);
        strip.scale.x = Math.hypot(bx - ax, by - ay);
      }
    },
  };
}

/* ── Minidisc ─────────────────────────────────────────────────────────── */

export function minidisc(kit) {
  const group = new THREE.Group();
  const shell = tinted(kit, 0x86b4cc, { opacity: 0.2, sheer: 0.6 });
  const well = tinted(kit, 0x5f93b3, { opacity: 0.34, sheer: 0.4 });
  const metal = kit.metal(0xc6cad1, { roughness: 0.3 });
  const steel = kit.metal(0xe2e4e8, { roughness: 0.16 });
  const white = kit.plastic(0xeef0f0, { roughness: 0.4 });

  // Rounded at the top, square at the bottom, with a notch each side for the player to grip.
  const body = trace([
    [-1.5, -1.42, 0.09], [1.5, -1.42, 0.09], [1.5, -1.08, 0.03], [1.43, -1.04, 0.03], [1.43, -0.86, 0.03], [1.5, -0.82, 0.03],
    [1.5, 1.42, 0.2], [-1.5, 1.42, 0.2], [-1.5, -0.5, 0.03], [-1.43, -0.54, 0.03], [-1.43, -0.86, 0.03], [-1.5, -0.9, 0.03],
  ]);
  const spindle = circle(0.37);
  const front = solid(body, { depth: 0.092, bevel: 0.026, z: 0.054, faces: 'front' });
  const rear = place(solid(body.map(mirrored).reverse(), { holes: [spindle], depth: 0.092, bevel: 0.026, z: 0.054, faces: 'front' }), 0, 0, 0, 0, Math.PI);
  const ring = solid(circle(1.4), { holes: [circle(1.345)], depth: 0.016, bevel: 0.006, z: 0.106 });
  add(kit, group, [front, rear, ring, place(copy(ring), 0, 0, 0, 0, Math.PI)], shell).renderOrder = 6;
  add(kit, group, solid(grow(body, -0.07), { holes: [circle(1.36)], depth: 0.11, bevel: 0.02 }), well).renderOrder = 5;

  const disc = new THREE.Group();
  group.add(disc);
  add(kit, disc, solid(circle(1.29, 0, 0, 128), { holes: [circle(0.47)], depth: 0.034, bevel: 0.008 }), diffraction(kit, { roughness: 0.16 }));
  add(kit, disc, solid(circle(0.465), { holes: [circle(0.3)], depth: 0.03, bevel: 0.006 }), tinted(kit, 0xe6edf2, { opacity: 0.3 })).renderOrder = 4;
  const slots = [0, 1, 2].map((i) => {
    const a = (i / 3) * TAU + 0.3;
    return circle(0.032, Math.cos(a) * 0.2, Math.sin(a) * 0.2);
  });
  add(kit, disc, solid(circle(0.305), { holes: [circle(0.075), ...slots], depth: 0.07, bevel: 0.012 }), steel);

  // Sheet metal folded round the right-hand edge.
  const fold = trace([
    [0.5, 0.128], [1.532, 0.128, 0.04], [1.532, -0.128, 0.04], [0.5, -0.128], [0.5, -0.108], [1.512, -0.108, 0.02], [1.512, 0.108, 0.02], [0.5, 0.108],
  ]);
  const shutter = new THREE.Group();
  group.add(shutter);
  const pressed = [];
  for (let i = 0; i < 4; i++) pressed.push(solid(rect(0.03, 0.42, 0.014, 0.68 + i * 0.075, -0.26), { depth: 0.016, bevel: 0.007, z: 0.132 }));
  const panel = solid(rect(0.36, 0.86, 0.05, 1.25, -0.14), { depth: 0.014, bevel: 0.006, z: 0.132 });
  add(kit, shutter, [
    place(solid(fold, { depth: 1.18, bevel: 0.004 }), 0, -0.14, 0, Math.PI / 2),
    panel, ...pressed, ...[panel, ...pressed].map((g) => place(copy(g), 0, 0, -0.264)),
  ], metal);
  print(kit, shutter, 0.3, 0.3, [0.79, 0.24, 0.136], (g) => {
    g.beginPath();
    g.moveTo(0, -9);
    g.lineTo(9, 5);
    g.lineTo(-9, 5);
    g.fill();
  }, { color: 0x24272c });

  const art = rect(1.02, 1.02, 0.04, -0.87, -0.79);
  sticker(kit, group, art, 0.102);
  print(kit, group, 0.5, 0.46, [-1.09, 1.09, 0.107], (g) => {
    text(g, '74', -22, -6, 29, { weight: 700, spacing: -1.5 });
    text(g, 'MIN', -20.5, 14, 7, { spacing: 1.4 });
  }, { color: 0xf3f6f8 });
  // Write-protect slider.
  add(kit, group, solid(rect(0.13, 0.07, 0.015, 1.22, -1.27), { depth: 0.215, bevel: 0.008 }), white);
  addShades(kit, group, [
    shade(trace([[0.5, -0.73], [1.44, -0.73], [1.44, 0.45], [0.5, 0.45]]), 0.106, 0.05, 0.45),
    shade(art, 0.106, 0.035, 0.35),
  ]);

  const dress = dresser(group);
  return {
    group,
    update({ time, frame, state }) {
      dress(state.finish);
      // Read from the middle outwards at a steady speed, so it slows as the track goes on.
      disc.rotation.z = (-9 * time) / (0.55 + frame.progress * 0.36);
      shutter.position.y = -frame.env.sub * 0.03;
    },
  };
}

/** The outline as seen from behind. */
function mirrored(p) {
  return { x: -p.x, y: p.y, nx: -p.nx, ny: p.ny, mx: -p.mx, my: p.my };
}

/* ── Cartridge ────────────────────────────────────────────────────────── */

export function cartridge(kit) {
  const group = new THREE.Group();
  const grey = kit.plastic(0x8b8d96, { roughness: 0.46 });
  const core = kit.plastic(0x4c4e57, { roughness: 0.55, clearcoat: 0.1 });
  const board = kit.plastic(0x1f4034, { roughness: 0.35, clearcoat: 0.7 });
  const gold = kit.metal(0xe3b866, { roughness: 0.2 });
  const metal = kit.metal(0xbfc3ca, { roughness: 0.25 });
  const dark = kit.plastic(0x0b0c0e, { roughness: 0.7, clearcoat: 0 });

  // Wide body on a narrower skirt, stepped shoulders, and a shallow arch along the top.
  const half = (bite, high) => trace([
    [-1.5, -1.5, 0.1], [-bite, -1.5, 0.05], [-bite, -1.5 + high, 0.05], [bite, -1.5 + high, 0.05], [bite, -1.5, 0.05], [1.5, -1.5, 0.1],
    [1.5, -1.16, 0.08], [1.74, -1.02, 0.12], [1.74, 0.74, 0.14], [1.52, 0.94, 0.12], [1.52, 1.3, 0.2],
    [0.75, 1.53, 1.6], [-0.75, 1.53, 1.6], [-1.52, 1.3, 0.2], [-1.52, 0.94, 0.12], [-1.74, 0.74, 0.14], [-1.74, -1.02, 0.12], [-1.5, -1.16, 0.08],
  ]);
  const face = half(1.12, 0.19);
  const recess = rect(2.16, 2.02, 0.17, 0, 0.2);
  const grips = [];
  for (const side of [-1, 1]) for (let i = 0; i < 9; i++) grips.push(rect(0.36, 0.09, 0.045, side * 1.4, -0.72 + i * 0.16));
  const floors = [rect(2.32, 2.2, 0.1, 0, 0.2), rect(3.3, 1.66, 0.1, 0, -0.08)].map((path, i) => solid(path, { depth: 0.06 - i * 0.002, z: 0.2, wire: false }));
  add(kit, group, [
    solid(face, { holes: [recess, ...grips], depth: 0.22, bevel: 0.07, back: 0.012, inner: 0.02, z: 0.215 }),
    place(solid(face, { depth: 0.22, bevel: 0.07, back: 0.012, z: 0.215 }), 0, 0, 0, 0, Math.PI),
    solid(trace([[-0.14, -1.08, 0.02], [0, -1.22, 0.02], [0.14, -1.08, 0.02]]), { depth: 0.03, bevel: 0.01, z: 0.33 }),
  ], grey);
  add(kit, group, [solid(grow(half(1.18, 0.62), -0.025), { depth: 0.205, bevel: 0.01 }), ...floors], core);

  // The board, down in the slot, with its fingers.
  add(kit, group, solid(rect(2.3, 0.86, 0.03, 0, -1.03), { depth: 0.06, bevel: 0.008 }), board);
  const fingers = [];
  for (let i = 0; i < 24; i++) {
    const x = -1.035 + i * 0.09;
    for (const z of [0.034, -0.034]) fingers.push(solid(rect(0.056, 0.34, 0.012, x, -1.28), { depth: 0.012, bevel: 0.003, steps: 1, z, wire: z > 0 }));
  }
  add(kit, group, fingers, gold);

  sticker(kit, group, rect(2.08, 1.94, 0.135, 0, 0.2), 0.231, { roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.16 });
  const back = new THREE.Group();
  back.rotation.y = Math.PI;
  group.add(back);
  print(kit, back, 1.5, 0.62, [0, 0.42, 0.333], (g) => {
    g.strokeStyle = '#6d6c69';
    g.lineWidth = 0.6;
    g.strokeRect(-70, -26, 140, 52);
    text(g, 'CAUTION', -63, -17.5, 8, { weight: 700, spacing: 0.4 });
    for (const [i, line] of ['Keep away from heat, damp and strong magnets.', 'Do not touch the contacts.', 'Switch off before removing.'].entries()) text(g, line, -63, -5.5 + i * 8.6, 5.2, { weight: 400 });
    text(g, 'VOL. 01', 63, 19.5, 5.2, { weight: 700, align: 'right' });
  }, { paper: '#d6d5d0', corner: 0.03 });
  const vents = [];
  for (let i = 0; i < 7; i++) vents.push(solid(rect(2.3, 0.035, 0.017, 0, -0.62 + i * 0.09), { depth: 0.02, bevel: 0.008, z: 0.33 }));
  add(kit, back, vents, grey);
  screws(kit, back, 0.085, [[-1.28, -0.98, 0.338, 0.4], [1.28, -0.98, 0.338, 1.2], [-1.24, 1.12, 0.338, 0.9], [1.24, 1.12, 0.338, 0.1]], metal, dark);

  addShades(kit, group, [
    shade(recess, 0.252, -0.13, 0.7),
    ...grips.map((g) => shade(g, 0.237, -0.044, 0.75)),
  ]);

  const dress = dresser(group);
  return {
    group,
    update({ state }) {
      dress(state.finish);
    },
  };
}

/* ── Memory card ──────────────────────────────────────────────────────── */

export function card(kit) {
  const group = new THREE.Group();
  const shell = kit.plastic(0x23262f, { roughness: 0.36, clearcoat: 0.5 });
  const lower = kit.plastic(0x191b22, { roughness: 0.5, clearcoat: 0.2 });
  const gold = kit.metal(0xe3b866, { roughness: 0.2 });
  const lamp = kit.lamp(0x9dffb0, 0);

  // A thick grip, and a thinner tongue that goes into the console.
  const grip = trace([[-1.2, -0.42, 0.09], [1.2, -0.42, 0.09], [1.2, 1.7, 0.3], [-1.2, 1.7, 0.3]]);
  const ribbed = rect(1.94, 0.52, 0.09, 0, 1.24);
  const plate = rect(1.94, 1.06, 0.09, 0, 0.24);
  const light = rect(0.3, 0.075, 0.0375, 0, 0.875);
  const ribs = [];
  for (let i = 0; i < 6; i++) ribs.push(solid(rect(1.8, 0.05, 0.024, 0, 1.045 + i * 0.078), { depth: 0.07, bevel: 0.022, z: 0.17 }));
  add(kit, group, [
    solid(grip, { holes: [ribbed, plate, light], depth: 0.07, bevel: 0.035, back: 0.004, inner: 0.012, z: 0.185 }),
    solid(grip, { depth: 0.352, bevel: 0.004, back: 0.05, z: -0.028 }),
    ...ribs,
  ], shell);

  const tongue = trace([[-1.02, -1.7, 0.08], [1.02, -1.7, 0.08], [1.08, -1.5, 0.1], [1.08, -0.41], [-1.08, -0.41], [-1.08, -1.5, 0.1]]);
  const contacts = rect(1.74, 0.34, 0.05, 0, -1.43);
  const badge = rect(1.5, 0.44, 0.06, 0, -0.85);
  const pads = [];
  const walls = [];
  const rearPanel = [solid(rect(1.8, 1.0, 0.1, 0, 0.24), { depth: 0.024, bevel: 0.009, z: 0.212 })];
  for (let i = 0; i < 6; i++) rearPanel.push(solid(rect(1.8, 0.05, 0.024, 0, 1.045 + i * 0.078), { depth: 0.04, bevel: 0.018, z: 0.208 }));
  for (const piece of rearPanel) place(piece, 0, 0, 0, 0, Math.PI);
  for (let i = 0; i < 8; i++) {
    pads.push(solid(rect(0.13, 0.24, 0.02, -0.735 + i * 0.21, -1.44), { depth: 0.016, bevel: 0.005, z: 0.113 }));
    if (i) walls.push(solid(rect(0.028, 0.32, 0, -0.84 + i * 0.21, -1.43), { depth: 0.035, bevel: 0.006, z: 0.118 }));
  }
  add(kit, group, [
    solid(tongue, { holes: [contacts], depth: 0.05, bevel: 0.025, back: 0.004, inner: 0.01, z: 0.127 }),
    solid(tongue, { depth: 0.245, bevel: 0.004, back: 0.035, z: -0.021 }),
    solid(badge, { depth: 0.024, bevel: 0.009, z: 0.162 }),
    ...walls,
    ...rearPanel,
  ], lower);
  const back = new THREE.Group();
  back.rotation.y = Math.PI;
  group.add(back);
  print(kit, back, 1.5, 0.6, [0, 0.2, 0.231], (g) => {
    for (const [i, line] of ['Do not remove this card, or switch off', 'the power, while the lamp is lit.', 'Keep dry. Do not touch the contacts.'].entries()) text(g, line, -70, -16 + i * 9.6, 6.4, { weight: 400 });
    text(g, 'SERIAL 0412 7730 19', -70, 20, 6.4, { spacing: 0.3 });
  }, { color: 0x8b909c });
  add(kit, group, pads, gold);

  sticker(kit, group, rect(1.84, 0.96, 0.05, 0, 0.24), 0.15);
  print(kit, group, 1.44, 0.4, [0, -0.85, 0.181], (g) => {
    text(g, '8MB', -64, 1, 27, { weight: 700, spacing: -1 });
    text(g, 'MEMORY CARD', -7, -5.4, 6.6, { spacing: 0.4 });
    text(g, '15 BLOCKS', -7, 5.4, 6.6, { spacing: 0.4, weight: 400 });
    g.beginPath();
    g.moveTo(54, -6);
    g.lineTo(67, -6);
    g.lineTo(60.5, 6);
    g.fill();
  }, { color: 0xb9bec9 });
  const glow = add(kit, group, solid(rect(0.27, 0.052, 0.026, 0, 0.875), { depth: 0.05, bevel: 0.016, z: 0.178 }), lamp);

  addShades(kit, group, [
    shade(ribbed, 0.156, -0.08, 0.8), shade(plate, 0.171, -0.09, 0.55), shade(light, 0.156, -0.03, 0.8),
    shade(contacts, 0.13, -0.06, 0.6),
    // Where the tongue meets the grip.
    shade(rect(1.9, 0.02, 0, 0, -0.42), 0.158, 0.1, 0.6),
  ]);

  const dress = dresser(group);
  return {
    group,
    update({ frame, state, react }) {
      dress(state.finish);
      glow.userData.native.material.emissiveIntensity = 0.25 + frame.env.hit * 5 * react;
    },
  };
}

/* ── Floppy ───────────────────────────────────────────────────────────── */

export function floppy(kit) {
  const group = new THREE.Group();
  const shell = kit.plastic(0x35505a, { roughness: 0.44, clearcoat: 0.25 });
  const metal = kit.metal(0xc9ccd2, { roughness: 0.27 });
  const steel = kit.metal(0xb4b8bf, { roughness: 0.34 });
  const media = kit.plastic(0x1a1210, { roughness: 0.16, clearcoat: 0.9, clearcoatRoughness: 0.08 });

  const body = trace([[-1.24, -1.56, 0.04], [1.5, -1.56, 0.06], [1.5, 1.56, 0.07], [-1.5, 1.56, 0.07], [-1.5, -1.3, 0.04]]);
  const read = rect(0.36, 0.84, 0.03, -0.42, -1.05);
  const lock = rect(0.15, 0.18, 0.02, -1.33, 1.34);
  const density = rect(0.15, 0.18, 0.02, 1.33, 1.34);
  const through = [read, lock, density];
  const label = rect(2.34, 1.72, 0.06, 0, 0.6);
  // The shutter's track runs off the bottom edge, so the front skin is cut round it rather than pierced.
  const skin = trace([
    [-1.24, -1.56, 0.04], [-1.16, -1.56], [-1.16, -0.56, 0.03], [0.74, -0.56, 0.03], [0.74, -1.56], [1.5, -1.56, 0.06], [1.5, 1.56, 0.07], [-1.5, 1.56, 0.07], [-1.5, -1.3, 0.04],
  ]);
  const hub = circle(0.46, 0, -0.06);
  const behind = (path) => path.map(mirrored).reverse();
  add(kit, group, [
    solid(skin, { holes: [label, lock, density], depth: 0.024, bevel: 0.01, back: 0.002, inner: 0.006, z: 0.068 }),
    solid(body, { holes: through, depth: 0.076, bevel: 0.003, z: 0.017 }),
    place(solid(behind(skin), { holes: [hub, behind(lock), behind(density)], depth: 0.056, bevel: 0.01, back: 0.002, inner: 0.008, z: 0.051, wire: 'outline' }), 0, 0, 0, 0, Math.PI),
  ], shell);

  const spinner = new THREE.Group();
  spinner.position.set(0, -0.06, 0);
  group.add(spinner);
  add(kit, spinner, solid(circle(1.4), { depth: 0.012, wire: false }), media);
  // Drive hub, on the back: a square hole for the spindle and a slot for its pin.
  add(kit, spinner, solid(circle(0.41), { holes: [rect(0.13, 0.13, 0.015), rect(0.17, 0.09, 0.02, 0.2, 0.1)], depth: 0.04, bevel: 0.012, z: -0.05, wire: false }), steel);
  add(kit, spinner, solid(circle(0.13), { depth: 0.006, z: -0.029, wire: false }), kit.plastic(0x0b0c0e, { roughness: 0.7 }));

  const shutter = new THREE.Group();
  group.add(shutter);
  const plate = trace([[-0.7, -1.578, 0.02], [0.72, -1.578, 0.02], [0.72, -0.6, 0.03], [-0.7, -0.6, 0.03]]);
  const eye = rect(0.34, 0.76, 0.03, 0.06, -1.07);
  const press = rect(0.24, 0.66, 0.03, 0.5, -1.07);
  const skinned = solid(plate, { holes: [eye], depth: 0.016, bevel: 0.005, z: 0.07 });
  const bump = solid(press, { depth: 0.01, bevel: 0.004, z: 0.08 });
  add(kit, shutter, [
    skinned, bump, ...[[skinned, -0.14], [bump, -0.16]].map(([g, z]) => {
      const rear = place(copy(g), 0, 0, z);
      rear.userData.edges = []; // so thin that these would show through the front
      return rear;
    }),
    solid(trace([[-0.7, -1.586, 0.006], [0.72, -1.586, 0.006], [0.72, -1.57, 0.006], [-0.7, -1.57, 0.006]]), { depth: 0.15, bevel: 0.004 }),
  ], metal);

  sticker(kit, group, rect(2.28, 1.66, 0.04, 0, 0.6), 0.056);
  print(kit, group, 2.28, 0.62, [0, 0.08, 0.079], (g) => {
    g.fillStyle = '#9a4a42';
    g.fillRect(-114, -31, 228, 2);
    g.fillStyle = '#a9a7a0';
    for (let i = 0; i < 3; i++) g.fillRect(-104, -11 + i * 13.5, 208, 0.6);
    g.fillStyle = '#1c1d22';
    text(g, 'DISK 1', -104, -20.5, 8, { weight: 700, spacing: 0.4 });
    text(g, '1.44 MB', 104, -20.5, 8, { align: 'right', weight: 400, spacing: 0.2 });
  }, { paper: '#efece3', corner: [0, 0, 0.04, 0.04] });
  print(kit, group, 0.3, 0.3, [-1.36, -0.98, 0.087], (g) => {
    g.beginPath();
    g.moveTo(0, 10);
    g.lineTo(8, -3);
    g.lineTo(-8, -3);
    g.fill();
  }, { color: 0xc9d6da });
  addShades(kit, group, [
    shade(label, 0.063, -0.03, 0.6),
    shade(trace([[-1.16, -1.56], [0.74, -1.56], [0.74, -0.56, 0.03], [-1.16, -0.56, 0.03]]), 0.062, -0.07, 0.6),
    place(shade(hub, 0.028, -0.07, 0.7), 0, 0, 0, 0, Math.PI),
  ]);

  const dress = dresser(group);
  return {
    group,
    update({ time, frame, state, react }) {
      dress(state.finish);
      // 300 rpm would strobe, so it turns at a tenth of that.
      spinner.rotation.z = -time * 3.1;
      // The bass pushes the shutter open.
      shutter.position.x = -Math.min(1, frame.env.sub * (0.35 + react)) * 0.44;
    },
  };
}

/* ── Flip phone ───────────────────────────────────────────────────────── */

const DIGITS = [['1', ''], ['2', 'abc'], ['3', 'def'], ['4', 'ghi'], ['5', 'jkl'], ['6', 'mno'], ['7', 'pqrs'], ['8', 'tuv'], ['9', 'wxyz'], ['*', ''], ['0', '+'], ['#', '']];

export function phone(kit) {
  const group = new THREE.Group();
  const lid = new THREE.Group();
  const base = new THREE.Group();
  group.add(lid, base);
  const pearl = kit.plastic(0xd0d2da, { metalness: 0.35, roughness: 0.3, clearcoat: 0.9, clearcoatRoughness: 0.12, iridescence: 0.16, iridescenceIOR: 1.35 });
  const satin = kit.metal(0xd6d9df, { roughness: 0.24 });
  const black = kit.plastic(0x07080a, { roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.03 });
  const rubber = kit.plastic(0x1b1d22, { roughness: 0.6, clearcoat: 0.1 });
  const keycap = { roughness: 0.34, clearcoat: 0.6, clearcoatRoughness: 0.2, emissive: 0xffffff, emissiveIntensity: 0 };

  // Lid. The hinge is the origin, so both halves can turn about it.
  const lidPath = rect(2, 2.2, [0.55, 0.55, 0.16, 0.16], 0, 1.27);
  const glassPath = rect(1.68, 1.84, [0.4, 0.4, 0.1, 0.1], 0, 1.25);
  const windowPath = rect(1.02, 0.6, 0.3, 0, 1.52);
  const lens = circle(0.13, 0, 0.86);
  const behind = (path) => path.map(mirrored).reverse();
  add(kit, lid, [
    solid(lidPath, { holes: [glassPath], depth: 0.04, bevel: 0.034, back: 0.004, inner: 0.012, z: 0.11 }),
    solid(lidPath, { depth: 0.13, bevel: 0.004, z: 0.024 }),
    place(solid(behind(lidPath), { holes: [behind(windowPath), lens], depth: 0.09, bevel: 0.075, rise: 0.08, back: 0.004, inner: 0.014, z: 0.086, wire: 'outline' }), 0, 0, 0, 0, Math.PI),
  ], pearl);
  add(kit, lid, [
    solid(grow(glassPath, -0.012), { depth: 0.03, bevel: 0.006, z: 0.106 }),
    place(solid(grow(behind(windowPath), -0.014), { depth: 0.07, bevel: 0.01, z: 0.082, wire: false }), 0, 0, 0, 0, Math.PI),
    place(solid(circle(0.085, 0, 0.86), { depth: 0.07, bevel: 0.03, z: 0.078, wire: false }), 0, 0, 0, 0, Math.PI),
  ], black);
  const screen = kit.display({ emissiveIntensity: 1.35 });
  const picture = add(kit, lid, dome(rect(1.44, 1.08, 0.04, 0, 1.2), () => 0.128, 1), screen);
  fitUv(picture.geometry);
  picture.userData.keep = true;
  // The window on the outside shows a slice of the same picture.
  const outside = add(kit, lid, place(dome(rect(0.72, 0.3, 0.05, 0, 1.52), () => 0, 1), 0, 0, -0.124, 0, Math.PI), screen);
  fitUv(outside.geometry);
  const { uv } = outside.geometry.attributes;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.95 - uv.getX(i) * 0.9, 0.42 + uv.getY(i) * 0.4);
  outside.userData.keep = true;
  outside.userData.edges = new Float32Array(0); // the lid is thin enough for these to show through the front
  const slot = rect(0.44, 0.06, 0.03, 0, 1.97);
  add(kit, lid, [
    solid(grow(slot, 0.018), { holes: [slot], depth: 0.018, bevel: 0.006, z: 0.126 }),
    place(solid(grow(behind(windowPath), 0.03), { holes: [behind(windowPath)], depth: 0.03, bevel: 0.012, inner: 0.008, z: 0.128, wire: false }), 0, 0, 0, 0, Math.PI),
    place(solid(circle(0.15, 0, 0.86), { holes: [circle(0.108, 0, 0.86)], depth: 0.03, bevel: 0.011, z: 0.128, wire: false }), 0, 0, 0, 0, Math.PI),
  ], satin);

  // Stub antenna.
  add(kit, lid, place(lathe([[0, 0.5], [0.062, 0.5, 0.05], [0.082, 0.02, 0.01], [0.082, -0.1]], { segments: 32, spokes: 4 }), 0.68, 2.36, -0.02, -Math.PI / 2), rubber);
  add(kit, lid, place(lathe([[0, 0.055], [0.108, 0.05, 0.02], [0.112, -0.12]], { segments: 32 }), 0.68, 2.31, -0.02, -Math.PI / 2), satin);

  // Lower half.
  const basePath = rect(2, 2.3, [0.16, 0.16, 0.6, 0.6], 0, -1.32);
  const keys = [];
  for (let i = 0; i < 12; i++) keys.push([(i % 3 - 1) * 0.57, -1.17 - Math.floor(i / 3) * 0.265]);
  const keyPath = rect(0.49, 0.195, 0.085);
  const at = (path, x, y) => path.map((p) => ({ ...p, x: p.x + x, y: p.y + y }));
  const ring = circle(0.36, 0, -0.62);
  const soft = [[-0.66, -0.42], [0.66, -0.42], [-0.66, -0.8], [0.66, -0.8]];
  const softPath = rect(0.4, 0.2, 0.09);
  const wells = [...keys.map(([x, y]) => grow(at(keyPath, x, y), 0.016)), grow(ring, 0.016), ...soft.map(([x, y]) => grow(at(softPath, x, y), 0.014))];
  add(kit, base, [
    solid(basePath, { holes: wells, depth: 0.05, bevel: 0.04, back: 0.004, inner: 0.01, z: 0.125 }),
    solid(basePath, { depth: 0.31, bevel: 0.004, back: 0.12, z: -0.058 }),
    place(solid(rect(0.05, 0.42, 0.025), { depth: 0.12, bevel: 0.02 }), -1.0, -0.72, -0.03, 0, Math.PI / 2),
  ], pearl);
  add(kit, base, solid(rect(1.86, 1.96, [0.1, 0.1, 0.4, 0.4], 0, -1.24), { depth: 0.012, z: 0.105, wire: false }), rubber);
  const capGeometry = solid(keyPath, { depth: 0.07, bevel: 0.024, rise: 0.03, back: 0, z: 0.14 });
  const caps = keys.map(([x, y], i) => {
    const mesh = add(kit, base, i ? copy(capGeometry) : capGeometry, kit.plastic(0xdde1e8, keycap), [x, y, 0]);
    return { mesh, from: Math.floor(2 * 1.55 ** i), to: Math.floor(2 * 1.55 ** (i + 1)) };
  });
  add(kit, base, [
    solid(ring, { holes: [circle(0.17, 0, -0.62)], depth: 0.07, bevel: 0.024, z: 0.142 }),
    ...soft.map(([x, y]) => solid(at(softPath, x, y), { depth: 0.06, bevel: 0.02, z: 0.138 })),
  ], satin);
  add(kit, base, solid(circle(0.155, 0, -0.62), { depth: 0.07, bevel: 0.03, z: 0.146 }), pearl);
  print(kit, base, 1.7, 1.05, [0, -1.5675, 0.182], (g) => {
    DIGITS.forEach(([digit, letters], i) => {
      const x = (i % 3 - 1) * 57;
      const y = (Math.floor(i / 3) - 1.5) * 26.5;
      text(g, digit, letters ? x - 8 : x, digit === '*' ? y + 3 : y + 0.6, digit === '*' ? 18 : 14, { align: 'center', weight: 700 });
      text(g, letters, x + 0.5, y + 1.4, 6.8);
    });
  }, { color: 0x14161b });
  print(kit, base, 1.8, 0.7, [0, -0.61, 0.184], (g) => {
    g.lineWidth = 2.2;
    g.lineCap = 'round';
    for (const x of [-66, 66]) { g.beginPath(); g.moveTo(x - 6, -19); g.lineTo(x + 6, -19); g.stroke(); }
    for (const x of [-66, 66]) { g.beginPath(); g.arc(x, 23, 7, Math.PI * 1.2, Math.PI * 1.8); g.stroke(); }
    for (let i = 0; i < 4; i++) {
      g.save();
      g.translate(0, 1);
      g.rotate((i * Math.PI) / 2);
      g.beginPath();
      g.moveTo(0, -30.5);
      g.lineTo(3.6, -25);
      g.lineTo(-3.6, -25);
      g.fill();
      g.restore();
    }
  }, { color: 0x3a3e48 });
  add(kit, base, solid(rect(0.14, 0.03, 0.015, 0, -2.3), { depth: 0.006, z: 0.156, wire: false }), black);

  // Hinge: the middle knuckle belongs to the base, the outer two to the lid.
  const knuckle = (width) => place(lathe([[0, width / 2], [0.165, width / 2, 0.03], [0.165, -width / 2, 0.03], [0, -width / 2]], { segments: 48, spokes: 8 }), 0, 0, 0, 0, Math.PI / 2);
  add(kit, base, place(knuckle(0.96), 0, 0, -0.02), pearl);
  add(kit, lid, [place(knuckle(0.46), -0.73, 0, -0.02), place(knuckle(0.46), 0.73, 0, -0.02)], satin);

  addShades(kit, lid, [
    shade(glassPath, 0.1275, -0.03, 0.5), solidShade(slot, 0.128),
  ]);
  addShades(kit, base, [
    ...keys.map(([x, y]) => shade(at(keyPath, x, y), 0.1575, 0.045, 0.42)),
    shade(ring, 0.1575, 0.06, 0.45),
    ...soft.map(([x, y]) => shade(at(softPath, x, y), 0.1575, 0.045, 0.4)),
  ]);
  lid.position.set(0, -0.16, -0.24);
  base.position.copy(lid.position);

  const dress = dresser(group);
  const { uInk, uPeak } = kit.uniforms;
  return {
    group,
    usesScreen: true,
    update({ time, frame, state, react }) {
      dress(state.finish);
      const breath = Math.sin(time * 0.55) * 1.6 + frame.env.sub * 2.5 * react;
      lid.rotation.x = (11 + breath) * RAD;
      base.rotation.x = -(8 + breath * 0.5) * RAD;
      for (let i = 0; i < caps.length; i++) {
        const { mesh, from, to } = caps[i];
        let loud = 0;
        for (let bin = from; bin < to; bin++) loud = Math.max(loud, frame.specL[bin], frame.specR[bin]);
        const lit = THREE.MathUtils.smoothstep(loud, 0.42, 0.95);
        const { material } = mesh.userData.native;
        material.emissive.copy(uInk.value).lerp(uPeak.value, i / 11);
        material.emissiveIntensity = lit * (0.4 + 1.5 * react);
      }
    },
  };
}

/** A filled dark patch: the bottom of a slot too small to model. */
function solidShade(path, z, strength = 0.92) {
  const g = dome(path, () => z, 1);
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 4).fill(1).map((v, i) => (i % 4 === 3 ? strength : v)), 4));
  g.userData.edges = [];
  return g;
}

/* ── Television ───────────────────────────────────────────────────────── */

export function crt(kit) {
  const group = new THREE.Group();
  const body = new THREE.Group();
  body.position.y = -0.42;
  group.add(body);
  const pastel = kit.plastic(0xa9c8bf, { roughness: 0.38, clearcoat: 0.55, clearcoatRoughness: 0.2 });
  const inside = kit.plastic(0x15171a, { roughness: 0.35, clearcoat: 0.5 });
  const satin = kit.metal(0xd3d4d6, { roughness: 0.32 });
  const chrome = kit.metal(0xeceef2, { roughness: 0.1 });
  const rubber = kit.plastic(0x1c1e22, { roughness: 0.65, clearcoat: 0 });
  const cream = kit.plastic(0xeee9dc, { roughness: 0.35, clearcoat: 0.6 });

  // Front frame, with an opening for the tube and another for the controls.
  const mouth = rect(2.04, 1.6, 0.28, -0.36, 0.08);
  mouth.fillet = 0.07;
  const panel = rect(0.6, 1.66, 0.12, 1.11, 0.08);
  add(kit, body, solid(rect(3.3, 2.5, 0.44), { holes: [mouth, panel], depth: 0.36, bevel: 0.11, back: 0.02, inner: 0.03, z: 0.88 }), pastel);

  // Cabinet: straight, then drawn in towards the back.
  const sections = [];
  const section = (inset, z) => sections.push([rect(3.24 - inset * 2, 2.44 - inset * 1.7, Math.max(0.2, 0.42 - inset * 0.22), 0, 0, { steps: 9 }), z]);
  const pull = (z) => { const t = Math.max(0, (0.25 - z) / 1.35); return 0.62 * t * t * (1.7 - 0.7 * t); };
  section(0.02, 0.7);
  section(0, 0.68);
  for (let i = 0; i <= 14; i++) section(pull(0.62 - i * 0.12), 0.62 - i * 0.12);
  for (let i = 1; i <= 5; i++) {
    const a = (i / 5) * Math.PI * 0.5;
    section(pull(-1.06 - 0.13 * Math.sin(a)) + 0.13 * (1 - Math.cos(a)), -1.06 - 0.13 * Math.sin(a));
  }
  add(kit, body, loft(sections, { back: true, ribs: [1, 6, 10, 13, 16, sections.length - 1] }), pastel);

  // A dark funnel leads in to the glass.
  const steps = [[0.02, 0.99], [-0.02, 0.95], [-0.07, 0.92], [-0.12, 0.905]].map(([by, z]) => [hole(grow(mouth, by)), z]);
  add(kit, body, loft(steps, { ribs: [3] }), inside);
  const glass = rect(1.84, 1.38, 0.2, -0.36, 0.08);
  const bulge = (x, y) => 1.02 - 0.075 * ((x + 0.36) ** 2 + (y - 0.08) ** 2);
  const tube = add(kit, body, dome(glass, bulge, 20), kit.display({ emissiveIntensity: 1.5, roughness: 0.06 }));
  fitUv(tube.geometry);
  tube.userData.keep = true;

  // Controls: two dials over a speaker, on a metal plate.
  const slots = [];
  for (let i = 0; i < 7; i++) slots.push(rect(0.42, 0.034, 0.017, 1.11, -0.63 + i * 0.075));
  add(kit, body, solid(grow(panel, -0.014), { holes: slots, depth: 0.03, bevel: 0.006, z: 1.005 }), satin);
  add(kit, body, solid(grow(panel, -0.03), { depth: 0.02, z: 0.96, wire: false }), inside);
  const teeth = [];
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * TAU;
    const w = TAU / 28;
    teeth.push([Math.cos(a) * 0.178, Math.sin(a) * 0.178, 0.006], [Math.cos(a + w * 0.3) * 0.19, Math.sin(a + w * 0.3) * 0.19, 0.008], [Math.cos(a + w * 0.7) * 0.19, Math.sin(a + w * 0.7) * 0.19, 0.008]);
  }
  const grip = solid(trace(teeth), { depth: 0.13, bevel: 0.016, z: 0.065, wire: false });
  const cap = lathe([[0, 0.152], [0.14, 0.15, 0.02], [0.15, 0.12]], { segments: 48 });
  const pointer = solid(rect(0.022, 0.1, 0.01, 0, 0.082), { depth: 0.01, bevel: 0.003, z: 0.157 });
  const dials = [0.62, 0.17].map((y, i) => {
    const dial = new THREE.Group();
    dial.position.set(1.11, y, 1.02);
    body.add(dial);
    add(kit, dial, i ? copy(grip) : grip, cream);
    add(kit, dial, i ? copy(cap) : cap, chrome);
    add(kit, dial, i ? copy(pointer) : pointer, rubber);
    return dial;
  });
  print(kit, body, 0.6, 1.0, [1.11, 0.395, 1.028], (g) => {
    for (const y of [-22.5, 22.5]) {
      for (let i = 0; i <= 10; i++) {
        g.save();
        g.translate(0, y);
        g.rotate((-135 + i * 27) * RAD);
        g.fillRect(-0.35, -25, 0.7, i % 5 ? 2 : 3.6);
        g.restore();
      }
    }
  }, { color: 0x2a2c30, density: 400 });
  print(kit, body, 1.2, 0.12, [-0.36, -0.95, 1.068], (g) => text(g, 'SOLID STATE   VHF / UHF', 0, 0, 6, { align: 'center', spacing: 1.1 }), { color: 0x3f5650 });
  const lamp = add(kit, body, place(lathe([[0, 0.02], [0.022, 0.012, 0.012], [0.026, -0.01]], { segments: 20, wire: false }), 1.11, -0.95, 1.06), kit.lamp(0xff5a3c, 1));

  // Feet, splayed a little.
  const foot = lathe([[0, 0.0], [0.075, 0, 0.02], [0.17, -0.5]], { segments: 32, spokes: 6 });
  const feet = [];
  for (const [x, z] of [[-1.1, 0.6], [1.1, 0.6], [-1.0, -0.22], [1.0, -0.22]]) feet.push(place(copy(foot), x, -1.44, z, Math.PI / 2, 0, 0));
  foot.dispose();
  add(kit, body, feet, rubber);

  // Rabbit ears.
  const ears = new THREE.Group();
  ears.position.set(0, 1.2, -0.12);
  body.add(ears);
  add(kit, ears, place(lathe([[0, 0.16], [0.13, 0.15, 0.08], [0.3, 0.03, 0.03], [0.3, -0.04]], { segments: 56, spokes: 8 }), 0, 0, 0, -Math.PI / 2), rubber);
  const rod = lathe([
    [0, 1.42], [0.034, 1.42, 0.033], [0.034, 1.352, 0.033], [0.009, 1.352], [0.009, 1.0, 0.004], [0.015, 0.998, 0.004], [0.015, 0.56, 0.004],
    [0.021, 0.558, 0.004], [0.021, 0.08, 0.004], [0.036, 0.075, 0.01], [0.036, 0, 0.01], [0, 0],
  ], { segments: 16, wire: false });
  // Too thin for outlines: in wire, each rod is a single line.
  rod.userData.edges = [0, 0, 0, 0, 0, 1.4];
  const rods = [-1, 1].map((side) => {
    const arm = new THREE.Group();
    arm.position.set(side * 0.07, 0.11, 0);
    ears.add(arm);
    add(kit, arm, place(side < 0 ? copy(rod) : rod, 0, 0, 0, -Math.PI / 2), chrome);
    return arm;
  });

  // Back: vents, and the cover over the neck of the tube.
  const vents = [];
  for (let i = 0; i < 6; i++) for (const x of [-0.62, 0.62]) vents.push(place(solid(rect(0.42, 0.036, 0.018, x, -0.25 + i * 0.1), { depth: 0.012, bevel: 0.003, z: 1.192 }), 0, 0, 0, 0, Math.PI));
  add(kit, body, [place(lathe([[0, 0.24], [0.2, 0.24, 0.05], [0.29, 0.0, 0.03], [0.33, -0.01]], { segments: 56, spokes: 8 }), 0, 0.02, -1.18, 0, Math.PI), ...vents], inside);

  addShades(kit, body, [
    shade(panel, 1.0265, -0.05, 0.5),
    ...[0.62, 0.17].map((y) => shade(circle(0.19, 1.11, y, 48), 1.0268, 0.06, 0.6)),
  ]);

  const dress = dresser(group);
  return {
    group,
    usesScreen: true,
    update({ time, frame, state, react }) {
      dress(state.finish);
      const { env } = frame;
      dials[0].rotation.z = (135 - frame.progress * 270) * RAD;
      dials[1].rotation.z = (110 - env.level * 150) * RAD;
      lamp.userData.native.material.emissiveIntensity = 1.2 + env.kick * 3 * react;
      for (let i = 0; i < 2; i++) {
        const side = i ? 1 : -1;
        rods[i].rotation.set(-8 * RAD, 0, -side * (34 + Math.sin(time * 0.4 + i) * 1.5) * RAD + Math.sin(time * 31 + i * 2) * env.kick * 0.012 * react);
      }
    },
  };
}

/* ── Loudspeaker ──────────────────────────────────────────────────────── */

export function speaker(kit) {
  const group = new THREE.Group();
  const cabinet = kit.plastic(0xcac7c0, { roughness: 0.4, clearcoat: 0.45, clearcoatRoughness: 0.22 });
  const satin = kit.metal(0xc4c7cd, { roughness: 0.26 });
  const dark = kit.plastic(0x101114, { roughness: 0.6, clearcoat: 0.15 });
  const rubber = kit.plastic(0x17181b, { roughness: 0.42, clearcoat: 0.3, clearcoatRoughness: 0.4 });
  const FACE = 0.95;
  const LOW = -0.36;
  const HIGH = 1.14;

  const front = rect(2.24, 3.72, 0.2);
  const woofer = circle(0.95, 0, LOW);
  const tweeter = circle(0.45, 0, HIGH);
  const port = rect(1.16, 0.2, 0.1, 0, -1.56);
  port.fillet = 0.05;
  add(kit, group, [
    solid(front, { holes: [woofer, tweeter, port], depth: 0.34, bevel: 0.13, back: 0.012, inner: 0.02, z: FACE - 0.17 }),
    solid(front, { depth: 1.55, bevel: 0.012, back: 0.13, z: FACE - 0.34 - 0.775 }),
  ], cabinet);
  add(kit, group, [
    solid(rect(1.3, 0.34, 0.1, 0, -1.56), { depth: 0.01, z: FACE - 0.328, wire: false }),
    place(lathe([[0, 0], [1.0, 0]], { wire: false }), 0, LOW, FACE - 0.327),
    place(lathe([[0, 0], [0.5, 0]], { wire: false }), 0, HIGH, FACE - 0.327),
  ], dark);

  // Lining for the port, dark all the way back.
  add(kit, group, solid(grow(port, 0.012), { holes: [grow(port, -0.012)], depth: 0.27, bevel: 0.006, z: FACE - 0.185, wire: false }), sunken(kit, new THREE.MeshStandardMaterial({ color: 0x141518, roughness: 0.8 }), FACE - 0.3, FACE - 0.05, 0.05));

  // Woofer: the cone and cap move together; the rubber follows at half the throw.
  const cone = new THREE.Group();
  const roll = new THREE.Group();
  cone.position.set(0, LOW, FACE);
  roll.position.copy(cone.position);
  group.add(cone, roll);
  add(kit, cone, lathe([
    [0.27, -0.27], [0.31, -0.262, 0.02], [0.52, -0.17, 0.7], [0.685, -0.02, 0.04], [0.712, -0.018, 0.008], [0.712, -0.16],
  ], { segments: 96 }), sunken(kit, new THREE.MeshPhysicalMaterial({ color: 0x3a3c43, metalness: 0.55, roughness: 0.42, clearcoat: 0.2, clearcoatRoughness: 0.4 }), -0.36, -0.03, 0.3));
  add(kit, cone, lathe([[0, -0.115], [0.15, -0.125, 0.3], [0.272, -0.235, 0.03], [0.285, -0.29]], { segments: 72 }), kit.plastic(0x1a1b1f, { roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.05 }));
  add(kit, roll, lathe([[0.695, -0.05], [0.705, 0.03, 0.082], [0.873, 0.03, 0.082], [0.88, -0.05]], { segments: 96 }), rubber);
  add(kit, group, [
    place(lathe([[0.862, -0.07], [0.862, 0.024, 0.014], [0.985, 0.036, 0.02], [0.985, -0.03]], { segments: 112 }), 0, LOW, FACE),
    place(lathe([[0.385, -0.03], [0.385, 0.018, 0.01], [0.475, 0.026, 0.014], [0.475, -0.03]], { segments: 88 }), 0, HIGH, FACE),
  ], satin);

  // Tweeter: a metal dome in a shallow horn.
  add(kit, group, place(lathe([[0.17, -0.1], [0.2, -0.098, 0.03], [0.39, 0.012, 0.35]], { segments: 72 }), 0, HIGH, FACE), sunken(kit, new THREE.MeshPhysicalMaterial({ color: 0x24262b, roughness: 0.34, clearcoat: 0.5, clearcoatRoughness: 0.25 }), -0.12, 0.0, 0.4));
  const domeMesh = add(kit, group, lathe([[0, 0.0], [0.09, -0.004, 0.14], [0.155, -0.085, 0.05], [0.172, -0.1]], { segments: 56 }), satin, [0, HIGH, FACE]);

  const holes = [];
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * TAU;
    holes.push([Math.cos(a) * 0.924, LOW + Math.sin(a) * 0.924, FACE + 0.037, i * 0.7]);
  }
  screws(kit, group, 0.032, holes, kit.metal(0x8b8e95, { roughness: 0.3 }), dark);
  // Sockets for a grille that has been left off.
  const pegs = [];
  for (const x of [-0.93, 0.93]) for (const y of [-1.67, 1.67]) pegs.push(place(lathe([[0, 0.004], [0.034, 0.006, 0.008], [0.04, -0.01]], { segments: 24, wire: false }), x, y, FACE));
  add(kit, group, pegs, dark);
  const lamp = add(kit, group, place(lathe([[0, 0.012], [0.02, 0.006, 0.01], [0.022, -0.01]], { segments: 20, wire: false }), 0.8, -1.56, FACE), kit.lamp(0xffffff, 1));

  // Round the back: terminals and a rating plate.
  const back = new THREE.Group();
  back.position.z = FACE - 0.34 - 1.55;
  back.rotation.y = Math.PI;
  group.add(back);
  add(kit, back, solid(rect(1.0, 0.56, 0.1, 0, -1.0), { depth: 0.03, bevel: 0.01, z: 0.014 }), dark);
  const post = lathe([[0, 0.24], [0.05, 0.24, 0.01], [0.05, 0.2, 0.004], [0.088, 0.2, 0.012], [0.088, 0.07, 0.012], [0.06, 0.066], [0.06, 0.02]], { segments: 32 });
  add(kit, back, [place(copy(post), -0.24, -1.0, 0.02), place(copy(post), 0.24, -1.0, 0.02)], kit.metal(0xe3b866, { roughness: 0.2 }));
  post.dispose();
  add(kit, back, [-0.24, 0.24].map((x) => solid(circle(0.12, x, -1.0), { holes: [circle(0.092, x, -1.0)], depth: 0.02, bevel: 0.006, z: 0.04 })), kit.plastic(0x7e2f2a, { roughness: 0.4 }));
  print(kit, back, 1.0, 0.5, [0, 0.5, 0.008], (g) => {
    text(g, 'TWO-WAY REFLEX MONITOR', 0, -15, 6, { align: 'center', spacing: 0.5 });
    text(g, '8 Ω    60 W    48 Hz – 22 kHz', 0, -3, 6, { align: 'center', weight: 400 });
    text(g, 'PAIR 0214', 0, 9, 6, { align: 'center', weight: 400, spacing: 0.5 });
  }, { color: 0x4a4946 });

  addShades(kit, group, [shade(circle(0.985, 0, LOW), FACE + 0.0065, 0.07, 0.4), shade(circle(0.475, 0, HIGH), FACE + 0.0065, 0.05, 0.4)]);

  const dress = dresser(group);
  return {
    group,
    update({ time, frame, state, react }) {
      dress(state.finish);
      const { env } = frame;
      const push = Math.min(1.4, (env.sub * 0.55 + env.kick * 0.6) * (0.3 + react));
      cone.position.z = FACE - 0.03 + push * 0.13;
      roll.position.z = FACE - 0.01 + push * 0.055;
      domeMesh.position.z = FACE + env.high * react * 0.022 * Math.sin(time * 97);
      lamp.userData.native.material.emissive.copy(kit.uniforms.uPeak.value);
      lamp.userData.native.material.emissiveIntensity = 0.6 + env.level * 3;
    },
  };
}
