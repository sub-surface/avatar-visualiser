import { describe, expect, it } from 'vitest';
import { Store } from '../src/app/store.js';
import { sanitizeProject } from '../src/core/project.js';

const project = () => sanitizeProject({
  scenes: [{ id: 'a', name: 'one' }, { id: 'b', name: 'two' }],
  tracks: [{ id: 't1', title: 'first' }, { id: 't2', title: 'second' }],
  trackId: 't1', sceneId: 'a',
});

describe('undo', () => {
  it('keeps what was found out after the edit', () => {
    const store = new Store(project());
    store.edit((p) => { p.scenes[0].glow = 0.9; });
    store.edit((p) => { Object.assign(p.tracks[1], { duration: 200, bpm: 97, offset: 0.2, clips: [{ id: 'c', t: 0, scene: 'b', shot: null, transition: 'cut' }] }); }, { silent: true });
    store.undo();
    expect(store.project.scenes[0].glow).not.toBe(0.9);
    expect(store.project.tracks[1]).toMatchObject({ duration: 200, bpm: 97, offset: 0.2 });
    expect(store.project.tracks[1].clips).toHaveLength(1);
  });

  it('still undoes a tempo or cut someone made themselves', () => {
    const store = new Store(project());
    store.edit((p) => { Object.assign(p.tracks[0], { duration: 100, bpm: 120 }); }, { silent: true });
    store.edit((p) => { p.tracks[0].bpm = 140; });
    store.undo();
    expect(store.project.tracks[0].bpm).toBe(120);
    store.redo();
    expect(store.project.tracks[0].bpm).toBe(140);
  });

  it('stays on the track that is up, unless that track goes', () => {
    const store = new Store(project());
    store.edit((p) => { p.scenes[0].glow = 0.9; });
    store.edit((p) => { p.trackId = 't2'; }, { silent: true });
    store.undo();
    expect(store.project.trackId).toBe('t2');
    store.edit((p) => { p.tracks = [{ ...p.tracks[0], id: 't3' }]; p.trackId = 't3'; });
    store.undo();
    expect(store.project.tracks.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(['t1', 't2']).toContain(store.project.trackId);
  });

  it('never leaves a cut pointing at a scene that is gone', () => {
    const store = new Store(project());
    store.edit((p) => { p.scenes.push({ ...p.scenes[0], id: 'z' }); });
    store.edit((p) => { Object.assign(p.tracks[0], { duration: 50, clips: [{ id: 'c', t: 0, scene: 'z', shot: null, transition: 'cut' }] }); }, { silent: true });
    store.undo();
    const ids = new Set(store.project.scenes.map((s) => s.id));
    expect(store.project.tracks[0].clips.every((c) => ids.has(c.scene))).toBe(true);
  });
});
