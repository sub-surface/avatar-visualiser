/**
 * timeline.js: what is on screen at time t. Pure: preview and export both call
 * `resolveScene`, so what you direct is what you render.
 *
 * A clip is { id, t, scene, shot, transition }. It lasts until the next clip.
 */
import { LOOK_KEYS, LOOKS, SCENE, SHOTS } from './schema.js';
import { clamp, createRandom, lerp } from './dsp.js';

const NUMERIC = Object.keys(SCENE).filter((key) => SCENE[key].type === 'number');
const COLOURS = Object.keys(SCENE).filter((key) => SCENE[key].type === 'color');
const DISCRETE = Object.keys(SCENE).filter((key) => !['number', 'color'].includes(SCENE[key].type));

/** Seconds each transition takes, starting at the cut. */
export const TRANSITION_SECONDS = Object.freeze({ cut: 0, morph: 1.4, flash: 0.55, glitch: 0.38 });

export const sortClips = (clips) => clips.sort((a, b) => a.t - b.t);

export function clipIndexAt(clips, time) {
  let index = -1;
  for (let i = 0; i < clips.length && clips[i].t <= time + 1e-6; i++) index = i;
  return clips.length ? Math.max(0, index) : -1;
}

function mixHex(a, b, t) {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  let out = 0;
  for (const shift of [16, 8, 0]) out |= Math.round(lerp((pa >> shift) & 255, (pb >> shift) & 255, t)) << shift;
  return `#${out.toString(16).padStart(6, '0')}`;
}

export function sourceValue(name, frame) {
  switch (name) {
    case 'beat': return frame.pulse;
    case 'lfo1': return frame.lfo1;
    case 'lfo2': return frame.lfo2;
    case 'progress': return frame.progress;
    default: return frame.env[name] ?? 0;
  }
}

/** Apply a scene's modulation routes to `state` in place. */
export function applyMods(state, mods, frame, weight = 1) {
  if (!mods || !frame) return state;
  for (const { src, dst, amt } of mods) {
    const rule = SCENE[dst];
    if (!rule?.mod) continue;
    const span = rule.max - rule.min;
    state[dst] = clamp(state[dst] + sourceValue(src, frame) * amt * span * 0.5 * weight, rule.min, rule.max);
  }
  return state;
}

/** Resolved state: a flat scene plus the extras the stage needs for transitions. */
export function createState() {
  const state = {};
  for (const key of Object.keys(SCENE)) state[key] = SCENE[key].value;
  return { ...state, sceneId: '', anchor: null, previous: null, mix: 1, transition: 'cut', cutAge: Infinity, flash: 0, burst: 0 };
}

function copyScene(state, scene) {
  for (const key of Object.keys(SCENE)) state[key] = scene[key];
  state.sceneId = scene.id;
  state.anchor = scene.anchor;
}

/**
 * Resolve the state at `time`.
 *
 * @param {object} args
 * @param {object[]} args.scenes
 * @param {object[]} args.clips      sorted by t; empty → `fallbackId` is shown throughout
 * @param {string} args.fallbackId
 * @param {number} args.time
 * @param {object} [args.frame]      signal frame for modulation
 * @param {boolean} [args.splice]    this track follows another in a set: open on a tape glitch
 * @param {object} [out]             reused output object
 */
export function resolveScene({ scenes, clips, fallbackId, time, frame, splice = false }, out = createState()) {
  const byId = (id) => scenes.find((scene) => scene.id === id) ?? scenes[0];
  const index = clipIndexAt(clips, time);
  const clip = clips[index];
  const scene = byId(clip?.scene ?? fallbackId);
  copyScene(out, scene);
  if (clip?.shot) out.shot = clip.shot;
  out.clipId = clip?.id ?? null;
  out.previous = null;
  out.mix = 1;
  out.flash = 0;
  out.burst = 0;
  out.transition = clip?.transition ?? 'cut';
  out.cutAge = clip ? Math.max(0, time - clip.t) : Infinity;
  // Movement restarts with the clip so a shot always opens on its composition.
  out.shotTime = clip ? time - clip.t : time;

  let mods = scene.mods;
  const seconds = TRANSITION_SECONDS[out.transition] ?? 0;
  if (clip && index > 0 && out.cutAge < seconds) {
    const progress = out.cutAge / seconds;
    if (out.transition === 'morph') {
      const before = clips[index - 1];
      const from = byId(before.scene);
      const t = progress * progress * (3 - 2 * progress);
      out.previous = {
        field: from.field, object: from.object, world: from.world, finish: from.finish,
        shot: before.shot ?? from.shot, motion: from.motion, anchor: from.anchor,
        shotTime: time - before.t, sceneId: from.id,
      };
      out.mix = t;
      for (const key of NUMERIC) out[key] = lerp(from[key], scene[key], t);
      for (const key of COLOURS) out[key] = mixHex(from[key], scene[key], t);
      if (t < 0.5) for (const key of DISCRETE) if (!['field', 'object', 'world', 'finish', 'shot', 'motion'].includes(key)) out[key] = from[key];
      applyMods(out, from.mods, frame, 1 - t);
      applyMods(out, mods, frame, t);
      mods = null;
    } else if (out.transition === 'flash') {
      out.flash = (1 - progress) ** 2.2;
    } else if (out.transition === 'glitch') {
      out.burst = (1 - progress) ** 1.4;
    }
  }
  applyMods(out, mods, frame);
  if (splice) out.burst = Math.max(out.burst, clamp(1 - time / 0.7, 0, 1) ** 1.4);
  if (out.burst > 0) {
    out.tracking = Math.max(out.tracking, out.burst);
    out.jitter = Math.max(out.jitter, out.burst);
    out.chroma = Math.max(out.chroma, out.burst * 0.9);
    out.objectGlitch = Math.max(out.objectGlitch, out.burst);
  }
  return out;
}

