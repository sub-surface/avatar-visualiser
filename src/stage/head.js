/**
 * head.js: the avatar. A head sculpted as a signed distance field and baked to
 * a radius-per-(height, angle) map, used by the scanline field and the bust mesh.
 */
const smin = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
const smax = (a, b, k) => -smin(-a, -b, k);
const ellipsoid = (x, y, z, cx, cy, cz, rx, ry, rz) => {
  const px = (x - cx) / rx, py = (y - cy) / ry, pz = (z - cz) / rz;
  const k0 = Math.hypot(px, py, pz);
  const k1 = Math.hypot(px / rx, py / ry, pz / rz);
  return k1 < 1e-6 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
};
const capsule = (x, y, z, ax, ay, az, bx, by, bz, ra, rb) => {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy + (z - az) * dz) / (dx * dx + dy * dy + dz * dz)));
  return Math.hypot(x - ax - dx * t, y - ay - dy * t, z - az - dz * t) - (ra + (rb - ra) * t);
};

/** Distance to the head. Faces +z, chin near y=-1, crown near y=1.35. */
export function headDistance(px, y, z) {
  const x = Math.abs(px);
  let d = ellipsoid(x, y, z, 0, 0.5, -0.14, 0.74, 0.86, 0.92); // cranium
  d = smin(d, ellipsoid(x, y, z, 0, 0.32, 0.3, 0.6, 0.6, 0.52), 0.3); // forehead
  d = smin(d, ellipsoid(x, y, z, 0, -0.28, 0.16, 0.5, 0.72, 0.56), 0.3); // face
  d = smin(d, ellipsoid(x, y, z, 0.34, -0.02, 0.46, 0.22, 0.16, 0.22), 0.22); // cheekbone
  d = smin(d, capsule(x, y, z, 0.5, -0.3, -0.12, 0.13, -0.82, 0.46, 0.13, 0.12), 0.24); // jaw
  d = smin(d, ellipsoid(x, y, z, 0, -0.82, 0.56, 0.19, 0.15, 0.17), 0.18); // chin
  d = smin(d, capsule(x, y, z, 0, 0.31, 0.74, 0.27, 0.35, 0.62, 0.09, 0.08), 0.14); // brow
  d = smax(d, -ellipsoid(x, y, z, 0.26, 0.13, 0.86, 0.17, 0.115, 0.2), 0.16); // socket
  d = smin(d, ellipsoid(x, y, z, 0.255, 0.125, 0.62, 0.13, 0.09, 0.12), 0.05); // lid
  d = smin(d, capsule(x, y, z, 0, 0.22, 0.76, 0, -0.14, 0.97, 0.055, 0.085), 0.1); // nose bridge
  d = smin(d, ellipsoid(x, y, z, 0.085, -0.17, 0.87, 0.075, 0.06, 0.085), 0.07); // nostril
  d = smin(d, ellipsoid(x, y, z, 0, -0.415, 0.75, 0.2, 0.05, 0.12), 0.07); // upper lip
  d = smin(d, ellipsoid(x, y, z, 0, -0.51, 0.735, 0.17, 0.055, 0.12), 0.06); // lower lip
  d = smax(d, -ellipsoid(x, y, z, 0, -0.462, 0.9, 0.2, 0.014, 0.1), 0.035); // mouth line
  d = smin(d, ellipsoid(x, y, z, 0.745, 0.1, -0.12, 0.07, 0.2, 0.13), 0.09); // ear
  d = smin(d, capsule(x, y, z, 0, -0.45, -0.22, 0, -1.7, -0.34, 0.4, 0.44), 0.22); // neck
  d = smin(d, ellipsoid(x, y, z, 0, -2.08, -0.32, 1.42, 0.42, 0.52), 0.5); // shoulders
  return d;
}

export const HEAD_BOTTOM = -1.95;
export const HEAD_TOP = 1.36;
/** Slices are measured from a gently leaning axis so chin and occiput both resolve. */
export const headAxis = (y) => (y < -0.9 ? -0.24 : -0.24 + 0.24 * Math.min(1, (y + 0.9) / 0.7)) + 0.0;

/** radius[row * angles + a]: distance from the axis to the outer surface. */
let baked = null;

export function bakeHead(rows = 160, angles = 256) {
  if (baked?.rows === rows && baked.angles === angles) return baked;
  const radius = new Float32Array(rows * angles);
  for (let r = 0; r < rows; r++) {
    const y = HEAD_BOTTOM + ((HEAD_TOP - HEAD_BOTTOM) * r) / (rows - 1);
    const zc = headAxis(y);
    // The head is symmetrical, so trace one side and mirror it.
    for (let a = 0; a <= angles / 2; a++) {
      const angle = (a / angles) * Math.PI * 2;
      const dx = Math.sin(angle);
      const dz = Math.cos(angle);
      // Start just outside the row below instead of from far away.
      let t = r ? Math.min(2.2, radius[(r - 1) * angles + a] + 0.42) : 2.2;
      for (let i = 0; i < 90 && t > 0; i++) {
        const d = headDistance(dx * t, y, zc + dz * t);
        if (d < 0.0006) break;
        t -= d * 0.7;
      }
      radius[r * angles + a] = radius[r * angles + ((angles - a) % angles)] = Math.max(0, t);
    }
  }
  baked = { radius, rows, angles };
  return baked;
}
