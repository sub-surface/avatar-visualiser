/**
 * schema.js: every parameter, declared once. Drives validation, UI, modulation,
 * randomising and migration.
 *
 * `group` places a control in the interface; `more` tucks it behind "more".
 * `mod` marks numbers that modulation routes may target.
 */
const num = (value, min, max, group, label, extra = {}) => ({ type: 'number', value, min, max, group, label, mod: true, ...extra });
const int = (value, min, max, group, label, extra = {}) => num(value, min, max, group, label, { integer: true, mod: false, ...extra });
const pick = (value, options, group, label, extra = {}) => ({ type: 'enum', value, options, group, label, ...extra });
const flag = (value, group, label, extra = {}) => ({ type: 'boolean', value, group, label, ...extra });
const tint = (value, group, label, extra = {}) => ({ type: 'color', value, group, label, ...extra });

export const OBJECTS = ['none', 'disc', 'vinyl', 'cassette', 'minidisc', 'cartridge', 'card', 'floppy', 'phone', 'crt', 'speaker', 'star', 'blob', 'bust', 'custom'];
export const FINISHES = ['native', 'chrome', 'glass', 'wire', 'scan'];
export const FIELDS = ['none', 'sphere', 'bowl', 'wave', 'polar', 'topology', 'cathedral', 'ribbon', 'tunnel', 'scope', 'head', 'towers', 'helix'];
export const FIELD_STYLES = ['lines', 'mesh', 'ribs', 'points'];
export const WORLDS = ['void', 'grid', 'dusk', 'stars', 'slate', 'phosphor', 'memory', 'aqua', 'clouds', 'paper', 'art', 'image'];
export const SHOTS = ['auto', 'front', 'hero', 'overhead', 'low', 'side', 'macro', 'wide', 'free'];
export const MOTIONS = ['still', 'drift', 'orbit', 'pendulum', 'rail', 'push', 'handheld'];
export const TRANSITIONS = ['cut', 'morph', 'flash', 'glitch'];
export const MOD_SOURCES = ['sub', 'kick', 'mid', 'high', 'level', 'hit', 'beat', 'lfo1', 'lfo2', 'progress'];

