/**
 * studio.js: everything the app can do, with no interface attached. Owns the stage,
 * the sound, the project and the media; the UI calls it and listens for events.
 *
 * Events: 'change' (project), 'media' (tracks, art or models), 'tick' (every drawn
 * frame), 'mode' (idle / track / live / rendering), 'notice' (detail: a message).
 */
import { Stage } from '../stage/stage.js';
import { Session } from '../stage/session.js';
import { Titles } from '../stage/titles.js';
import { Player } from '../audio/player.js';
import { LiveInput } from '../audio/live.js';
import { library } from '../audio/library.js';
import { analyse } from '../audio/analyse.js';
import { readTags } from '../audio/tags.js';
import { DEMO, renderDemo } from '../audio/demo.js';
import { Store } from './store.js';
import { describe } from '../export/spec.js';
import { sanitizeProject, sanitizeTrack } from '../core/project.js';
import { FFT_SIZE } from '../core/signal.js';
import { applyLook, autoDirect, clipIndexAt, newId, snapTime } from '../core/timeline.js';
import { paletteFrom, shuffleScene, starterScenes } from '../core/presets.js';

const AUDIO = /\.(mp3|wav|flac|ogg|oga|opus|m4a|aac|aif|aiff|webm)$/i;
const IMAGE = /\.(png|jpe?g|webp|avif|gif)$/i;
const MODEL = /\.(glb|gltf|obj|stl|dae)$/i;
const SIDECAR = /\.(bin|mtl|png|jpe?g|webp|tga|bmp|gif)$/i;
/** Seconds of signal the scrolling fields remember, replayed after a jump. */
const MEMORY = 4.2;
const MAX_WIDTH = 2560;

/** A slow, made-up signal for when nothing is playing. */
class Idle {
  constructor() {
    this.pcm = [new Float32Array(FFT_SIZE), new Float32Array(FFT_SIZE)];
    this.track = { bpm: 84, offset: 0, clips: [] };
  }

  at(time) {
    const [left, right] = this.pcm;
    const swell = 0.6 + 0.4 * Math.sin(time * 0.4);
    const beat = (time * 1.4) % 1;
    const thump = Math.exp(-beat * 7) * 0.45;
    for (let i = 0; i < FFT_SIZE; i++) {
      const t = time + i / 44100;
      const pad = Math.sin(t * 691) * 0.12 + Math.sin(t * 1384 + Math.sin(t * 3) * 2) * 0.09 + Math.sin(t * 2614 + time) * 0.05;
      const air = Math.sin(t * 9100 + Math.sin(t * 6151) * 3) * 0.018 + Math.sin(t * 21000 + Math.sin(t * 13007) * 4) * 0.012;
      const low = Math.sin(t * 320) * thump;
      left[i] = (pad * swell + air) + low;
      right[i] = (pad * (1.2 - swell * 0.4) + air * Math.sin(time * 0.9)) + low;
    }
    return this.pcm;
  }
}

export const loadImage = async (blob) => createImageBitmap(blob, { imageOrientation: 'from-image' });

export class Studio extends EventTarget {
  constructor(canvas) {
    super();
    this.canvas = canvas;
    const saved = Store.load();
    this.firstVisit = !saved;
    this.store = new Store(saved ?? this.fresh());
    this.stage = new Stage(canvas);
    this.session = new Session(this.stage);
    this.titles = new Titles();
    this.player = new Player();
    this.live = new LiveInput(this.player);
    this.idle = new Idle();
    this.idleTime = 0;

    /**
     * Per-track media: { file, art (bitmap), analysis, studied, missing }. Buffers are
     * decoded on demand. 'loose' holds artwork added before there is a track.
     */
    this.media = new Map();
    this.buffer = null;
    this.bufferId = null;
    this.modelName = '';
    this.clipId = null;
    this.job = null;
    this.showTitles = false;
    this.pinned = null;
    this.dirty = 30;
    this.scale = 1;
    this.slow = 0;
    this.fps = 60;
    this.last = 0;
    this.loadToken = 0;
    /** Moves on when something newer replaces what is still being opened. */
    this.addToken = 0;
    this.busy = '';
    this.good = 0;
    this.patience = 600;
    this.eased = null;
    this.settled = 0;

    this.store.addEventListener('change', () => this.projectChanged());
    this.player.addEventListener('ended', () => this.trackEnded());
    this.player.addEventListener('seek', () => this.jumped());
    this.player.addEventListener('change', () => { this.dirty = 30; this.emit('mode'); });
    this.live.onend = () => { this.emit('mode'); this.notice('Live input ended.'); };
    // The graphics driver can reset underneath a page. Three rebuilds what it
    // uploaded; what was rendered once and kept has to be asked for again.
    canvas.addEventListener('webglcontextrestored', () => { this.stage.recover(); this.dirty = 60; });
    this.project_ = this.store.project;
    this.tick = this.tick.bind(this);
  }

