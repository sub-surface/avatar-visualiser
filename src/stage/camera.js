/**
 * camera.js: where the camera is, as a pure function of scene, time and signal.
 * No memory, so scrubbing, preview and export always agree.
 */
import { clamp, lerp } from '../core/dsp.js';
import { FIELD_INFO } from './field-shapes.js';
import { OBJECT_INFO } from './objects/info.js';

const RAD = Math.PI / 180;

/** Offsets from the subject's own flattering angle; dist multiplies the fitted distance. */
const SHOT = Object.freeze({
  auto: { az: 0, el: 0, dist: 1, y: 0 },
  front: { az: 0, el: 0, dist: 1.02, y: 0, absolute: true },
  hero: { az: 32, el: 16, dist: 1.02, y: 0, absolute: true },
  overhead: { az: 8, el: 78, dist: 1.12, y: 0, absolute: true },
  low: { az: -20, el: -16, dist: 0.98, y: 0.25, absolute: true },
  side: { az: 84, el: 7, dist: 1.05, y: 0, absolute: true },
  macro: { az: 24, el: 10, dist: 0.52, y: 0.1, absolute: true },
  wide: { az: -14, el: 9, dist: 1.75, y: 0.1, absolute: true },
});

/** What we are looking at: size and best angle, from whichever layers are on. */
export function subjectOf(object, field, scale = {}) {
  const f = FIELD_INFO[field] ?? FIELD_INFO.none;
  const o = OBJECT_INFO[object] ?? OBJECT_INFO.none;
  const fr = f.radius * (scale.field ?? 1);
  const or = o.radius * (scale.object ?? 1);
  if (object === 'none') return { radius: fr, az: f.az, el: f.el, y: f.y, inside: Boolean(f.inside) };
  if (field === 'none') return { radius: or, az: o.az, el: o.el, y: o.y ?? 0, inside: false };
  // Together, the object leads and the field frames it.
  return { radius: Math.max(or * 1.3, fr * 0.84), az: o.az * 0.6, el: lerp(o.el, f.el, 0.55), y: 0, inside: Boolean(f.inside) };
}

function basePose(shot, anchor, subject) {
  if (shot === 'free' && anchor) return { ...anchor };
  const s = SHOT[shot] ?? SHOT.auto;
  let pose = s.absolute
    ? { az: s.az, el: s.el, dist: s.dist, y: s.y + subject.y }
    : { az: subject.az, el: subject.el, dist: 1, y: subject.y };
  if (subject.inside && s.absolute) {
    // Inside a tunnel or a nave, stay inside: angles become glances.
    pose = { az: pose.az * 0.16, el: pose.el * 0.14, dist: lerp(1, pose.dist, 0.45), y: subject.y + pose.y * 0.4 };
  }
  return pose;
}

function addMotion(pose, state, motion, time) {
  const amount = state.cameraAmount;
  const t = time * state.cameraSpeed;
  const out = { ...pose, x: 0, roll: 0 };
  if (motion === 'drift') {
    out.az += Math.sin(t * 0.61) * 14 * amount;
    out.el += Math.sin(t * 0.43 + 0.6) * 5 * amount - Math.sin(0.6) * 5 * amount;
    out.dist *= 1 + Math.sin(t * 0.37) * 0.07 * amount;
  } else if (motion === 'orbit') {
    out.az += t * 42 * amount;
  } else if (motion === 'pendulum') {
    out.az += Math.sin(t) * 34 * amount;
    out.el += Math.sin(t * 0.5) * 4 * amount;
    out.roll += Math.sin(t) * 3 * amount;
  } else if (motion === 'rail') {
    out.x += Math.sin(t * 0.6) * 2.4 * amount;
  } else if (motion === 'push') {
    out.dist *= 1 - 0.42 * amount * (1 - Math.exp(-t * 0.5));
  } else if (motion === 'handheld') {
    out.az += (Math.sin(t * 3.1) + Math.sin(t * 5.3 + 1.7) * 0.6 + Math.sin(t * 9.7) * 0.25) * 1.5 * amount;
    out.el += (Math.sin(t * 2.7 + 0.8) + Math.sin(t * 6.1) * 0.5) * 1.1 * amount;
    out.roll += Math.sin(t * 1.9 + 2.0) * 1.3 * amount;
  }
  return out;
}

/** Distance at which a sphere of `radius` just fits, in either orientation. */
export function fitDistance(radius, fov, aspect) {
  const tan = Math.tan((fov * RAD) / 2);
  return (radius * 1.08) / Math.sin(Math.atan(tan * Math.min(1, aspect)));
}

const shortestTurn = (from, to) => from + ((((to - from) % 360) + 540) % 360) - 180;

/**
 * @returns {{position:number[], target:number[], fov:number, roll:number, distance:number}}
 */
export function cameraPose(state, time, frame, aspect) {
  const scale = { object: state.objectScale, field: state.fieldScale };
  const shotTime = state.shotTime ?? time;
  const subject = subjectOf(state.object, state.field, scale);
  const base = basePose(state.shot, state.anchor, subject);
  let pose = addMotion(base, state, state.motion, shotTime);
  let radius = subject.radius;

  const before = state.previous;
  if (before && state.mix < 1) {
    const other = subjectOf(before.object, before.field, scale);
    const from = addMotion(basePose(before.shot, before.anchor, other), state, before.motion, before.shotTime);
    const t = state.mix;
    pose = {
      az: lerp(shortestTurn(pose.az, from.az), pose.az, t),
      el: lerp(from.el, pose.el, t), dist: lerp(from.dist, pose.dist, t),
      y: lerp(from.y, pose.y, t), x: lerp(from.x, pose.x, t), roll: lerp(from.roll, pose.roll, t),
    };
    radius = lerp(other.radius, radius, t);
  }

  const push = state.cameraAudio;
  const env = frame.env;
  const distance = Math.max(0.6, fitDistance(radius, state.fov, aspect) * pose.dist * state.distance * (1 - env.kick * push * 0.07));
  const el = clamp(pose.el, -89, 89) * RAD;
  const az = pose.az * RAD;
  const flat = Math.cos(el) * distance;
  const y = pose.y + env.sub * push * 0.12;
  // Rail slides the whole camera sideways, along its own right vector.
  const rx = Math.cos(az) * pose.x;
  const rz = -Math.sin(az) * pose.x;
  return {
    position: [Math.sin(az) * flat + rx, Math.sin(el) * distance + y, Math.cos(az) * flat + rz],
    target: [rx * 0.35, y, rz * 0.35],
    fov: state.fov,
    roll: pose.roll + state.roll,
    distance,
    // Before movement: what "free" has to start from for the picture not to jump.
    base: { az: base.az, el: base.el, dist: base.dist, y: base.y },
  };
}
