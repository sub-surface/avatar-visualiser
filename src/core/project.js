/**
 * project.js: the saved document. Create, validate, migrate.
 *
 * { schemaVersion, signal, output, scenes[], sceneId, tracks[], trackId }
 * Media (audio, artwork, models) is kept separately; see audio/library.js.
 */
import { LOOKS, MOD_SOURCES, OUTPUT, SCENE, SHOTS, SIGNAL, TRANSITIONS } from './schema.js';
import { applyLook, newId, sortClips } from './timeline.js';
import { clamp } from './dsp.js';

export const SCHEMA_VERSION = 5;
/** The opening colours were cream and lilac until version 5 made them blue. */
const CREAM = '#e8d5b0';
const LILAC = '#b090c8';
const MAX_SCENES = 48;
const MAX_TRACKS = 64;
const MAX_CLIPS = 2000;
export const MAX_MODS = 8;

/** Gentle default wiring, so every new scene already moves with the music. */
export const DEFAULT_MODS = Object.freeze([
  { src: 'kick', dst: 'displace', amt: 0.16 },
  { src: 'hit', dst: 'glow', amt: 0.18 },
]);

const text = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').slice(0, max) : '');
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function sanitizeValue(rule, value) {
  if (rule.type === 'number') {
    if (value === undefined || value === null || value === '' || typeof value === 'boolean') return rule.value;
    const n = Number(value);
    if (!Number.isFinite(n)) return rule.value;
    return clamp(rule.integer ? Math.round(n) : n, rule.min, rule.max);
  }
  if (rule.type === 'enum') return rule.options.includes(String(value)) ? String(value) : rule.value;
  if (rule.type === 'boolean') return typeof value === 'boolean' ? value : rule.value;
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : rule.value;
}

function sanitizeBag(schema, source) {
  const out = {};
  for (const [key, rule] of Object.entries(schema)) out[key] = sanitizeValue(rule, isObject(source) ? source[key] : undefined);
  return out;
}

function sanitizeAnchor(raw) {
  if (!isObject(raw)) return null;
  const read = (key, fallback, min, max) => {
    const n = Number(raw[key]);
    return Number.isFinite(n) ? clamp(n, min, max) : fallback;
  };
  return { az: read('az', 0, -720, 720), el: read('el', 15, -89, 89), dist: read('dist', 1, 0.15, 12), y: read('y', 0, -10, 10) };
}

export function sanitizeScene(raw = {}) {
  const source = isObject(raw) ? raw : {};
  const scene = sanitizeBag(SCENE, source);
  scene.id = text(source.id, 40) || newId('s');
  scene.name = text(source.name, 40) || 'untitled';
  scene.anchor = sanitizeAnchor(source.anchor);
  scene.mods = (Array.isArray(source.mods) ? source.mods : DEFAULT_MODS)
    .filter((m) => isObject(m) && MOD_SOURCES.includes(m.src) && SCENE[m.dst]?.mod && Number.isFinite(Number(m.amt)))
    .slice(0, MAX_MODS)
    .map((m) => ({ src: m.src, dst: m.dst, amt: clamp(Number(m.amt), -1, 1) }));
  return scene;
}

/** Build a scene from partial values: `{ name, look?, ...params }`. */
export function makeScene(partial = {}) {
  const base = {};
  if (partial.look && LOOKS[partial.look]) applyLook(base, partial.look);
  return sanitizeScene({ ...base, ...partial, id: partial.id ?? newId('s') });
}