  /** The old boot chord: as the boot ends, or when looking around without it. Once a visit. */
  async greet(options) {
    if (this.greeted) return;
    this.greeted = true;
    this.chime = await this.player.chime('./Startup.wav', 0.25, options).catch(() => null);
  }

  fresh() {
    return sanitizeProject({ scenes: starterScenes() });
  }

  emit(name, detail) {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }

  notice(message) {
    this.emit('notice', message);
  }

  /** Say what is being waited for; '' when it's done. */
  waiting(what) {
    this.busy = what;
    this.emit('busy', what);
  }

  /* ── What is current ─────────────────────────────────────────────────── */

  get project() { return this.store.project; }
  get track() { return this.project.tracks.find((t) => t.id === this.project.trackId) ?? null; }
  get analysis() { return this.media.get(this.project.trackId)?.analysis ?? null; }
  /** Where the sound comes from: live, track or idle. */
  get source() { return this.live.active ? 'live' : this.buffer && this.bufferId === this.project.trackId ? 'track' : 'idle'; }
  get mode() { return this.job ? 'rendering' : this.source; }
  /** The track that is up has no sound here, as when a project comes from someone else. */
  get silent() { return Boolean(this.track && this.source === 'idle' && this.media.get(this.track.id)?.missing); }

  get time() {
    if (this.source === 'track') return this.player.time;
    return this.source === 'live' ? this.live.time : this.idleTime;
  }

  get clip() {
    const clips = this.track?.clips ?? [];
    // Without its sound a track isn't running, so none of its cuts are on screen.
    if (this.source !== 'track' || !clips.length) return null;
    return clips[clipIndexAt(clips, this.time)] ?? null;
  }

  /** The scene on screen: what every control edits. */
  get scene() {
    const id = this.clip?.scene ?? this.project.sceneId;
    return this.project.scenes.find((s) => s.id === id) ?? this.project.scenes[0];
  }

  projectChanged() {
    const { project } = this;
    if (project.trackId !== this.project_.trackId) this.openTrack(project.trackId);
    else this.applyMedia();
    this.project_ = project;
    this.dirty = 30;
    this.emit('change');
  }

  /* ── The loop ────────────────────────────────────────────────────────── */

  async start() {
    // Begin mid-breath, with the scrolling fields already full.
    for (; this.idleTime < MEMORY; this.idleTime += 1 / 20) this.advance('idle', 1 / 20);
    await Promise.race([this.stage.prime(), new Promise((resolve) => setTimeout(resolve, 8000))]).catch(() => {});
    this.last = performance.now();
    requestAnimationFrame(this.tick);
  }

