import { describe, expect, it } from 'vitest';
import { MAX_MODS, SCHEMA_VERSION, makeScene, sanitizeProject } from '../src/core/project.js';
import { OUTPUT, SCENE } from '../src/core/schema.js';
import { PALETTES, PRESETS, paletteFrom, presetScene, shuffleScene, starterScenes } from '../src/core/presets.js';
import { createRandom } from '../src/core/dsp.js';

const inBounds = (scene) => {
  for (const [key, rule] of Object.entries(SCENE)) {
    const v = scene[key];
    if (rule.type === 'number') expect(v >= rule.min && v <= rule.max, `${scene.name}.${key}=${v}`).toBe(true);
    if (rule.type === 'enum') expect(rule.options, `${scene.name}.${key}`).toContain(v);
    if (rule.type === 'color') expect(v).toMatch(/^#[0-9a-f]{6}$/);
  }
};

describe('project documents', () => {
  it('makes something usable out of anything', () => {
    for (const junk of [null, undefined, 4, 'x', [], {}, { scenes: 'no' }, { scenes: [null, 3], tracks: [{}], trackId: 'ghost' }]) {
      const project = sanitizeProject(junk);
      expect(project.schemaVersion).toBe(SCHEMA_VERSION);
      expect(project.scenes.length).toBeGreaterThan(0);
      expect(project.scenes.some((s) => s.id === project.sceneId)).toBe(true);
      project.scenes.forEach(inBounds);
    }
  });

  it('survives a round trip', () => {
    const project = sanitizeProject({ scenes: starterScenes(), tracks: [{ title: 'x', bpm: 97.5, clips: [] }] });
    expect(sanitizeProject(JSON.parse(JSON.stringify(project)))).toEqual(project);
  });

  it('clamps numbers, drops unknown keys and bad colours', () => {
    const [scene] = sanitizeProject({ scenes: [{ displace: 1e9, rows: '40', ink: 'red', evil: 1, mods: Array(40).fill({ src: 'kick', dst: 'displace', amt: 9 }) }] }).scenes;
    expect(scene.displace).toBe(SCENE.displace.max);
    expect(scene.rows).toBe(40);
    expect(scene.ink).toBe(SCENE.ink.value);
    expect(scene).not.toHaveProperty('evil');
    expect(scene.mods).toHaveLength(MAX_MODS);
    expect(scene.mods[0].amt).toBe(1);
  });

  it('drops cuts to scenes that are gone and rejects unsafe links', () => {
    const { tracks: [track] } = sanitizeProject({ scenes: [{ id: 's', name: 'one' }], tracks: [{ link: 'javascript:alert(1)', clips: [{ t: 3, scene: 's' }, { t: 5, scene: 'gone' }] }] });
    expect(track.clips).toHaveLength(1);
    expect(track.clips[0].t).toBe(0);
    expect(track.link).toBe('');
  });
});

describe('opening projects from the old version', () => {
  const old = {
    schemaVersion: 3, visualMode: 'cathedral', visualCategory: 'field', rows: 90, colorA: '#ff0000', colorB: '#00ff00',
    title: 'Low Orbit', artist: 'Forss', bpm: 131, lookProfile: 'vhs-master', skyboxPreset: 'neon-grid', exportPreset: 'high', exportOrientation: 'vertical',
    exportSceneSequence: ['cathedral', 'vinyl'],
  };

  it('carries the look, colours, names and output across', () => {
    const project = sanitizeProject(old);
    const [first, second] = project.scenes;
    expect(first).toMatchObject({ field: 'cathedral', object: 'none', rows: 90, ink: '#ff0000', peak: '#00ff00', look: 'vhs', world: 'grid' });
    expect(second).toMatchObject({ object: 'vinyl', field: 'none' });
    expect(project.tracks[0]).toMatchObject({ title: 'Low Orbit', artist: 'Forss', bpm: 131 });
    expect(project.output).toMatchObject({ aspect: '9:16', fps: '60', size: '1080' });
  });

  it('turns the old light theme into paper', () => {
    expect(sanitizeProject({ colorA: '#111111', isLight: true }).scenes[0].world).toBe('paper');
  });
});

describe('presets', () => {
  it('are all complete and within limits', () => {
    expect(new Set(PRESETS.map((p) => p.name)).size).toBe(PRESETS.length);
    for (const { name, params } of PRESETS) {
      for (const key of Object.keys(params)) expect(key === 'anchor' || key in SCENE, `${name}.${key}`).toBe(true);
      const scene = presetScene(name);
      inBounds(scene);
      for (const [key, value] of Object.entries(params)) if (key !== 'anchor') expect(scene[key], `${name}.${key}`).toEqual(value);
    }
  });

  it('shuffle into scenes with something to look at', () => {
    const random = createRandom(11);
    for (let i = 0; i < 200; i++) {
      const scene = shuffleScene(random);
      inBounds(scene);
      expect(scene.object !== 'none' || scene.field !== 'none').toBe(true);
      expect(['custom', 'image']).not.toContain(scene.object);
      expect(scene.world).not.toBe('image');
    }
  });
});

describe('palette from a picture', () => {
  const pixels = (...runs) => new Uint8ClampedArray(runs.flatMap(([r, g, b, n]) => Array(n).fill([r, g, b, 255]).flat()));

  it('leads with the main colour and accents with the other', () => {
    const [ink, peak, base] = paletteFrom(pixels([220, 60, 40, 60], [30, 80, 200, 25]));
    const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    expect(rgb(ink)[0]).toBeGreaterThan(rgb(ink)[2]);
    expect(rgb(peak)[2]).toBeGreaterThan(rgb(peak)[0]);
    expect(Math.max(...rgb(base))).toBeLessThan(40);
  });

  it('stays grey for a grey cover, and survives an empty one', () => {
    const [ink] = paletteFrom(pixels([90, 90, 90, 50]));
    expect(ink).toBe('#e9e6df');
    expect(paletteFrom(new Uint8ClampedArray(0))).toEqual([...PALETTES[0]]);
  });
});

describe('scene defaults', () => {
  it('give every new scene its own id', () => {
    expect(makeScene().id).not.toBe(makeScene().id);
    expect(OUTPUT.fps.options).toContain('60');
  });
});