export function sanitizeTrack(raw = {}, sceneIds = []) {
  const source = isObject(raw) ? raw : {};
  const finite = (value, fallback, min, max) => (Number.isFinite(Number(value)) && value !== null && value !== '' ? clamp(Number(value), min, max) : fallback);
  const seen = new Set();
  const clips = (Array.isArray(source.clips) ? source.clips : [])
    .filter((c) => isObject(c) && Number.isFinite(Number(c.t)) && sceneIds.includes(c.scene))
    .slice(0, MAX_CLIPS)
    .map((c) => {
      let id = text(c.id, 40) || newId('c');
      if (seen.has(id)) id = newId('c');
      seen.add(id);
      return {
        id, t: Math.max(0, Number(c.t)), scene: c.scene,
        shot: SHOTS.includes(c.shot) ? c.shot : null,
        transition: TRANSITIONS.includes(c.transition) ? c.transition : 'cut',
      };
    });
  sortClips(clips);
  if (clips.length) clips[0].t = 0;
  return {
    id: text(source.id, 40) || newId('t'),
    title: text(source.title, 80),
    artist: text(source.artist, 80),
    genre: text(source.genre, 40),
    link: /^https:\/\//.test(source.link ?? '') ? text(source.link, 300) : '',
    bpm: finite(source.bpm, 120, 20, 400),
    offset: finite(source.offset, 0, 0, 60),
    duration: finite(source.duration, 0, 0, 86400),
    clips,
  };
}

/** Always returns a usable project, whatever it is given. */
export function sanitizeProject(raw) {
  const source = migrate(isObject(raw) ? raw : {});
  const seen = new Set();
  let scenes = (Array.isArray(source.scenes) ? source.scenes : []).filter(isObject).slice(0, MAX_SCENES).map(sanitizeScene);
  scenes = scenes.filter((scene) => !seen.has(scene.id) && seen.add(scene.id));
  if (!scenes.length) scenes = [makeScene({ name: 'one' })];
  // An opening scene saved before then, and never recoloured, follows the default.
  if (source.schemaVersion < 5) {
    for (const scene of scenes) if (scene.name === 'unknown planet' && scene.ink === CREAM && scene.peak === LILAC) scene.ink = SCENE.ink.value;
  }
  const ids = scenes.map((scene) => scene.id);
  const tracks = (Array.isArray(source.tracks) ? source.tracks : []).filter(isObject).slice(0, MAX_TRACKS).map((track) => sanitizeTrack(track, ids));
  return {
    schemaVersion: SCHEMA_VERSION,
    signal: sanitizeBag(SIGNAL, source.signal),
    output: sanitizeBag(OUTPUT, source.output),
    scenes,
    sceneId: ids.includes(source.sceneId) ? source.sceneId : ids[0],
    tracks,
    trackId: tracks.some((t) => t.id === source.trackId) ? source.trackId : tracks[0]?.id ?? null,
  };
}

export const cloneProject = (project) => structuredClone(project);

/* ── Migration from the flat v1–v3 documents ─────────────────────────────── */

const OLD_LOOK = { clean: 'clean', 'ps2-480': 'ps2', 'ps2-240': 'ps1', tape: 'tape', ghost: 'ghost', 'vhs-master': 'vhs', 'crt-90s': 'crt', 'ps1-retro': 'ps1' };
const OLD_WORLD = { void: 'void', 'neon-grid': 'grid', 'sunset-90s': 'dusk', 'deep-space': 'stars', 'sgi-slate': 'slate', 'cyber-green': 'phosphor', custom: 'image' };
const OLD_SHOT = { auto: 'auto', hero: 'hero', overhead: 'overhead', horizon: 'low', side: 'side', macro: 'macro', underslung: 'low', manual: 'free' };
const OLD_OUTPUT = { standard: ['1080', '30', 'high'], high: ['1080', '60', 'high'], lossless: ['1080', '60', 'master'], lofi: ['480', '30', 'draft'] };
const OLD_OBJECTS = ['cartridge', 'vinyl', 'cassette', 'floppy', 'custom'];
/** Old camera distances were in world units around a radius-5 subject. */
const OLD_DISTANCE = 15;

