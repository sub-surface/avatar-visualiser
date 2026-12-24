/**
 * presets.js: finished scenes to start from, palettes, and a shuffle that only
 * deals combinations that belong together.
 */
import { LOOKS, SCENE } from './schema.js';
import { makeScene } from './project.js';
import { lerp } from './dsp.js';

const preset = (name, params, mods) => Object.freeze({ name, params: Object.freeze(params), mods });

/** Pulses the picture on the kick without shaking it apart. */
const PULSE = [{ src: 'kick', dst: 'displace', amt: 0.16 }, { src: 'hit', dst: 'glow', amt: 0.18 }];

export const PRESETS = Object.freeze([
  preset('unknown planet', {
    object: 'none', field: 'sphere', world: 'stars', look: 'clean',
    ink: '#8fc6f7', peak: '#b090c8', base: '#0b0b12', rows: 84, displace: 1.05, glow: 0.5, motion: 'drift', cameraAmount: 0.5,
  }, PULSE),
  preset('system browser', {
    object: 'disc', field: 'none', world: 'memory', look: 'ps2',
    ink: '#cfe3ff', peak: '#6f8cff', base: '#0a1030', objectSpin: 0.35, objectReact: 0.5, objectGlitch: 0, shot: 'hero', motion: 'drift',
  }, [{ src: 'sub', dst: 'worldAmount', amt: 0.3 }]),
  preset('phantom bust', {
    object: 'none', field: 'head', world: 'void', look: 'clean',
    ink: '#f0ead8', peak: '#ff7a59', base: '#0a0a0c', rows: 104, displace: 0.75, glow: 0.35, motion: 'pendulum', cameraAmount: 0.6, cameraSpeed: 0.3,
  }, [{ src: 'hit', dst: 'displace', amt: 0.22 }]),
  preset('chrome star', {
    object: 'star', finish: 'chrome', field: 'polar', world: 'aqua', look: 'dream',
    ink: '#e9fbff', peak: '#7fd4ff', base: '#0a4f8a', fieldScale: 1.1, displace: 0.5, opacity: 0.55, solid: 0, rows: 40, objectScale: 1.25, objectSpin: 0.45, light: 1, glow: 0.2, bloom: 0.35, trails: 0.35, motion: 'drift',
  }, [{ src: 'high', dst: 'glow', amt: 0.2 }]),
  preset('night drive', {
    object: 'cassette', field: 'cathedral', world: 'dusk', look: 'tape',
    ink: '#ffc38a', peak: '#ff4f93', base: '#170a28', displace: 0.8, opacity: 0.7, objectSpin: 0.3, objectScale: 0.95, motion: 'drift',
  }, PULSE),
  preset('signal temple', {
    object: 'none', field: 'cathedral', world: 'grid', look: 'ps2',
    ink: '#dfe8ff', peak: '#8a7bff', base: '#090a18', displace: 1.1, rows: 90, flow: 0.35, motion: 'push', cameraAmount: 0.6, cameraSpeed: 0.2,
  }, PULSE),
  preset('oscilloscope kiss', {
    object: 'none', field: 'scope', source: 'waveform', world: 'phosphor', look: 'crt',
    ink: '#a8ffcf', peak: '#eafff3', base: '#03120b', worldAmount: 0.45, trails: 0.72, weight: 2, displace: 1.1, solid: 0, history: 0.35, shot: 'front', motion: 'still',
  }, [{ src: 'level', dst: 'glow', amt: 0.3 }]),
  preset('memory card', {
    object: 'card', field: 'none', world: 'memory', look: 'ps2',
    ink: '#d9f2e8', peak: '#4fc7a4', base: '#06181c', objectSpin: 0.5, motion: 'pendulum', cameraAmount: 0.4,
  }, [{ src: 'kick', dst: 'worldReact', amt: 0.3 }]),
  preset('spectral canyon', {
    object: 'none', field: 'wave', world: 'dusk', look: 'clean',
    ink: '#ffe0b8', peak: '#e2556f', base: '#160d1e', worldAmount: 0.6, displace: 1.35, rows: 110, flow: 0.5, shot: 'free', anchor: { az: 0, el: 9, dist: 0.86, y: 0.5 }, motion: 'rail', cameraAmount: 0.4,
  }, PULSE),
  preset('late caller', {
    object: 'phone', field: 'none', world: 'clouds', look: 'dream',
    ink: '#ffffff', peak: '#ff9ed1', base: '#6fa8dc', objectSpin: 0.2, bloom: 0.75, trails: 0.3, motion: 'drift', cameraAmount: 0.6,
  }, [{ src: 'hit', dst: 'objectScale', amt: 0.06 }]),
  preset('sonar bloom', {
    object: 'none', field: 'polar', world: 'void', look: 'clean',
    ink: '#bfe6e0', peak: '#f3b46b', base: '#071014', displace: 1.25, rows: 96, twist: 0.4, symmetry: 6, shot: 'overhead', motion: 'orbit', cameraAmount: 0.35,
  }, PULSE),
  preset('dub plate', {
    object: 'vinyl', field: 'none', world: 'slate', look: 'clean',
    ink: '#e6ded0', peak: '#d9552e', base: '#26241f', objectSpin: 0.5, objectReact: 0.4, objectGlitch: 0.05, shot: 'hero', motion: 'push', cameraAmount: 0.4, cameraSpeed: 0.12,
  }, [{ src: 'sub', dst: 'light', amt: 0.14 }]),
  preset('wire memory', {
    object: 'cartridge', finish: 'wire', field: 'tunnel', world: 'void', look: 'ps1',
    ink: '#c8d4ff', peak: '#ff6bd6', base: '#07070f', displace: 0.8, flow: 0.7, objectSpin: 0.6, solid: 0, opacity: 0.6, motion: 'handheld', cameraAmount: 0.4,
  }, PULSE),
  preset('ghost channel', {
    object: 'crt', field: 'none', world: 'void', look: 'vhs',
    ink: '#d5e6e0', peak: '#7ca6ff', base: '#0a0c10', objectSpin: 0.12, objectGlitch: 0.3, shot: 'hero', motion: 'handheld', cameraAmount: 0.35,
  }, [{ src: 'hit', dst: 'tracking', amt: 0.3 }]),
  preset('soft topology', {
    object: 'blob', finish: 'chrome', field: 'topology', world: 'paper', look: 'clean',
    ink: '#1c1d22', peak: '#3b5bdb', base: '#e6e4de', displace: 0.6, fieldScale: 1.15, solid: 0, opacity: 0.8, rows: 64, glow: 0, bloom: 0.1, light: 0.55, objectScale: 0.95, motion: 'drift',
  }, [{ src: 'sub', dst: 'fieldScale', amt: 0.06 }]),
  preset('low end theory', {
    object: 'speaker', field: 'none', world: 'art', look: 'clean',
    ink: '#f2e6d6', peak: '#e0764a', base: '#1a1512', objectSpin: 0.12, objectReact: 1.2, shot: 'hero', motion: 'push', cameraAmount: 0.35, cameraSpeed: 0.15,
  }, [{ src: 'kick', dst: 'worldAmount', amt: 0.18 }]),
  preset('helical', {
    object: 'minidisc', field: 'helix', source: 'waveform', world: 'slate', look: 'ps2',
    ink: '#dff3ff', peak: '#59d0e0', base: '#0d1a24', worldAmount: 0.45, fieldScale: 1.15, solid: 0, objectScale: 1.15, objectSpin: 0.5, motion: 'orbit', cameraAmount: 0.2,
  }, PULSE),
  preset('tower block', {
    object: 'none', field: 'towers', world: 'grid', look: 'ps1',
    ink: '#ffd9a0', peak: '#ff5a5a', base: '#120b16', displace: 1.3, rows: 36, motion: 'orbit', cameraAmount: 0.22,
  }, PULSE),
]);

