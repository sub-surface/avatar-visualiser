import { describe, expect, it } from 'vitest';
import { applyLook, autoDirect, clipIndexAt, cutAt, moveCut, removeCut, resolveScene, snapTime, TRANSITION_SECONDS } from '../src/core/timeline.js';
import { makeScene } from '../src/core/project.js';
import { LOOKS, SCENE } from '../src/core/schema.js';

const a = makeScene({ name: 'a', object: 'disc', field: 'none', ink: '#000000', displace: 1, mods: [] });
const b = makeScene({ name: 'b', object: 'none', field: 'wave', ink: '#ffffff', displace: 2, mods: [] });
const scenes = [a, b];
const clip = (id, t, scene, more = {}) => ({ id, t, scene: scene.id, shot: null, transition: 'cut', ...more });
const at = (clips, time, extra = {}) => ({ ...resolveScene({ scenes, clips, fallbackId: a.id, time, ...extra }) });

describe('resolving a moment', () => {
  it('shows the fallback scene when there are no cuts', () => {
    expect(at([], 12).sceneId).toBe(a.id);
  });

  it('changes exactly on the cut', () => {
    const clips = [clip('1', 0, a), clip('2', 10, b)];
    expect(at(clips, 9.999).sceneId).toBe(a.id);
    expect(at(clips, 10).sceneId).toBe(b.id);
    expect(clipIndexAt(clips, 10)).toBe(1);
  });

  it('blends numbers and colours through a morph, then lets go', () => {
    const clips = [clip('1', 0, a), clip('2', 10, b, { transition: 'morph' })];
    const middle = at(clips, 10 + TRANSITION_SECONDS.morph / 2);
    expect(middle.displace).toBeCloseTo(1.5, 5);
    expect(middle.ink).toMatch(/^#(7f7f7f|808080)$/);
    expect(middle.previous.object).toBe('disc');
    const after = at(clips, 10 + TRANSITION_SECONDS.morph);
    expect(after.previous).toBeNull();
    expect(after.displace).toBe(2);
  });

  it('starts a morph where the last scene left off', () => {
    const clips = [clip('1', 0, a), clip('2', 10, b, { transition: 'morph' })];
    expect(at(clips, 10).displace).toBeCloseTo(at(clips, 9.99).displace, 5);
  });

  it('gives the same answer in any order, so scrubbing is safe', () => {
    const clips = [clip('1', 0, a), clip('2', 4, b, { transition: 'glitch' }), clip('3', 8, a, { transition: 'flash' })];
    const out = {};
    const times = [8.1, 0.2, 4.1, 9, 4.1, 8.1];
    const seen = times.map((time) => JSON.stringify(resolveScene({ scenes, clips, fallbackId: a.id, time }, out)));
    expect(seen[2]).toBe(seen[4]);
    expect(seen[0]).toBe(seen[5]);
  });

  it('lets a cut override the shot', () => {
    expect(at([clip('1', 0, a, { shot: 'macro' })], 1).shot).toBe('macro');
  });

  it('keeps routed values inside their limits', () => {
    const wild = makeScene({ name: 'w', displace: 2.9, mods: [{ src: 'kick', dst: 'displace', amt: 1 }] });
    const frame = { env: { kick: 1 }, pulse: 0, lfo1: 0, lfo2: 0, progress: 0 };
    const state = resolveScene({ scenes: [wild], clips: [], fallbackId: wild.id, time: 0, frame });
    expect(state.displace).toBe(SCENE.displace.max);
  });

  it('opens a later track of a set on a tape glitch', () => {
    expect(at([], 0, { splice: true }).burst).toBe(1);
    expect(at([], 1, { splice: true }).burst).toBe(0);
    expect(at([], 0).burst).toBe(0);
  });
});

describe('editing cuts', () => {
  const clips = [clip('1', 0, a), clip('2', 10, b), clip('3', 20, a)];

  it('snaps to the beat grid', () => {
    expect(snapTime(1.12, { bpm: 120, offset: 0.1 })).toBeCloseTo(1.1, 6);
    expect(snapTime(0, { bpm: 120, offset: 0.3 })).toBeGreaterThanOrEqual(0);
  });

  it('cuts, and refuses to stack two cuts', () => {
    const { clips: next, id } = cutAt(clips, 5, a.id);
    expect(next.map((c) => c.t)).toEqual([0, 5, 10, 20]);
    expect(next.find((c) => c.id === id).scene).toBe(a.id);
    expect(cutAt(next, 5.05, a.id).id).toBeNull();
    expect(clips).toHaveLength(3);
  });

  it('starts from nothing', () => {
    expect(cutAt([], 5, b.id).clips.map((c) => [c.t, c.scene])).toEqual([[0, b.id], [5, b.id]]);
  });

  it('keeps a moved cut between its neighbours', () => {
    expect(moveCut(clips, '2', 50)[1].t).toBeLessThan(20);
    expect(moveCut(clips, '2', -5)[1].t).toBeGreaterThan(0);
    expect(moveCut(clips, '1', 5)).toBe(clips);
  });

  it('always leaves a clip at zero', () => {
    expect(removeCut(clips, '1')[0]).toMatchObject({ id: '2', t: 0 });
  });
});

describe('auto-direct', () => {
  const analysis = {
    bpm: 128, offset: 0, duration: 48,
    sections: [{ start: 0, end: 15, energy: 0.3 }, { start: 15, end: 30, energy: 0.95 }, { start: 30, end: 48, energy: 0.5 }],
  };

  it('cuts on bar lines, in order, starting at zero', () => {
    const clips = autoDirect(analysis, [a.id, b.id]);
    const bar = 240 / 128;
    expect(clips[0].t).toBe(0);
    clips.forEach((c, i) => {
      if (i) expect(c.t).toBeGreaterThan(clips[i - 1].t);
      expect(Math.abs(c.t / bar - Math.round(c.t / bar))).toBeLessThan(0.01);
      expect(c.t).toBeLessThan(48);
    });
    for (const s of analysis.sections) expect(clips.some((c) => Math.abs(c.t - s.start) < 0.01)).toBe(true);
  });

  it('cuts more when asked to, and repeats for the same seed', () => {
    const count = (pace) => autoDirect(analysis, [a.id, b.id], { pace, seed: 2 }).length;
    expect(count(0.9)).toBeGreaterThan(count(0.15));
    const strip = (list) => list.map(({ id, ...rest }) => rest);
    expect(strip(autoDirect(analysis, [a.id], { seed: 5 }))).toEqual(strip(autoDirect(analysis, [a.id], { seed: 5 })));
  });
});

describe('looks', () => {
  it('replace every look setting, not just the ones they name', () => {
    const scene = makeScene({ name: 'x', look: 'vhs' });
    applyLook(scene, 'clean');
    expect(scene.tracking).toBe(0);
    expect(scene.bloom).toBe(LOOKS.clean.bloom);
  });
});