function migrate(source) {
  if (Array.isArray(source.scenes)) return source;
  const old = source.schemaVersion || 'colorA' in source || 'rows' in source || 'camStyles' in source;
  if (!old) return source;

  const n = (key, fallback) => (Number.isFinite(Number(source[key])) && source[key] !== null && source[key] !== undefined ? Number(source[key]) : fallback);
  const shared = {
    rows: n('rows', 72),
    detail: n('complexity', 8) * 32,
    displace: (n('maxDisp', 2.2) / 2.2) * n('reactivity', 1),
    fieldScale: n('fieldScale', 1),
    twist: n('fieldTwist', 0),
    flow: n('fieldFlow', 0.2),
    curl: n('fieldCurl', 0),
    symmetry: n('fieldSymmetry', 4),
    stereo: n('fieldStereo', 1) * 0.4,
    opacity: n('fieldOpacity', 0.85),
    history: clamp(n('fieldHistory', 1), 0, 1),
    range: n('freqRange', 0.62),
    // Old saves hold every value, so untouched stock colours look like a choice.
    ink: String(source.colorA).toLowerCase() === CREAM && String(source.colorB).toLowerCase() === LILAC ? SCENE.ink.value : source.colorA,
    peak: source.colorB,
    cycle: n('colorCycle', 0),
    base: source.isLight ? '#f0efec' : '#0b0b0d',
    world: source.isLight ? 'paper' : OLD_WORLD[source.skyboxPreset] ?? 'void',
    light: n('skyboxLightTone', 1),
    objectSpin: n('itemSpinSpeed', 0.5),
    spinSync: source.itemSpinBpmSync,
    objectReact: n('itemWobble', 0.6),
    objectGlitch: n('itemGlitch', 0.3) / 2,
    objectX: n('itemRotX', 0),
    objectY: n('itemRotY', 0),
    objectZ: n('itemRotZ', 0),
    shot: OLD_SHOT[source.cameraShot] ?? 'auto',
    motion: source.cameraMotion ?? 'still',
    cameraAmount: n('cameraAmount', 0.35),
    cameraSpeed: n('cameraSpeed', 0.35),
    cameraAudio: n('cameraAudio', 0.35),
    fov: n('cameraFov', 38),
  };
  const anchor = source.cameraAnchor ?? source.camStyles?.[0];
  if (isObject(anchor)) shared.anchor = { az: anchor.az, el: anchor.el, dist: (Number(anchor.dist) || OLD_DISTANCE) / OLD_DISTANCE, y: anchor.lookY };
  if (!source.cameraShot && Array.isArray(source.camStyles) && source.camStyles.length) shared.shot = 'free';

  const sequence = Array.isArray(source.exportSceneSequence) && source.exportSceneSequence.length ? source.exportSceneSequence : [];
  const current = source.visualCategory === 'item' ? source.activeItem ?? 'cartridge' : source.visualMode ?? source.mode ?? 'sphere';
  const names = [...new Set([current, ...sequence])].slice(0, 16);
  const scenes = names.map((name) => makeScene({
    ...shared,
    name,
    look: OLD_LOOK[source.lookProfile] ?? 'clean',
    ...(OLD_OBJECTS.includes(name) ? { object: name, field: 'none' } : { object: 'none', field: name }),
  }));

  const [size, fps, quality] = OLD_OUTPUT[source.exportPreset] ?? OLD_OUTPUT.standard;
  const vertical = source.exportOrientation === 'vertical';
  const track = source.title || source.artist
    ? [{ id: newId('t'), title: source.title, artist: source.artist, genre: source.genre, bpm: source.bpm }]
    : [];
  return {
    scenes,
    sceneId: scenes[0].id,
    tracks: track,
    signal: { gain: source.gain, smoothing: source.smoothing },
    output: {
      size, fps, quality,
      aspect: source.exportAspect === '4:3' ? (vertical ? '4:5' : '4:3') : (vertical ? '9:16' : '16:9'),
      titles: source.exportTitleCard === 'off' ? 'off' : source.vhsOsd ? 'osd' : source.exportTitleCard === 'bottom' ? 'card' : 'corner',
    },
  };
}