/** Everything that defines one look. A scene is a flat bag of these. */
export const SCENE = Object.freeze({
  object: pick('none', OBJECTS, 'object', 'object'),
  finish: pick('native', FINISHES, 'object', 'finish'),
  objectScale: num(1, 0.2, 2.5, 'object', 'size', { random: [0.8, 1.15] }),
  objectSpin: num(0.5, -4, 4, 'object', 'spin', { random: [-0.8, 0.8] }),
  spinSync: flag(false, 'object', 'spin to tempo', { more: true }),
  objectReact: num(0.6, 0, 2, 'object', 'react', { random: [0.3, 1.1] }),
  objectGlitch: num(0.15, 0, 1, 'object', 'tear', { random: [0, 0.35] }),
  objectX: num(0, -180, 180, 'object', 'tilt x', { more: true, unit: '°' }),
  objectY: num(0, -180, 180, 'object', 'tilt y', { more: true, unit: '°' }),
  objectZ: num(0, -180, 180, 'object', 'tilt z', { more: true, unit: '°' }),
  objectLift: num(0, -4, 4, 'object', 'height', { more: true }),

  field: pick('sphere', FIELDS, 'field', 'field'),
  source: pick('spectrum', ['spectrum', 'waveform'], 'field', 'signal'),
  style: pick('lines', FIELD_STYLES, 'field', 'drawn as'),
  displace: num(1, 0, 3, 'field', 'displace', { random: [0.6, 1.6] }),
  fieldScale: num(1, 0.2, 3, 'field', 'size', { random: [0.85, 1.25] }),
  shape: num(0, -1, 1, 'field', 'shape', { random: [-0.7, 0.7] }),
  twist: num(0, -3, 3, 'field', 'twist', { random: [-0.8, 0.8] }),
  flow: num(0.2, -3, 3, 'field', 'flow', { random: [-0.6, 0.6] }),
  solid: num(0.9, 0, 1, 'field', 'hide behind', { random: [0.5, 1] }),
  rows: int(72, 2, 200, 'field', 'rows', { more: true, random: [40, 120] }),
  detail: int(256, 16, 512, 'field', 'detail', { more: true }),
  weight: num(1.4, 0.4, 8, 'field', 'line weight', { more: true, random: [1, 2] }),
  contrast: num(0.5, 0, 1, 'field', 'contrast', { more: true, random: [0.35, 0.75] }),
  stereo: num(0.4, -2, 2, 'field', 'stereo split', { more: true, random: [0, 0.8] }),
  curl: num(0, -2, 2, 'field', 'curl', { more: true, random: [-0.3, 0.3] }),
  symmetry: int(4, 1, 12, 'field', 'symmetry', { more: true, random: [2, 8] }),
  history: num(0.7, 0, 1, 'field', 'memory', { more: true, random: [0.5, 1] }),
  opacity: num(0.85, 0.02, 1, 'field', 'opacity', { more: true }),
  range: num(0.62, 0.05, 1, 'field', 'frequency range', { more: true, random: [0.4, 0.9] }),
  fieldLift: num(0, -5, 5, 'field', 'height', { more: true }),

  ink: tint('#8fc6f7', 'colour', 'ink'),
  peak: tint('#b090c8', 'colour', 'peak'),
  base: tint('#0b0b0d', 'colour', 'base'),
  cycle: num(0, 0, 1, 'colour', 'breathe', { random: [0, 0.4] }),
  glow: num(0.45, 0, 2, 'colour', 'glow', { random: [0.25, 0.9] }),

  world: pick('void', WORLDS, 'world', 'world'),
  worldAmount: num(0.8, 0, 1.5, 'world', 'presence', { random: [0.5, 1] }),
  worldMotion: num(0.5, 0, 2, 'world', 'movement', { random: [0.2, 0.9] }),
  worldReact: num(0.4, 0, 2, 'world', 'react', { random: [0.2, 0.8] }),
  fog: num(0.25, 0, 1, 'world', 'depth fade', { random: [0.1, 0.45] }),
  light: num(1, 0, 3, 'world', 'light', { random: [0.8, 1.3] }),
  lightAngle: num(35, -180, 180, 'world', 'light angle', { more: true, unit: '°', random: [-70, 70] }),

  look: pick('clean', ['clean', 'ps2', 'ps1', 'dream', 'tape', 'ghost', 'vhs', 'crt', 'custom'], 'look', 'look'),
  resolution: pick('full', ['full', '480', '240', '144'], 'look', 'resolution'),
  cadence: pick('full', ['full', '30', '24', '15', '12'], 'look', 'frame rate'),
  bloom: num(0.35, 0, 2, 'look', 'bloom'),
  trails: num(0, 0, 0.97, 'look', 'trails'),
  trailZoom: num(0, -1, 1, 'look', 'trail zoom', { more: true }),
  trailTurn: num(0, -1, 1, 'look', 'trail turn', { more: true }),
  chroma: num(0, 0, 1, 'look', 'colour bleed'),
  noise: num(0.04, 0, 1, 'look', 'noise'),
  scanlines: num(0, 0, 1, 'look', 'scanlines'),
  wobble: num(0, 0, 1, 'look', 'vertex wobble', { more: true }),
  bits: int(8, 2, 8, 'look', 'colour bits', { more: true }),
  dither: num(0, 0, 1, 'look', 'dither', { more: true }),
  interlace: num(0, 0, 1, 'look', 'interlace', { more: true }),
  tracking: num(0, 0, 1, 'look', 'tape tracking', { more: true }),
  jitter: num(0, 0, 1, 'look', 'sync jitter', { more: true }),
  curve: num(0, 0, 1, 'look', 'tube curve', { more: true }),
  vignette: num(0.25, 0, 1, 'look', 'vignette', { more: true }),

  shot: pick('auto', SHOTS, 'camera', 'shot'),
  motion: pick('drift', MOTIONS, 'camera', 'movement'),
  cameraAmount: num(0.35, 0, 2, 'camera', 'amount', { random: [0.15, 0.7] }),
  cameraSpeed: num(0.35, 0, 3, 'camera', 'speed', { random: [0.15, 0.6] }),
  cameraAudio: num(0.35, 0, 2, 'camera', 'react', { random: [0.15, 0.7] }),
  distance: num(1, 0.3, 3, 'camera', 'distance', { random: [0.85, 1.15] }),
  fov: num(38, 12, 110, 'camera', 'lens', { unit: '°', random: [26, 58] }),
  roll: num(0, -180, 180, 'camera', 'roll', { more: true, unit: '°' }),
});