  /** Fit the canvas to its box on the page, in real pixels. */
  resize(cssWidth, cssHeight) {
    this.box = [cssWidth, cssHeight];
    if (this.job) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 1.6) * this.scale;
    const fit = Math.min(1, MAX_WIDTH / (cssWidth * ratio));
    this.stage.setSize(cssWidth * ratio * fit, cssHeight * ratio * fit);
    this.dirty = 30;
  }

  /** Trade sharpness for smoothness when the machine can't keep up, and take it back when it can. */
  pace(dt) {
    this.fps += (1 / Math.max(dt, 0.001) - this.fps) * 0.05;
    this.slow = dt > 1 / 38 ? this.slow + 1 : Math.max(0, this.slow - 2);
    this.good = dt < 1 / 45 ? this.good + 1 : Math.max(0, this.good - 20);
    let { scale } = this;
    if (this.slow > 70) {
      this.slow = 0;
      if (this.eased && this.fps < this.eased.fps * 1.1) {
        // Smaller was no faster, so size isn't the trouble: a 30 Hz screen, or a battery saver.
        scale = this.eased.scale;
        this.settled = this.fps;
        this.eased = null;
      } else if (scale > 0.45 && this.fps > 0 && !(this.settled && this.fps > this.settled * 0.75)) {
        this.eased = { fps: this.fps, scale };
        scale *= 0.8;
      }
    } else if (this.good > this.patience && scale < 1) {
      this.good = 0;
      this.patience *= 2; // each try costs a stutter if it was wrong
      this.eased = null;
      scale = Math.min(1, scale / 0.8);
    }
    if (scale === this.scale) return;
    this.scale = scale;
    if (this.box) this.resize(...this.box);
  }

  /** Get ahead of the scenes that are coming up. */
  warm() {
    const key = this.project.scenes.map((s) => [s.object, s.finish, s.world, s.field].join('/')).join();
    if (key === this.warmKey) return;
    this.warmKey = key;
    this.stage.warm(this.project.scenes).catch(() => {});
  }

  tick(now) {
    requestAnimationFrame(this.tick);
    // `covered` while the boot sequence is in front: nothing to draw for.
    if (this.job || this.covered) return;
    const elapsed = (now - this.last) / 1000;
    this.last = now;
    const dt = Math.min(elapsed, 0.1);
    const { mode } = this;
    if (mode === 'idle') this.idleTime += dt;
    const moving = mode !== 'track' || this.player.playing;
    if (!moving && this.dirty <= 0) return;
    this.dirty--;
    if (moving && elapsed < 0.25) this.pace(elapsed);
    this.advance(mode, moving ? dt : 0);
    this.present();
    this.drawn = (this.drawn ?? 0) + 1;
    if (this.drawn % 60 === 3) this.warm();
    // Someone on the landing page may well ask for the demo: have it waiting.
    if (this.drawn === 90 && this.attract) renderDemo().catch(() => {});
    this.emit('tick');
  }

  advance(mode, dt) {
    const { project, session, stage } = this;
    const time = this.time;
    if (mode === 'track') {
      stage.setTrack(this.track, this.analysis);
      session.step(project, this.track, { time, dt, buffer: this.buffer });
    } else if (mode === 'live') {
      stage.setTrack(this.track, null);
      session.step(project, this.track, { time, dt, pcm: this.live.read(), sampleRate: this.live.sampleRate, sceneId: project.sceneId });
    } else {
      stage.setTrack(this.track, null);
      session.step(project, this.attract ? { ...this.idle.track, clips: this.attract } : null, { time, dt, pcm: this.idle.at(time), sampleRate: 44100 });
    }
  }

  present() {
    const { project, track, stage, source: mode } = this;
    const texture = this.showTitles ? this.titles.update({
      output: project.output, track, set: project.tracks, index: project.tracks.indexOf(track),
      state: this.session.state, time: this.time, duration: mode === 'track' ? this.player.duration : 0,
      width: stage.width, height: stage.height, live: mode === 'live',
    }) : null;
    stage.draw({ frameIndex: Math.round(this.time * 60), titles: texture, titlesInSignal: project.output.titlesInSignal, still: mode === 'track' && !this.player.playing });
  }

  /** After a seek, replay the last few seconds of signal so scrolling fields are full. */
  jumped() {
    this.dirty = 30;
    if (this.mode !== 'track') return;
    this.session.reset();
    const { project, track, buffer } = this;
    const step = 1 / 20;
    const end = this.player.time;
    this.stage.setTrack(track, this.analysis);
    for (let t = Math.max(0, end - MEMORY); t < end - step / 2; t += step) this.session.step(project, track, { time: t, dt: step, buffer });
  }

  /** The landing page plays through the scenes by itself. */
  setAttract(on) {
    const scenes = this.project.scenes;
    this.attract = on && scenes.length > 1
      ? Array.from({ length: 60 }, (_, i) => ({ id: `a${i}`, t: i * 9, scene: scenes[i % scenes.length].id, shot: null, transition: 'morph' }))
      : null;
  }

  /* ── Tracks ──────────────────────────────────────────────────────────── */

  /** Sort dropped or chosen files into what they are and load them. */
  async openFiles(list, { as = null } = {}) {
    const files = [...list];
    const models = files.filter((f) => MODEL.test(f.name));
    const audio = files.filter((f) => AUDIO.test(f.name) || (f.type.startsWith('audio/') && !MODEL.test(f.name)));
    const images = files.filter((f) => IMAGE.test(f.name) || f.type.startsWith('image/'));
    const project = files.find((f) => /\.json$/i.test(f.name));
    if (project) return this.openProject(project);
    if (models.length) return this.openModel(files.filter((f) => MODEL.test(f.name) || SIDECAR.test(f.name)));
    if (audio.length) {
      const id = await this.addTracks(audio);
      // One picture alongside one song is its cover.
      if (id && images.length) await this.setArt(images[0], id);
      return undefined;
    }
    if (images.length) return as === 'backdrop' ? this.setBackdrop(images[0]) : this.setArt(images[0]);
    return this.notice('That file type isn’t supported. Try mp3, wav, flac, m4a, an image, or a glb model.');
  }

  /**
   * One file replaces a lone track; several files, or adding to a set, append. A file
   * that belongs to a track without its sound goes back to that track, cuts and all.
   * @returns {Promise<string|null>} id of the first track added
   */
  async addTracks(files, { append = false } = {}) {
    const token = ++this.addToken;
    const live = this.live.token;
    this.waiting('loading');
    const homeless = this.project.tracks.filter((t) => this.media.get(t.id)?.missing);
    const entries = [];
    const found = [];
    for (const file of files) {
      // Make sure the one about to open really plays before anything gives way to it.
      const first = !entries.length && !found.length;
      const buffer = first || homeless.length ? await file.arrayBuffer().then((data) => this.player.decode(data)).catch(() => null) : null;
      if (first && !buffer) continue;
      const tags = await readTags(file);
      const art = tags.art ? await loadImage(tags.art).catch(() => null) : null;
      const media = { file, buffer: first ? buffer : null, once: true, art, artBlob: tags.art ?? null, analysis: null };
      const home = homeless.findIndex((t) => (buffer && t.duration && Math.abs(t.duration - buffer.duration) < 0.5) || (t.title && t.title === tags.title));
      if (home >= 0) {
        found.push({ track: homeless.splice(home, 1)[0], media, duration: buffer?.duration });
      } else {
        const track = sanitizeTrack({ title: tags.title, artist: tags.artist, genre: tags.genre });
        entries.push({ track, media });
      }
    }
    // Something newer was opened meanwhile: this is no longer wanted.
    if (token !== this.addToken) return null;
    if (!entries.length && !found.length) {
      this.waiting('');
      this.notice('That file couldn’t be decoded. It may be damaged, or a format this browser doesn’t play.');
      return null;
    }
    // Listening may have been started while this was loading. That came later, so it stays.
    if (this.live.token === live) this.live.stop();
    for (const { track, media } of found) {
      const had = this.media.get(track.id);
      this.keep(track.id, { ...media, art: had?.art ?? media.art, artBlob: had?.art ? null : media.artBlob });
    }
    if (entries.length && !this.project.tracks.length) this.adopt(entries[0].media);
    for (const { track, media } of entries) this.keep(track.id, media);
    const lead = (found[0] ?? entries[0]).track.id;
    const same = lead === this.project.trackId;
    // Replaced tracks keep their media, so undo brings back the sound as well.
    // `restore` clears out what's no longer used the next time the page opens.
    if (entries.length) {
      this.store.edit((project) => {
        if (!append && files.length < 2 && project.tracks.length < 2) project.tracks = [];
        project.tracks.push(...entries.map((e) => e.track));
        project.trackId = lead;
      });
    } else if (!same) {
      this.selectTrack(lead);
    }
    for (const { track, duration } of found) {
      if (duration) this.store.edit((project) => { Object.assign(project.tracks.find((t) => t.id === track.id) ?? {}, { duration }); }, { silent: true });
    }
    if (same) this.openTrack(lead);
    return lead;
  }

  /** Hold on to a track's sound and sleeve, here and for the next visit. */
  keep(id, media) {
    this.media.set(id, media);
    library.put(`audio:${id}`, media.file);
    if (media.artBlob) library.put(`art:${id}`, media.artBlob);
  }

  /** Artwork chosen before there was a track belongs to the first one that has none. */
  adopt(media) {
    const loose = this.media.get('loose');
    if (media.art || !loose?.art) return;
    media.art = loose.art;
    media.artBlob = loose.artBlob;
  }

  async playDemo() {
    const token = ++this.addToken;
    this.waiting('composing');
    const buffer = await renderDemo();
    if (token !== this.addToken) return;
    const track = sanitizeTrack({ ...DEMO, duration: buffer.duration });
    const media = { file: null, demo: true, buffer, art: null, analysis: null };
    if (!this.project.tracks.length) this.adopt(media);
    this.media.set(track.id, media);
    if (media.artBlob) library.put(`art:${track.id}`, media.artBlob);
    this.live.stop();
    this.wantPlay = true;
    this.store.edit((project) => {
      project.tracks = [track];
      project.trackId = track.id;
    });
  }

  /** Audio for any track in the set, decoded fresh: buffers are too big to keep around. */
  async bufferFor(id) {
    if (this.bufferId === id && this.buffer) return this.buffer;
    const media = this.media.get(id) ?? {};
    this.media.set(id, media);
    const { buffer } = media;
    if (buffer) {
      if (media.once) media.buffer = null;
      return buffer;
    }
    media.file ??= await library.get(`audio:${id}`);
    media.missing = !media.file && this.project.tracks.find((t) => t.id === id)?.genre !== DEMO.genre;
    if (media.missing) return null;
    return media.file ? this.player.decode(await media.file.arrayBuffer()) : renderDemo();
  }

  /** Bring a track up: decode, analyse, and direct it if nobody has yet. */
  async openTrack(id) {
    const token = ++this.loadToken;
    this.chime?.stop();
    this.chime = null;
    this.player.load(null);
    this.buffer = null;
    this.bufferId = null;
    this.clipId = null;
    this.applyMedia();
    this.emit('media');
    this.waiting(id ? 'loading' : '');
    if (!id) {
      this.wantPlay = false;
      return this.emit('mode');
    }
    let buffer = null;
    try {
      buffer = await this.bufferFor(id);
    } catch {
      this.notice('That file couldn’t be decoded. It may be damaged, or a format this browser doesn’t play.');
    }
    if (token !== this.loadToken) return undefined;
    if (!buffer) {
      this.waiting('');
      if (this.silent) this.notice(`“${this.track.title || 'untitled'}” isn’t stored in this browser. Open the file to put its sound back; the cuts are kept.`);
      return this.emit('mode');
    }
    this.buffer = buffer;
    this.bufferId = id;
    this.attract = null;
    this.session.reset();
    this.player.load(buffer);
    await this.study(id, buffer);
    if (token !== this.loadToken) return undefined;
    this.waiting('');
    this.emit('media');
    this.emit('mode');
    if (this.wantPlay && !this.job && !this.live.active) {
      if (await this.player.allowed()) {
        if (token === this.loadToken && !this.job && !this.live.active) this.player.play();
      } else {
        this.notice('Ready. Press space or play to begin.');
      }
    }
    this.wantPlay = false;
    this.dirty = 30;
    this.studyAll();
    return undefined;
  }

  /** Listen to a track once: tempo, first beat, sections, and a first cut of its own. */
  async study(id, buffer) {
    const media = this.media.get(id) ?? {};
    this.media.set(id, media);
    if (!media.studied) {
      media.analysis = await analyse(buffer).catch(() => null);
      media.studied = true;
    }
    const known = this.project.tracks.find((t) => t.id === id);
    if (!known) return;
    // First time only: never overwrite a tempo or a cut someone has made.
    const first = !known.duration;
    if (first) {
      this.store.edit((project) => {
        const { bpm, offset } = media.analysis ?? known;
        Object.assign(project.tracks.find((t) => t.id === id), { duration: buffer.duration, bpm, offset });
      }, { silent: true });
    }
    if ((first || media.demo) && !known.clips.length && this.project.scenes.length > 1) this.direct({ id, silent: true });
  }

  /** Tracks nobody has listened to yet, apart from any whose sound isn't here. */
  get unheard() {
    return this.project.tracks.filter((t) => {
      const media = this.media.get(t.id);
      return !(media?.studied && t.duration) && !media?.missing;
    });
  }

  /** Listen to the rest of a set, one at a time: decoded audio is large. */
  studyAll() {
    this.studying ??= (async () => {
      for (const { id } of this.unheard) {
        if (!this.unheard.some((t) => t.id === id)) continue;
        const buffer = await this.bufferFor(id).catch(() => null);
        if (buffer) await this.study(id, buffer);
      }
    })().finally(() => { this.studying = null; });
    return this.studying;
  }

  trackEnded() {
    const { tracks, trackId } = this.project;
    const next = tracks[tracks.findIndex((t) => t.id === trackId) + 1];
    if (!next || this.job) return;
    this.wantPlay = true;
    this.selectTrack(next.id);
  }

  selectTrack(id) {
    this.store.edit((project) => { project.trackId = id; }, { silent: true });
  }

  removeTrack(id) {
    this.store.edit((project) => {
      const index = project.tracks.findIndex((t) => t.id === id);
      project.tracks.splice(index, 1);
      if (project.trackId === id) project.trackId = (project.tracks[index] ?? project.tracks[index - 1])?.id ?? null;
    });
  }

  editTrack(id, values, tag = '') {
    this.store.edit((project) => { Object.assign(project.tracks.find((t) => t.id === id) ?? {}, values); }, { tag });
  }

  /* ── Scenes and cuts ─────────────────────────────────────────────────── */

  editScene(values, tag = '', id = this.scene.id) {
    this.store.edit((project) => { Object.assign(project.scenes.find((s) => s.id === id) ?? {}, values); }, { tag });
  }

  setLook(name) {
    const { id } = this.scene;
    this.store.edit((project) => { applyLook(project.scenes.find((s) => s.id === id), name); });
  }

  /** Put a scene on screen: into the current clip if there are cuts, else for the whole track. */
  showScene(id, clipId = this.clip?.id) {
    const clip = clipId && this.track?.clips.find((c) => c.id === clipId);
    this.setAttractOff();
    this.store.edit((project) => {
      const target = clip && project.tracks.find((t) => t.id === project.trackId)?.clips.find((c) => c.id === clip.id);
      if (target) target.scene = id;
      else project.sceneId = id;
    }, { silent: !clip });
  }

  setAttractOff() {
    if (!this.attract) return;
    const { sceneId } = this.session.state;
    this.attract = null;
    if (sceneId && this.project.sceneId !== sceneId) this.store.edit((project) => { project.sceneId = sceneId; }, { silent: true });
  }

  /** @param {object} scene from makeScene */
  addScene(scene) {
    this.setAttractOff();
    const clip = this.clip;
    this.store.edit((project) => {
      const at = project.scenes.findIndex((s) => s.id === this.scene.id);
      project.scenes.splice(at + 1, 0, scene);
      const target = clip && project.tracks.find((t) => t.id === project.trackId)?.clips.find((c) => c.id === clip.id);
      if (target) target.scene = scene.id;
      else project.sceneId = scene.id;
    });
  }

  /** Deal this scene again, keeping its place in the timeline. */
  reshuffle() {
    const { id } = this.scene;
    this.store.edit((project) => {
      const at = project.scenes.findIndex((s) => s.id === id);
      project.scenes[at] = { ...shuffleScene(), id };
    });
  }

  duplicateScene() {
    this.addScene({ ...structuredClone(this.scene), id: newId('s'), name: `${this.scene.name} 2`.slice(0, 40) });
  }

  removeScene(id = this.scene.id) {
    if (this.project.scenes.length < 2) return;
    this.store.edit((project) => {
      const index = project.scenes.findIndex((s) => s.id === id);
      project.scenes.splice(index, 1);
      const heir = project.scenes[Math.max(0, index - 1)].id;
      if (project.sceneId === id) project.sceneId = heir;
      for (const track of project.tracks) for (const clip of track.clips) if (clip.scene === id) clip.scene = heir;
    });
  }

  editClips(change, tag = '') {
    const { track } = this;
    if (!track) return;
    this.store.edit((project) => {
      const target = project.tracks.find((t) => t.id === track.id);
      target.clips = change(target.clips);
    }, { tag });
  }

  direct({ pace = this.directPace ?? 0.5, silent = false, id = this.project.trackId } = {}) {
    const { project } = this;
    const track = project.tracks.find((t) => t.id === id);
    if (!track) return;
    const analysis = this.media.get(id)?.analysis;
    this.directPace = pace;
    this.directSeed = (this.directSeed ?? 0) + 1;
    const plan = { ...(analysis ?? { sections: [] }), bpm: track.bpm, offset: track.offset, duration: track.duration };
    const clips = autoDirect(plan, project.scenes.map((s) => s.id), { pace, seed: this.directSeed });
    this.store.edit((next) => { next.tracks.find((t) => t.id === track.id).clips = clips; }, { silent });
  }

  snap(time, division = 1) {
    return this.track ? snapTime(time, this.track, division) : time;
  }

  /* ── Pictures and models ─────────────────────────────────────────────── */

  applyMedia() {
    const art = this.media.get(this.project.trackId ?? 'loose')?.art ?? null;
    if (this.stage.artwork.image !== art) this.stage.artwork.setImage(art);
  }

  async setArt(blob, id = this.project.trackId) {
    const image = await loadImage(blob).catch(() => null);
    if (!image) return this.notice('That picture couldn’t be read.');
    const key = id ?? 'loose';
    const media = this.media.get(key) ?? {};
    media.art = image;
    media.artBlob = blob;
    this.media.set(key, media);
    library.put(`art:${key}`, blob);
    if (key === (this.project.trackId ?? 'loose')) this.stage.artwork.setImage(image);
    this.dirty = 30;
    this.emit('media');
    return undefined;
  }

  clearArt() {
    const id = this.project.trackId ?? 'loose';
    const media = this.media.get(id);
    if (media) media.art = null;
    library.remove(`art:${id}`);
    this.stage.artwork.setImage(null);
    this.dirty = 30;
    this.emit('media');
  }

  get art() {
    return this.stage.artwork.image;
  }

  artPalette() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 48;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    // From the picture itself: the sleeve isn't redrawn until the next frame.
    const { image, canvas: sleeve } = this.stage.artwork;
    const source = image ?? sleeve;
    const side = Math.min(source.width, source.height);
    g.drawImage(source, (source.width - side) / 2, (source.height - side) / 2, side, side, 0, 0, 48, 48);
    return paletteFrom(g.getImageData(0, 0, 48, 48).data);
  }

  async setBackdrop(blob, { quiet = false } = {}) {
    const image = blob && await loadImage(blob).catch(() => null);
    if (blob && !image) return this.notice('That picture couldn’t be read.');
    this.stage.setBackdrop(image);
    this.backdrop = Boolean(image);
    if (image && !quiet) {
      library.put('backdrop', blob);
      this.editScene({ world: 'image' });
    }
    this.dirty = 30;
    this.emit('media');
    return undefined;
  }

  async openModel(files, { quiet = false } = {}) {
    const before = this.busy;
    this.waiting('loading model');
    try {
      const { importModel } = await import('../stage/objects/import.js');
      const model = await importModel(files, this.stage.kit);
      this.stage.setCustomObject(model);
      this.modelName = model.name ?? files[0].name;
      if (!quiet) {
        library.put('model', files);
        this.editScene({ object: 'custom' });
      }
    } catch (error) {
      if (!quiet) this.notice(error.message || 'That model couldn’t be read.');
    }
    this.dirty = 30;
    if (this.busy === 'loading model') this.waiting(before);
    this.emit('media');
  }

  /* ── Rendering ───────────────────────────────────────────────────────── */

  /** The project can't change while it is being filmed. */
  async render({ scope, range, destination }) {
    if (this.job || this.mode !== 'track') return null;
    if (this.busy) {
      this.notice('Still loading. Try again in a moment.');
      return null;
    }
    this.player.pause();
    const controller = new AbortController();
    this.job = { controller, progress: null };
    this.emit('mode');
    if (scope === 'set') {
      this.emit('progress', { stage: 'listening', done: 0, total: 1, item: 0, items: 1 });
      while (this.unheard.length) {
        const waiting = this.studying;
        await this.studyAll();
        if (!waiting) break;
      }
    }
    const { track, buffer } = this;
    const project = structuredClone(this.project);
    const withAnalysis = (t) => ({ ...t, analysis: this.media.get(t.id)?.analysis ?? null });
    const items = scope === 'set'
      ? project.tracks.map((t) => ({ track: withAnalysis(t), buffer: () => this.bufferFor(t.id) }))
      : [{ track: withAnalysis(track), buffer, range }];
    this.store.locked = true;
    try {
      const { exportVideo } = await import('../export/exporter.js');
      const result = await exportVideo({
        stage: this.stage, session: this.session, titles: this.titles, project, items, destination, signal: controller.signal,
        onProgress: (progress) => { if (this.job) { this.job.progress = progress; this.emit('progress', progress); } },
        onItem: (item) => {
          const art = this.media.get(item.track.id)?.art ?? null;
          if (this.stage.artwork.image !== art) this.stage.artwork.setImage(art);
        },
      });
      this.notice(result.audio ? 'Rendered.' : 'Rendered, but without sound: this browser can’t encode audio.');
      return result;
    } catch (error) {
      this.notice(error.name === 'AbortError' ? 'Render cancelled.' : error.message || 'The render failed.');
      return null;
    } finally {
      this.job = null;
      this.store.locked = false;
      this.applyMedia();
      if (this.box) this.resize(...this.box);
      this.jumped();
      this.emit('mode');
      this.studyAll(); // anything heard during the render couldn't be written down
    }
  }

  cancel() {
    this.job?.controller.abort();
  }

  /** A PNG of this moment, at the size a video would be. */
  async still() {
    if (this.job) return null;
    const { mode, stage } = this;
    this.player.pause();
    this.job = { controller: new AbortController(), quiet: true };
    try {
      if (mode === 'track') {
        const { saveStill } = await import('../export/exporter.js');
        return await saveStill({
          stage, session: this.session, titles: this.titles, project: this.project,
          track: { ...this.track, analysis: this.analysis }, buffer: this.buffer, time: this.player.time,
        });
      }
      // Live sound can't be replayed, so draw what is on screen now, larger.
      const { width, height } = describe(this.project.output);
      stage.setSize(width, height);
      this.advance(mode, 0);
      this.present();
      return await new Promise((resolve) => this.canvas.toBlob(resolve, 'image/png'));
    } catch (error) {
      this.notice(error.message || 'The still couldn’t be saved.');
      return null;
    } finally {
      this.job = null;
      if (this.box) this.resize(...this.box);
      this.jumped();
      this.emit('mode');
    }
  }

  /* ── Projects ────────────────────────────────────────────────────────── */

  /** Reopen media saved on an earlier visit. */
  async restore() {
    const keys = await library.keys();
    const wanted = new Set(this.project.tracks.map((t) => t.id));
    for (const key of keys) {
      const [kind, id] = String(key).split(':');
      if ((kind === 'audio' || kind === 'art') && id !== 'loose' && !wanted.has(id)) library.remove(key);
      if (kind === 'art' && (wanted.has(id) || id === 'loose')) {
        const blob = await library.get(key);
        const image = blob && await loadImage(blob).catch(() => null);
        if (image) this.media.set(id, { ...this.media.get(id), art: image, artBlob: blob });
      }
    }
    if (keys.includes('backdrop')) await this.setBackdrop(await library.get('backdrop'), { quiet: true });
    if (keys.includes('model')) await this.openModel(await library.get('model'), { quiet: true });
    if (this.project.trackId) await this.openTrack(this.project.trackId);
    else this.applyMedia();
  }

  async openProject(file) {
    let raw;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      return this.notice('That project file couldn’t be read.');
    }
    const looksRight = raw && typeof raw === 'object' && (Array.isArray(raw.scenes) || 'schemaVersion' in raw || 'colorA' in raw);
    if (!looksRight) return this.notice('That isn’t a project from here.');
    this.addToken++;
    this.waiting('');
    this.live.stop();
    this.wantPlay = false;
    this.store.replace(sanitizeProject(raw));
    const missing = [];
    const stored = new Set(await library.keys());
    for (const track of this.project.tracks) {
      const media = this.media.get(track.id) ?? {};
      this.media.set(track.id, media);
      media.missing = !media.file && !media.buffer && !stored.has(`audio:${track.id}`) && track.genre !== DEMO.genre;
      if (media.missing) missing.push(track.title || 'untitled');
    }
    if (missing.length) this.notice(`Project opened. Sound isn’t kept in project files, so open ${missing.length > 1 ? `its ${missing.length} tracks` : `“${missing[0]}”`} to put it back. The cuts are kept.`);
    this.emit('mode');
    return undefined;
  }

  projectFile() {
    return new Blob([JSON.stringify(this.project, null, 2)], { type: 'application/json' });
  }

  startOver() {
    this.addToken++;
    this.waiting('');
    this.live.stop();
    this.media.delete('loose');
    library.remove('art:loose');
    this.store.replace(this.fresh());
  }
}
