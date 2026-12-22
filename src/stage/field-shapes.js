/**
 * field-shapes.js: the twelve equations. Each maps a lattice point to space:
 *   x  0..1 across a row     r  0..1 down the rows (0 = now, 1 = oldest)
 *   e  displacement          s  right minus left
 *   m  slow time (flow)
 * Everything sits in a radius of about 4 units.
 */
import { FIELDS } from '../core/schema.js';
import { HEAD_BOTTOM, HEAD_TOP } from './head.js';

export const FIELD_INDEX = Object.freeze(Object.fromEntries(FIELDS.map((name, i) => [name, i])));

/**
 * How the camera and renderer treat each field.
 *   closed  rows loop, so the signal has to meet itself
 *   fill    whether neighbouring rows form a surface worth hiding behind
 *   radius  framing radius; az/el/y the flattering angle
 */
export const FIELD_INFO = Object.freeze({
  none: { radius: 3, az: 0, el: 8, y: 0, closed: false, fill: false },
  sphere: { radius: 3.35, az: 0, el: 8, y: 0, closed: true, fill: true },
  bowl: { radius: 4.2, az: 0, el: 32, y: -0.4, closed: false, fill: true },
  wave: { radius: 3.75, az: 0, el: 27, y: 0.1, closed: false, fill: true },
  polar: { radius: 3.9, az: 0, el: 40, y: 0, closed: true, fill: true },
  topology: { radius: 3.7, az: 18, el: 30, y: 0, closed: true, fill: true },
  cathedral: { radius: 3.5, az: 0, el: 2, y: 0.3, closed: false, fill: false, inside: true },
  ribbon: { radius: 3.9, az: 14, el: 10, y: 0, closed: false, fill: true },
  tunnel: { radius: 3.1, az: 0, el: 0, y: 0, closed: true, fill: false, inside: true },
  scope: { radius: 3.2, az: 14, el: 7, y: 0, closed: false, fill: false },
  head: { radius: 3.1, az: 26, el: 4, y: 0.1, closed: true, fill: true },
  towers: { radius: 4.5, az: 38, el: 30, y: 0.5, closed: false, fill: true },
  helix: { radius: 3.9, az: 0, el: 6, y: 0, closed: false, fill: false },
});