/** The scenes a new project opens with: one of each flavour. */
export const STARTERS = Object.freeze(['unknown planet', 'system browser', 'phantom bust', 'chrome star', 'spectral canyon', 'dub plate']);

export function presetScene(name) {
  const found = PRESETS.find((p) => p.name === name) ?? PRESETS[0];
  return makeScene({ ...found.params, name: found.name, mods: found.mods?.map((m) => ({ ...m })) });
}

export const starterScenes = () => STARTERS.map(presetScene);

/** ink, peak, base. Every one holds up as lines on its own ground. */
export const PALETTES = Object.freeze([
  ['#8fc6f7', '#b090c8', '#0b0b0d'], // sky and lilac, the default
  ['#e8d5b0', '#b090c8', '#0b0b0d'], // dusty cream, lilac
  ['#cfe3ff', '#6f8cff', '#0a1030'], // console blue
  ['#f0ead8', '#ff7a59', '#0a0a0c'], // bone, ember
  ['#a8ffcf', '#eafff3', '#03120b'], // phosphor
  ['#ffc38a', '#ff4f93', '#170a28'], // sodium and rose
  ['#e9fbff', '#7fd4ff', '#0c5c96'], // pool
  ['#d9f2e8', '#4fc7a4', '#06181c'], // jade
  ['#e6ded0', '#d9552e', '#26241f'], // rust
  ['#dfe8ff', '#8a7bff', '#090a18'], // ultraviolet
  ['#1c1d22', '#3b5bdb', '#efeee9'], // ink on paper
  ['#2a2320', '#c4472b', '#e9dfce'], // riso
  ['#ffffff', '#ff9ed1', '#6fa8dc'], // sky and bubblegum
]);

