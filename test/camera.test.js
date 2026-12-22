import { describe, expect, it } from 'vitest';
import { cameraPose, fitDistance, subjectOf } from '../src/stage/camera.js';
import { createState } from '../src/core/timeline.js';
import { FIELDS, MOTIONS, OBJECTS, SHOTS } from '../src/core/schema.js';

const frame = { env: { kick: 0, sub: 0 } };
const pose = (values, time = 3, aspect = 16 / 9) => cameraPose({ ...createState(), ...values }, time, frame, aspect);

describe('camera', () => {
  it('is always somewhere sensible', () => {
    for (const object of OBJECTS) for (const field of FIELDS) for (const shot of SHOTS) {
      const p = pose({ object, field, shot });
      for (const v of [...p.position, ...p.target, p.distance]) expect(Number.isFinite(v)).toBe(true);
      expect(p.distance).toBeGreaterThan(0.5);
    }
  });

  it('has no memory: the same moment is the same picture', () => {
    for (const motion of MOTIONS) {
      const first = pose({ motion }, 7);
      pose({ motion }, 100);
      expect(pose({ motion }, 7)).toEqual(first);
    }
  });

  it('backs off for tall frames so the subject still fits', () => {
    expect(fitDistance(2, 40, 9 / 16)).toBeGreaterThan(fitDistance(2, 40, 16 / 9));
  });

  it('holds still when told to', () => {
    expect(pose({ motion: 'still', field: 'wave' }, 1)).toEqual(pose({ motion: 'still', field: 'wave' }, 9));
  });

  it('keeps the picture when a drag takes over from a shot', () => {
    const state = { ...createState(), field: 'sphere', shot: 'hero', motion: 'drift' };
    const before = cameraPose(state, 5, frame, 1.6);
    const after = cameraPose({ ...state, shot: 'free', anchor: before.base }, 5, frame, 1.6);
    after.position.forEach((v, i) => expect(v).toBeCloseTo(before.position[i], 6));
  });

  it('frames an object with a field around it wider than the object alone', () => {
    expect(subjectOf('disc', 'polar').radius).toBeGreaterThan(subjectOf('disc', 'none').radius);
  });
});