export function applyLook(scene, name) {
  scene.look = name;
  if (!LOOKS[name]) return scene;
  for (const key of LOOK_KEYS) scene[key] = LOOKS[name][key] ?? SCENE[key].value;
  return scene;
}

/* Editing: every function returns a new, sorted clip array. */

let counter = 0;
export const newId = (prefix) => `${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`;

export function snapTime(time, { bpm = 120, offset = 0 } = {}, division = 1) {
  const step = (60 / bpm) * division;
  return Math.max(0, offset + Math.round((time - offset) / step) * step);
}

/** Split at `time`. The new clip repeats the scene there, ready to be changed. */
export function cutAt(clips, time, fallbackScene, minGap = 0.2) {
  const list = clips.length ? clips.map((c) => ({ ...c })) : [{ id: newId('c'), t: 0, scene: fallbackScene, shot: null, transition: 'cut' }];
  if (list.some((c) => Math.abs(c.t - time) < minGap)) return { clips: list, id: null };
  const host = list[clipIndexAt(list, time)];
  const clip = { id: newId('c'), t: time, scene: host.scene, shot: host.shot, transition: 'cut' };
  return { clips: sortClips([...list, clip]), id: clip.id };
}

export function moveCut(clips, id, time, minGap = 0.2) {
  const index = clips.findIndex((c) => c.id === id);
  if (index < 1) return clips; // the first clip always starts at zero
  const low = clips[index - 1].t + minGap;
  const high = (clips[index + 1]?.t ?? Infinity) - minGap;
  return clips.map((c, i) => (i === index ? { ...c, t: clamp(time, low, Math.max(low, high)) } : c));
}

export function removeCut(clips, id) {
  const index = clips.findIndex((c) => c.id === id);
  if (index < 0) return clips;
  const next = clips.filter((c) => c.id !== id);
  if (index === 0 && next.length) next[0] = { ...next[0], t: 0, transition: 'cut' };
  return next;
}

/**
 * Lay out a whole track: a scene per section, shots changing on bar lines,
 * faster when the music is louder.
 *
 * @param {object} analysis {bpm, offset, duration, sections}
 * @param {string[]} sceneIds in playing order
 * @param {{pace?: number, seed?: number}} [options] pace 0 (slow) to 1 (busy)
 */
export function autoDirect(analysis, sceneIds, { pace = 0.5, seed = 1 } = {}) {
  const random = createRandom(seed);
  const bar = 240 / analysis.bpm;
  const pool = SHOTS.filter((shot) => shot !== 'free' && shot !== 'auto');
  const clips = [];
  let last = '';
  const nextShot = () => {
    let shot;
    do shot = pool[Math.floor(random() * pool.length)]; while (shot === last);
    last = shot;
    return shot;
  };
  const sections = analysis.sections?.length ? analysis.sections : [{ start: 0, end: analysis.duration, energy: 0.5 }];
  // Long sections get more than one scene; quieter ones hold longer.
  let sceneIndex = 0;
  sections.forEach((section, i) => {
    const previous = sections[i - 1];
    const lift = previous ? section.energy - previous.energy : 0;
    const barsPerShot = clamp(Math.round(2 ** (3.6 - pace * 2.2 - section.energy * 1.6)), 1, 16);
    const barsPerScene = barsPerShot * (pace > 0.66 ? 3 : 4);
    const bars = Math.max(1, Math.round((section.end - section.start) / bar));
    for (let b = 0; b < bars; b += barsPerShot) {
      const t = i === 0 && b === 0 ? 0 : section.start + b * bar;
      if (t >= analysis.duration - Math.min(1.5, bar * 0.75)) break;
      // Don't leave a sliver of a shot before the next section.
      if (b > 0 && bars - b < Math.max(1, barsPerShot * 0.5)) break;
      const newScene = b === 0 || b % barsPerScene === 0;
      if (newScene && clips.length) sceneIndex = (sceneIndex + 1) % sceneIds.length;
      let transition = 'cut';
      if (b === 0 && clips.length) transition = lift > 0.12 ? 'flash' : lift < -0.12 ? 'morph' : 'glitch';
      else if (newScene && clips.length) transition = section.energy > 0.6 ? 'glitch' : 'morph';
      clips.push({
        id: newId('c'), t: +t.toFixed(4), scene: sceneIds[sceneIndex],
        shot: newScene ? null : nextShot(), transition,
      });
    }
  });
  if (!clips.length || clips[0].t > 0) clips.unshift({ id: newId('c'), t: 0, scene: sceneIds[0], shot: null, transition: 'cut' });
  return clips;
}