const LIGHT_WORLDS = ['paper', 'clouds'];
/** Objects that read well without anything around them, and fields that suit company. */
const SOLO_FIELDS = ['sphere', 'bowl', 'wave', 'polar', 'topology', 'cathedral', 'ribbon', 'tunnel', 'scope', 'head', 'towers', 'helix'];
const COMPANION_FIELDS = ['polar', 'topology', 'cathedral', 'tunnel', 'helix'];
const DARK_WORLDS = ['void', 'void', 'grid', 'dusk', 'stars', 'slate', 'memory', 'phosphor', 'art'];
const SHUFFLE_OBJECTS = ['disc', 'vinyl', 'cassette', 'minidisc', 'cartridge', 'card', 'floppy', 'phone', 'crt', 'speaker', 'star', 'blob', 'bust'];

const pickFrom = (random, list) => list[Math.floor(random() * list.length)];
const brightness = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return (((n >> 16) & 255) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11) / 255;
};

/**
 * Deal a new scene.
 * @param {() => number} random
 * @param {{keep?: object}} [options] `keep`: params to hold on to (such as the palette)
 */
export function shuffleScene(random = Math.random, { keep = {} } = {}) {
  const params = {};
  for (const [key, rule] of Object.entries(SCENE)) {
    if (!rule.random) continue;
    const [lo, hi] = rule.random;
    const value = lerp(lo, hi, random());
    params[key] = rule.integer ? Math.round(value) : +value.toFixed(3);
  }
  const roll = random();
  if (roll < 0.42) {
    Object.assign(params, { object: 'none', field: pickFrom(random, SOLO_FIELDS) });
  } else if (roll < 0.72) {
    Object.assign(params, { object: pickFrom(random, SHUFFLE_OBJECTS), field: 'none' });
  } else {
    Object.assign(params, {
      object: pickFrom(random, SHUFFLE_OBJECTS), field: pickFrom(random, COMPANION_FIELDS),
      solid: 0, opacity: 0.55, displace: 0.7, fieldScale: 1.3, objectScale: 0.85,
    });
  }
  const [ink, peak, base] = keep.base ? [keep.ink, keep.peak, keep.base] : pickFrom(random, PALETTES);
  const light = brightness(base) > 0.35;
  params.world = light ? pickFrom(random, base === '#6fa8dc' ? ['clouds', 'aqua'] : LIGHT_WORLDS) : base === '#0c5c96' ? 'aqua' : pickFrom(random, DARK_WORLDS);
  params.finish = params.object !== 'none' && random() < 0.3 ? pickFrom(random, ['chrome', 'glass', 'wire', 'scan']) : 'native';
  params.source = params.field === 'scope' || random() < 0.2 ? 'waveform' : 'spectrum';
  params.style = random() < 0.75 ? 'lines' : pickFrom(random, ['mesh', 'ribs', 'points']);
  params.look = pickFrom(random, ['clean', 'clean', 'ps2', 'ps2', 'ps1', 'dream', 'tape', 'ghost', 'vhs', 'crt']);
  params.shot = params.field === 'none' ? pickFrom(random, ['auto', 'hero', 'hero', 'macro']) : 'auto';
  params.motion = pickFrom(random, ['drift', 'drift', 'orbit', 'pendulum', 'rail', 'push', 'handheld']);
  const mods = [
    { src: pickFrom(random, ['kick', 'sub', 'hit']), dst: params.field === 'none' ? 'objectScale' : 'displace', amt: params.field === 'none' ? 0.05 : +lerp(0.08, 0.24, random()).toFixed(2) },
    { src: pickFrom(random, ['hit', 'high', 'beat']), dst: 'glow', amt: +lerp(0.08, 0.24, random()).toFixed(2) },
  ];
  // Light grounds don't glow; they print.
  if (light) Object.assign(params, { glow: 0, look: 'clean' });
  const { name = shuffleName(random), ...held } = keep;
  return makeScene({ ...LOOKS[params.look], ...params, ink, peak, base, mods, ...held, name });
}

