/**
 * store.js: the project, its undo history, and saving it. Everything that changes
 * the project goes through `edit`, so everything can be undone.
 */
import { cloneProject, sanitizeProject } from '../core/project.js';

const KEY = 'avatar_project';
const OLD_KEY = 'psychograph_params';
const LIMIT = 80;
/** Changes with the same tag this close together undo as one step. */
const MERGE_MS = 700;

/**
 * Undo rewinds what someone did. It keeps what was found out since (length, tempo,
 * a track's first cut) and stays on the track that is up.
 */
function carry(from, to) {
  const next = cloneProject(to);
  for (const track of next.tracks) {
    const known = !track.duration && from.tracks.find((t) => t.id === track.id && t.duration);
    if (known) Object.assign(track, { duration: known.duration, bpm: known.bpm, offset: known.offset, clips: track.clips.length ? track.clips : cloneProject(known.clips) });
  }
  const scenes = new Set(next.scenes.map((s) => s.id));
  for (const track of next.tracks) if (track.clips.some((c) => !scenes.has(c.scene))) track.clips = track.clips.map((c) => (scenes.has(c.scene) ? c : { ...c, scene: next.scenes[0].id }));
  if (next.tracks.some((t) => t.id === from.trackId)) next.trackId = from.trackId;
  return next;
}

export class Store extends EventTarget {
  constructor(project) {
    super();
    this.project = project;
    this.past = [];
    this.future = [];
    this.tag = '';
    this.at = 0;
    this.locked = false;
    this.timer = null;
  }

  /** The saved project, an old-format one, or null on a first visit. */
  static load() {
    for (const key of [KEY, OLD_KEY]) {
      try {
        const raw = localStorage.getItem(key);
        if (raw) return sanitizeProject(JSON.parse(raw));
      } catch { /* unreadable: treat as a first visit */ }
    }
    return null;
  }

  /**
   * @param {(project:object) => void} change mutates a private copy
   * @param {{tag?:string, silent?:boolean}} [options] `tag` merges a run of edits, such as one slider drag;
   *   `silent` keeps it out of undo (selection, analysis results)
   */
  edit(change, { tag = '', silent = false } = {}) {
    if (this.locked) return;
    const next = cloneProject(this.project);
    change(next);
    const now = Date.now();
    if (!silent) {
      const merge = tag && tag === this.tag && now - this.at < MERGE_MS && this.past.length;
      if (!merge) this.past.push(this.project);
      if (this.past.length > LIMIT) this.past.shift();
      this.future = [];
      this.tag = tag;
      this.at = now;
    }
    this.project = next;
    this.changed();
  }

  /** Swap in a whole new project, such as an opened file. */
  replace(project) {
    if (this.locked) return;
    this.past.push(this.project);
    this.future = [];
    this.tag = '';
    this.project = project;
    this.changed();
  }

  undo() {
    if (this.locked || !this.past.length) return false;
    this.future.push(this.project);
    this.project = carry(this.project, this.past.pop());
    this.tag = '';
    this.changed();
    return true;
  }

  redo() {
    if (this.locked || !this.future.length) return false;
    this.past.push(this.project);
    this.project = carry(this.project, this.future.pop());
    this.tag = '';
    this.changed();
    return true;
  }

  changed() {
    this.dispatchEvent(new Event('change'));
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), 400);
  }

  save() {
    clearTimeout(this.timer);
    try {
      localStorage.setItem(KEY, JSON.stringify(this.project));
    } catch (error) {
      console.warn('project not saved:', error.message);
    }
  }
}