/** Post settings bundled as looks. Anything omitted falls back to the schema default. */
export const LOOKS = Object.freeze({
  clean: { bloom: 0.35, noise: 0.04 },
  ps2: { resolution: '480', cadence: '30', bloom: 0.6, bits: 7, dither: 0.35, interlace: 0.35, noise: 0.06, scanlines: 0.08, chroma: 0.08 },
  ps1: { resolution: '240', cadence: '30', bloom: 0.12, bits: 5, dither: 0.9, wobble: 0.8, noise: 0.02, vignette: 0.1 },
  dream: { bloom: 1.35, trails: 0.55, trailZoom: 0.12, noise: 0.05, chroma: 0.1, vignette: 0.4 },
  tape: { resolution: '480', cadence: '30', bloom: 0.45, chroma: 0.55, noise: 0.28, scanlines: 0.12, interlace: 0.3, jitter: 0.12 },
  ghost: { resolution: '480', bloom: 0.5, trails: 0.9, trailZoom: 0.2, trailTurn: 0.08, noise: 0.06, chroma: 0.15 },
  vhs: { resolution: '480', cadence: '30', bloom: 0.55, chroma: 0.8, noise: 0.4, scanlines: 0.2, interlace: 0.4, tracking: 0.65, jitter: 0.4, curve: 0.12 },
  crt: { resolution: '480', bloom: 0.7, scanlines: 0.75, chroma: 0.2, noise: 0.05, curve: 0.5, vignette: 0.55 },
});
export const LOOK_KEYS = Object.keys(SCENE).filter((key) => SCENE[key].group === 'look' && key !== 'look');

/** Whole-project settings: they don't change from scene to scene. */
export const SIGNAL = Object.freeze({
  gain: num(1, 0, 4, 'signal', 'sensitivity', { mod: false }),
  smoothing: num(0.6, 0, 0.97, 'signal', 'smoothing', { mod: false }),
  lfo1Rate: num(0.25, 0, 4, 'signal', 'lfo 1 per beat', { mod: false }),
  lfo1Shape: pick('sine', ['sine', 'triangle', 'saw', 'square'], 'signal', 'lfo 1 shape'),
  lfo2Rate: num(0.0625, 0, 4, 'signal', 'lfo 2 per beat', { mod: false }),
  lfo2Shape: pick('triangle', ['sine', 'triangle', 'saw', 'square'], 'signal', 'lfo 2 shape'),
});

export const OUTPUT = Object.freeze({
  aspect: pick('16:9', ['16:9', '9:16', '1:1', '4:5', '4:3', '21:9'], 'output', 'frame'),
  size: pick('1080', ['480', '720', '1080', '1440', '2160'], 'output', 'size'),
  fps: pick('60', ['24', '25', '30', '50', '60'], 'output', 'frames per second'),
  quality: pick('high', ['draft', 'high', 'master'], 'output', 'quality'),
  titles: pick('corner', ['off', 'corner', 'card', 'osd'], 'output', 'titles'),
  titlesFor: pick('always', ['always', 'intro'], 'output', 'show titles'),
  titlesInSignal: flag(true, 'output', 'titles through the look'),
  tracklist: flag(true, 'output', 'tracklist between tracks'),
});