const FIRST = ['velvet', 'hollow', 'soft', 'cobalt', 'second', 'paper', 'slow', 'violet', 'northern', 'silent', 'blank', 'distant', 'minor', 'liquid', 'salt', 'neon', 'borrowed', 'winter'];
const SECOND = ['signal', 'garden', 'engine', 'harbour', 'static', 'orbit', 'parade', 'window', 'mirror', 'transit', 'lobby', 'antenna', 'carousel', 'arcade', 'tide', 'monitor', 'satellite', 'corridor'];
const shuffleName = (random) => `${pickFrom(random, FIRST)} ${pickFrom(random, SECOND)}`;

/* ── Palette from a picture ──────────────────────────────────────────────── */

const toHsl = (r, g, b) => {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const R = r / 255;
  const G = g / 255;
  const h = max === R ? ((G - b / 255) / d) % 6 : max === G ? (b / 255 - R) / d + 2 : (R - G) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
};

const fromHsl = (h, s, l) => {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const at = (n) => {
    const k = (n + h / 60) % 6;
    return l + c / 2 - c * Math.max(0, Math.min(1, k, 4 - k));
  };
  // Offsets 5, 3, 1 give red, green, blue.
  return `#${[5, 3, 1].map((n) => Math.round(at(n) * 255).toString(16).padStart(2, '0')).join('')}`;
};

/**
 * ink, peak and base from RGBA pixels: the most-used hue tints ink and ground, the
 * strongest different hue becomes the peak.
 * @returns {[string, string, string]}
 */
export function paletteFrom(pixels) {
  const hues = Array.from({ length: 24 }, () => ({ weight: 0, h: 0, s: 0 }));
  let greyLight = 0;
  let count = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const [h, s, l] = toHsl(pixels[i], pixels[i + 1], pixels[i + 2]);
    count++;
    greyLight += l;
    const weight = s * (1 - Math.abs(2 * l - 1));
    if (weight < 0.04) continue;
    const bin = hues[Math.min(23, Math.floor(h / 15))];
    bin.weight += weight;
    bin.h += h * weight;
    bin.s += s * weight;
  }
  if (!count) return [...PALETTES[0]];
  const ranked = hues.filter((b) => b.weight > 0).sort((a, b) => b.weight - a.weight).map((b) => ({ weight: b.weight, h: b.h / b.weight, s: b.s / b.weight }));
  if (!ranked.length || ranked[0].weight < count * 0.004) {
    // A black and white cover keeps its restraint.
    return greyLight / count > 0.72 ? ['#1b1b1e', '#6d6d74', '#ecebe7'] : ['#e9e6df', '#9b9aa3', '#0c0c0e'];
  }
  const lead = ranked[0];
  const apart = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
  const second = ranked.find((b) => apart(b.h, lead.h) > 40 && b.weight > lead.weight * 0.12);
  const accentHue = second?.h ?? (lead.h + 32) % 360;
  const accentSat = second?.s ?? lead.s;
  return [
    fromHsl(lead.h, Math.min(0.62, lead.s * 0.7), 0.84),
    fromHsl(accentHue, Math.min(0.85, Math.max(0.35, accentSat)), 0.64),
    fromHsl(lead.h, Math.min(0.45, lead.s * 0.6), 0.055),
  ];
}
