import { describe, expect, it } from 'vitest';
import { bootWanted, setBootWanted } from '../src/boot/screen.js';
import { SCHEMA_VERSION, sanitizeProject } from '../src/core/project.js';
import { PALETTES, paletteFrom, presetScene, starterScenes } from '../src/core/presets.js';
import { SCENE } from '../src/core/schema.js';

function fakeStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
}

describe('boot preference', () => {
  it('shows the boot until told otherwise, and can be turned back on', () => {
    const storage = fakeStorage();
    expect(bootWanted(storage)).toBe(true);
    setBootWanted(false, storage);
    expect(bootWanted(storage)).toBe(false);
    setBootWanted(true, storage);
    expect(bootWanted(storage)).toBe(true);
  });

  it('shows the boot when storage is blocked', () => {
    const blocked = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(bootWanted(blocked)).toBe(true);
    expect(() => setBootWanted(false, blocked)).not.toThrow();
  });
});

describe('blue default look', () => {
  const blue = '#8fc6f7';
  const saved = (version, scene) => sanitizeProject({ schemaVersion: version, scenes: [{ name: 'unknown planet', ink: '#e8d5b0', peak: '#b090c8', ...scene }] }).scenes[0];

  it('is what a first visit opens on', () => {
    expect(SCENE.ink.value).toBe(blue);
    expect(presetScene('unknown planet').ink).toBe(blue);
    expect(sanitizeProject({ scenes: starterScenes() }).scenes[0].ink).toBe(blue);
    expect(paletteFrom(new Uint8ClampedArray(0))[0]).toBe(blue);
  });

  it('recolours an untouched opening scene saved earlier', () => {
    expect(saved(4).ink).toBe(blue);
  });

  it('keeps choices: other scenes, other colours, and cream picked since', () => {
    expect(saved(4, { name: 'mine' }).ink).toBe('#e8d5b0');
    expect(saved(4, { peak: '#ff0055' }).ink).toBe('#e8d5b0');
    expect(saved(SCHEMA_VERSION).ink).toBe('#e8d5b0');
    expect(PALETTES.map(([ink]) => ink)).toContain('#e8d5b0');
  });

  it('carries over to settings from before the rebuild', () => {
    const old = (colorA) => sanitizeProject({ schemaVersion: 3, rows: 60, colorA, colorB: '#b090c8' }).scenes[0].ink;
    expect(old('#E8D5B0')).toBe(blue);
    expect(old('#ff0000')).toBe('#ff0000');
  });
});