export const SHAPES_GLSL = /* glsl */ `
const float PI = 3.141592653589793;
const float TAU = 6.283185307179586;

mat2 turn(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

vec3 shapePoint(int mode, float x, float r, float e, float s, float m) {
  float a = x * TAU;
  float cx = x * 2.0 - 1.0;
  vec3 p = vec3(0.0);

  if (mode == ${FIELD_INDEX.sphere}) {
    float phi = r * PI;
    float ring = sin(phi);
    float th = a + r * uTwist * PI + m;
    float R = 2.9 * (1.0 + e * 0.42 * smoothstep(0.0, 0.35, ring));
    R *= 1.0 + sin(th * uSymmetry - m * 2.0) * 0.16 * max(0.0, uShape) * ring;
    p = vec3(sin(th) * ring, cos(phi) * (1.0 + min(0.0, uShape) * 0.75), cos(th) * ring) * R;
    p.y += s * 0.5;

  } else if (mode == ${FIELD_INDEX.bowl}) {
    float z = r * 2.0 - 1.0;
    float d = dot(vec2(cx, z), vec2(cx, z));
    float mask = pow(max(0.0, 1.0 - abs(z)), 0.55) * smoothstep(1.0, 0.72, abs(cx));
    p = vec3(cx * 5.4, -e * 2.0 * mask + d * uShape * 1.5, z * -4.8);
    p.x += sin(r * PI + m) * uTwist;

  } else if (mode == ${FIELD_INDEX.wave}) {
    float mask = pow(max(0.0, sin(clamp(x, 0.0, 1.0) * PI)), 1.5);
    float poster = uShape * 0.5 + 0.5;
    p.x = cx * 4.3;
    p.y = e * 1.85 * mask + mix(-0.6, (r - 0.5) * 6.0, poster);
    p.z = mix((0.5 - r) * 9.0, (0.5 - r) * 3.0, poster);
    p.x += (r - 0.5) * uTwist * 1.6;
    p.y += sin(cx * PI * uSymmetry * 0.25 + m) * abs(uTwist) * 0.12;

  } else if (mode == ${FIELD_INDEX.polar}) {
    float th = a + r * uTwist * 2.0 + m;
    float R = 0.7 + r * 4.0;
    p = vec3(sin(th) * R, e * 1.25 * smoothstep(0.0, 0.1, r) + (0.5 - r) * uShape * 5.0 + s * 0.4, cos(th) * R);

  } else if (mode == ${FIELD_INDEX.topology}) {
    float v = r * TAU + sin(a) * uTwist + m;
    float fold = 1.0 + 0.42 * uShape * cos(a * uSymmetry + v);
    float minor = (1.12 + e * 0.75) * fold;
    float R = 2.65 + cos(v) * minor;
    p = vec3(sin(a) * R, sin(v) * minor + s * 0.3, cos(a) * R);

  } else if (mode == ${FIELD_INDEX.cathedral}) {
    // A pointed arch: two piers, then two arcs struck from the opposite springing point.
    float t = 1.0 - abs(cx);
    float side = cx < 0.0 ? -1.0 : 1.0;
    float w = 2.05;
    vec2 q, n;
    if (t < 0.38) { q = vec2(w, mix(-2.9, 0.0, t / 0.38)); n = vec2(1.0, 0.0); }
    else { float th = (t - 0.38) / 0.62 * PI / 3.0; n = vec2(cos(th), sin(th)); q = vec2(-w, 0.0) + 2.0 * w * n; }
    float bay = pow(abs(cos(r * PI * (uSymmetry + 2.0))), 14.0);
    q += n * (e * 1.05 - bay * 0.3);
    q.y *= 1.0 + uShape * 0.45;
    p = vec3(q.x * side, q.y - 0.3, 5.0 - r * 22.0);
    p.xy = turn(uTwist * r * 1.4) * p.xy;

  } else if (mode == ${FIELD_INDEX.ribbon}) {
    float w = (r - 0.5) * 3.0;
    float th = cx * PI * (0.75 + uShape * 0.75) + uTwist * r + m;
    vec3 n = vec3(0.0, -sin(th), cos(th));
    vec3 b = vec3(0.0, cos(th), sin(th));
    p = vec3(cx * 4.9, sin(cx * 2.6 + m) * 0.65, cos(cx * 2.1 + m) * 0.5) + b * w + n * (e * 1.1 + s * 1.5) * cos(cx * PI * 0.5);

  } else if (mode == ${FIELD_INDEX.tunnel}) {
    float z = 5.5 - r * 30.0;
    float th = a + r * uTwist * 2.0 + m * 0.5;
    float n = max(3.0, uSymmetry);
    float sector = mod(th, TAU / n) - PI / n;
    float poly = cos(PI / n) / cos(sector);
    float R = 2.9 * mix(1.0, poly, clamp(uShape, 0.0, 1.0)) - e * 1.15;
    p = vec3(sin(th) * R, cos(th) * R, z);
    float bend = max(0.0, 5.5 - z) * 0.045;
    p.xy += vec2(sin(m * 1.7), cos(m * 1.3)) * bend * bend * 6.0 * (0.12 + max(0.0, -uShape));

  } else if (mode == ${FIELD_INDEX.head}) {
    float y = 1.0 - r;
    float th = a + m;
    vec2 h = texture(tHead, vec2(x, y)).rg;
    float face = 0.35 + 0.65 * smoothstep(0.35, -0.55, cos(a));
    float R = h.r * (1.0 + max(-0.6, e) * 0.34 * face);
    float Y = mix(${HEAD_BOTTOM.toFixed(3)}, ${HEAD_TOP.toFixed(3)}, y);
    p = vec3(sin(a) * R, Y + 0.28, h.g + cos(a) * R) * 1.9;
    p.x += (step(0.55, fract(sin(floor(r * 26.0) * 91.7 + floor(m * 6.0)) * 43758.5)) - 0.5) * uShape * (0.25 + abs(e)) * 1.4;
    p.xz = turn(m + (r - 0.5) * uTwist) * p.xz;

  } else if (mode == ${FIELD_INDEX.towers}) {
    p = vec3(cx * 5.0, 0.0, (0.5 - r) * 10.0);
    p.y = e * 2.5 * (1.0 + uShape * 0.6) - 1.0;
    p.xz = turn(uTwist * 0.4 + m * 0.4) * p.xz;

  } else if (mode == ${FIELD_INDEX.helix}) {
    float th = x * TAU * (2.0 + uTwist) + r * TAU + m * 2.0;
    float flare = 1.0 + uShape * (cx * cx * 1.6 - 0.5);
    float R = (1.35 + e * 1.3) * flare;
    p = vec3(sin(th) * R, cx * 3.9, cos(th) * R);
  }

  p.xz = turn(uCurl * r * 1.5) * p.xz;
  return p * uScale + vec3(0.0, uLift, 0.0);
}
`;
