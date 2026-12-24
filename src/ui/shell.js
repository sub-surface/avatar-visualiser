/**
 * shell.js: puts the interface around the picture. Everything floats over it, says
 * as little as possible, and leaves when the music plays and the pointer rests.
 */
import { h, clock } from './dom.js';
import { button } from './controls.js';
import { Timeline } from './timeline.js';
import { buildPanel } from './panels.js';
import { musicPanel, openAudio } from './music-panel.js';
import { renderPanel } from './render-panel.js';
import { helpDialog, installShortcuts } from './shortcuts.js';
import { SHOTS, TRANSITIONS } from '../core/schema.js';
import { cutAt, removeCut } from '../core/timeline.js';
import { EdgeProbe } from '../stage/probe.js';

const LEFT = ['scenes', 'object', 'field', 'colour', 'world', 'look', 'camera', 'signal'];
const RIGHT = ['music', 'render'];
const REST_MS = 2600;
const PACES = [['calm', 0.15], ['steady', 0.5], ['busy', 0.9]];

const TOUCH = window.matchMedia('(hover: none)');

export class Shell {
  constructor(studio, root) {
    this.studio = studio;
    this.root = root;
    this.open = null;
    this.hidden = false;
    this.exploring = false;
    this.probe = new EdgeProbe(studio.stage.renderer);
    this.ticks = 0;
    this.shownAt = 0;
    this.stamps = new Map();
    /** The cut a dropdown was opened on, which may have passed by the time something is chosen. */
    this.heldClip = null;
    this.kept = null;
    this.stale = false;
    this.pressing = false;
    studio.thumbs = new Map();
    studio.thumbStamp = 0;
    this.build();
    this.listen();
    this.wake();
    this.sync();
  }

  /* ── Structure ───────────────────────────────────────────────────────── */

  build() {
    const { studio } = this;
    const select = (label, options, choose) => {
      const hold = () => { this.heldClip ??= studio.clip?.id ?? null; };
      const release = () => { this.heldClip = null; this.follow(true); };
      return h('select', {
        'aria-label': label, title: label,
        onpointerdown: () => { release(); hold(); },
        onkeydown: (e) => (e.key === 'Escape' ? release() : hold()),
        onblur: release,
        onchange: (e) => { choose(e.target.value, this.heldClip ?? undefined); release(); },
      }, options.map(([value, text]) => h('option', { value }, text)));
    };
    const word = (name) => h('button.word', { type: 'button', 'aria-expanded': 'false', 'data-panel': name, onclick: () => this.toggle(name) }, name);
    this.navWords = [...LEFT, ...RIGHT].map(word);
    const help = helpDialog();

    this.title = h('button.track-title', { type: 'button', title: 'track details', onclick: () => this.toggle('music') });
    this.header = h('header', {},
      h('div', {}, h('button.wordmark', { type: 'button', title: 'about', onclick: () => help.showModal() }, 'avatar'), this.title),
      h('nav', { 'aria-label': 'music and output' }, this.navWords.slice(LEFT.length), h('button.word', { type: 'button', 'aria-label': 'help', onclick: () => help.showModal() }, '?')));

    this.timeline = new Timeline(studio);
    this.timeline.oncut = (time, free) => this.cut(time, free);
    this.play = h('button.word.play', { type: 'button', onclick: () => studio.player.toggle() }, 'play');
    this.clockText = h('span.value.clock');
    this.sceneSelect = select('scene in this cut', [], (v, id) => studio.showScene(v, id));
    this.shotSelect = select('shot in this cut', [['', 'scene’s own shot'], ...SHOTS.filter((s) => s !== 'auto').map((s) => [s, s === 'free' ? 'free framing' : s])], (v, id) => this.editClip({ shot: v || null }, id));
    this.enterSelect = select('how this cut begins', TRANSITIONS.map((t) => [t, t === 'cut' ? 'hard cut' : `${t} in`]), (v, id) => this.editClip({ transition: v }, id));
    this.clipRow = h('div.clip', {}, this.sceneSelect, this.shotSelect, this.enterSelect, button('×', () => this.removeCut(), { title: 'remove this cut (backspace)', 'aria-label': 'remove this cut' }));
    this.volume = h('input.volume', { type: 'range', min: 0, max: 1, step: 0.01, value: studio.player.volume, 'aria-label': 'volume', title: 'volume', oninput: (e) => { studio.player.volume = Number(e.target.value); this.volume.style.setProperty('--at', e.target.value); }, style: { '--at': studio.player.volume } });

    this.clear = button('clear cuts', () => { const id = studio.scene.id; studio.store.edit((p) => { p.tracks.find((t) => t.id === p.trackId).clips = []; p.sceneId = id; }); this.directing(false); });
    this.choices = h('div.options.choices', { id: 'direct-choices', role: 'group', 'aria-label': 'direct it for me', hidden: true },
      PACES.map(([label, pace]) => button(label, () => { studio.direct({ pace }); this.directing(false); }, { title: `cut the whole track for me, ${label}` })), this.clear);
    this.directButton = h('button.word.cutting', { type: 'button', title: 'cut the track for me', 'aria-controls': 'direct-choices', 'aria-expanded': 'false', onclick: () => this.directing(this.choices.hidden) }, 'direct');
    this.undo = button('undo', () => studio.store.undo());
    this.transport = h('div.transport', {}, this.play, this.clockText, h('button.word.cutting', { type: 'button', title: 'c', onclick: () => this.cut(studio.time) }, 'cut'), this.directButton, this.choices,
      h('span.gap'), this.undo, button('shuffle', () => studio.reshuffle(), { title: 'r' }), button('hide', () => this.hide(true), { title: 'h' }), this.volume);
    this.progressText = h('span');
    this.progress = h('div.progress', { role: 'status' }, h('i'), this.progressText, button('cancel', () => studio.cancel()));
    this.dock = h('footer', {}, h('div.bar', {}, h('nav', { 'aria-label': 'scene' }, this.navWords.slice(0, LEFT.length)), this.clipRow), this.timeline.node, this.transport, this.progress);

    this.panel = h('section.panel', { hidden: true });
    this.notice = h('p.notice', { role: 'status', 'aria-live': 'polite' });
    this.landing = h('div.landing', {},
      h('h1', {}, 'avatar'),
      h('p', {}, 'drop a track, get a film'),
      h('div.options', {},
        button('choose a file', () => openAudio(studio)),
        button('soundcloud', () => this.explore('music')),
        button('play the demo', () => studio.playDemo()),
        button('look around', () => { this.explore(); studio.greet(); })));
    this.dropHint = h('div.drop', { hidden: true }, h('p', {}, 'drop it'));
    this.root.append(this.header, this.panel, this.dock, this.landing, this.notice, this.dropHint, help);
    this.help = help;
  }

  /* ── Events ──────────────────────────────────────────────────────────── */

  listen() {
    const { studio } = this;
    studio.addEventListener('change', () => this.sync());
    studio.addEventListener('media', () => { this.timeline.fit(); this.refreshPanel(); });
    studio.addEventListener('mode', () => this.sync());
    studio.addEventListener('tick', () => this.tick());
    studio.addEventListener('notice', (e) => this.say(e.detail));
    studio.addEventListener('busy', () => this.sync());
    studio.addEventListener('progress', (e) => this.showProgress(e.detail));
    for (const name of ['pointermove', 'pointerdown', 'keydown', 'focusin']) window.addEventListener(name, () => this.wake(), { passive: true });
    window.addEventListener('resize', () => this.layout());
    window.addEventListener('pointerdown', (e) => { if (!this.choices.contains(e.target) && e.target !== this.directButton) this.directing(false); }, true);
    this.panel.addEventListener('pointerdown', () => { this.pressing = true; });
    for (const name of ['pointerup', 'pointercancel']) window.addEventListener(name, () => { this.pressing = false; setTimeout(() => this.catchUp()); });
    this.panel.addEventListener('focusout', () => setTimeout(() => this.catchUp()));
    this.installOrbit();
    this.installDrop();
    installShortcuts(this);
    const watch = new ResizeObserver(() => this.layout());
    watch.observe(this.dock);
    watch.observe(this.panel);
  }

  wake() {
    clearTimeout(this.restTimer);
    if (this.hidden) {
      // Hidden on purpose: only the cursor comes back.
      this.root.classList.remove('still');
      this.restTimer = setTimeout(() => this.root.classList.add('still'), REST_MS);
      return;
    }
    this.root.classList.remove('rest', 'still');
    this.restTimer = setTimeout(() => this.rest(), REST_MS);
    this.titleState();
  }

  rest() {
    const { studio } = this;
    const moving = studio.player.playing || studio.live.active;
    if (!moving || this.open || studio.job || this.help.open || this.header.contains(document.activeElement) || this.dock.matches(':hover')) return;
    this.root.classList.add('rest', 'still');
    this.titleState();
  }

  hide(on = !this.hidden) {
    this.hidden = on;
    if (on) this.close();
    this.root.classList.toggle('hidden', on);
    if (on) this.say(TOUCH.matches ? 'tap the picture to bring the controls back' : 'press h to bring the controls back');
    this.wake();
    this.titleState();
  }

  /** Titles belong to the film, so they show when the interface isn't in the way. */
  titleState() {
    const on = this.hidden || this.root.classList.contains('rest') || this.framed;
    if (on !== this.studio.showTitles) {
      this.studio.showTitles = on;
      this.studio.dirty = 4;
    }
  }

  explore(panel) {
    this.exploring = true;
    this.studio.setAttractOff();
    this.sync();
    if (panel) this.toggle(panel, true);
  }

  /** The ways of cutting a whole track, tucked behind one word until asked for. */
  directing(on) {
    if (!on && this.choices.contains(document.activeElement)) this.directButton.focus();
    this.choices.hidden = !on;
    this.directButton.setAttribute('aria-expanded', String(on));
  }

  /* ── Panels ──────────────────────────────────────────────────────────── */

  toggle(name, on = this.open !== name) {
    if (this.studio.job) return;
    if (!on) { this.close(); return; }
    this.exploring = true;
    this.studio.setAttractOff();
    this.open = name;
    this.panel.hidden = false;
    this.panel.setAttribute('aria-label', name);
    this.panel.classList.toggle('right', RIGHT.includes(name));
    this.refreshPanel(true);
    this.panel.scrollTop = 0;
    this.sync();
    this.layout();
  }

  close() {
    if (!this.open) return;
    const word = this.navWords.find((w) => w.dataset.panel === this.open);
    if (this.panel.contains(document.activeElement)) word?.focus();
    this.open = null;
    this.panel.hidden = true;
    this.putAway();
    this.sync();
    this.layout();
  }

  /** Rebuild when what's on offer has changed, not just its values. */
  refreshPanel(force = false) {
    if (!this.open) return;
    if (this.open === 'music' && !force) { this.content.sync(); return; }
    // Never swap a panel out from under someone's hands.
    if (!force && this.using()) { this.stale = true; return; }
    this.putAway();
    if (this.open === 'music' && this.kept) {
      this.content = this.kept;
      this.kept = null;
      this.content.hidden = false;
      this.content.sync();
      return;
    }
    this.content = this.open === 'music' ? musicPanel(this.studio) : this.open === 'render' ? renderPanel(this.studio) : buildPanel(this.open, this.studio);
    this.panel.append(this.content);
  }

  /** Clear the panel, except for a SoundCloud player still playing: that's only hidden. */
  putAway() {
    const { content } = this;
    this.content = null;
    this.stale = false;
    if (!content) return;
    if (content.busy?.()) {
      content.hidden = true;
      this.kept = content;
    } else {
      content.dispose?.();
      content.remove();
    }
  }

  using() {
    const { activeElement } = document;
    return this.pressing || (this.panel.contains(activeElement) && activeElement.matches('input:not([type=range])'));
  }

  catchUp() {
    if (this.stale && !this.using()) this.refreshPanel();
  }

  /* ── Keeping up ──────────────────────────────────────────────────────── */

  sync() {
    const { studio } = this;
    const { mode, track, project } = studio;
    const landing = mode === 'idle' && !project.tracks.length && !this.exploring;
    if (this.kept) {
      this.kept.sync();
      if (!this.kept.busy()) { this.kept.dispose(); this.kept.remove(); this.kept = null; }
    }
    this.root.dataset.mode = mode;
    this.root.classList.toggle('welcome', landing);
    this.landing.inert = !landing;
    this.header.inert = this.dock.inert = false;
    this.panel.inert = mode === 'rendering';
    const name = [track?.title, track?.artist].filter(Boolean).join(', ') || (track ? 'untitled' : 'no track');
    this.title.textContent = studio.busy || (mode === 'live' ? 'listening' : studio.silent ? `${name}: open its file` : name);
    this.landing.querySelector('p').textContent = studio.busy || 'drop a track, get a film';
    for (const word of this.navWords) {
      word.setAttribute('aria-expanded', String(word.dataset.panel === this.open));
      word.disabled = mode === 'rendering';
    }
    this.play.textContent = studio.player.playing ? 'pause' : 'play';
    this.play.disabled = mode !== 'track';
    const clips = track?.clips ?? [];
    this.clipRow.hidden = mode !== 'track' || !clips.length;
    this.clear.hidden = !clips.length;
    this.undo.hidden = !studio.store.past.length;
    const names = project.scenes.map((s) => `${s.id}${s.name}`).join();
    if (names !== this.names) {
      this.names = names;
      this.sceneSelect.replaceChildren(...project.scenes.map((s) => h('option', { value: s.id }, s.name)));
    }
    this.follow(true);
    this.timeline.draw();
    this.layout();
  }

  /** Point the cut controls and the open panel at whatever is on screen now. */
  follow(force = false) {
    const { clip, scene } = this.studio;
    const key = `${clip?.id ?? ''}/${scene.id}`;
    if (key === this.followed && !force) return;
    if (key !== this.followed) this.shownAt = performance.now();
    this.followed = key;
    if (clip && !this.heldClip) {
      this.sceneSelect.value = clip.scene;
      this.shotSelect.value = clip.shot ?? '';
      this.enterSelect.value = clip.transition;
      this.enterSelect.hidden = clip.t === 0; // the first cut has nothing to come from
    }
    this.content?.sync?.();
  }

  tick() {
    const { studio } = this;
    this.ticks++;
    this.follow();
    this.content?.live?.();
    if (studio.mode === 'track') {
      this.timeline.draw();
      const text = `${clock(studio.time)} / ${clock(studio.player.duration)}`;
      if (text !== this.clockText.textContent) this.clockText.textContent = text;
    }
    if (this.ticks % 20 === 0) this.probe.request(studio.stage.width, studio.stage.height);
    const edges = this.ticks % 20 === 6 ? this.probe.poll() : null;
    if (edges) this.setTone(edges);
    if (this.ticks % 12 === 0) this.photograph();
  }

  setTone({ top, bottom }) {
    const pick = (node, value) => {
      const light = node.dataset.tone === 'light' ? value > 0.34 : value > 0.45;
      node.dataset.tone = light ? 'light' : 'dark';
    };
    pick(this.header, this.framed ? 0 : top);
    pick(this.dock, this.framed ? 0 : bottom);
    pick(this.panel, this.framed ? 0 : (top + bottom) / 2);
    pick(this.landing, (top + bottom) / 2);
  }

  /** Keep each scene's thumbnail looking like the scene. */
  photograph() {
    const { studio } = this;
    const { scene, session, stage } = studio;
    const { state } = session;
    if (this.open !== 'scenes' || this.pressing || studio.showTitles || state.sceneId !== scene.id || state.mix < 1 || state.flash > 0.02 || state.burst > 0) return;
    if (performance.now() - Math.max(this.shownAt, studio.store.at) < 700 || this.stamps.get(scene.id) === scene) return;
    if (this.stamps.has(scene.id) && JSON.stringify(this.stamps.get(scene.id)) === JSON.stringify(scene)) return;
    this.stamps.set(scene.id, scene);
    this.camera ??= h('canvas', { width: 256, height: 144 });
    const g = this.camera.getContext('2d');
    const scale = Math.max(256 / stage.width, 144 / stage.height);
    g.drawImage(stage.canvas, (256 - stage.width * scale) / 2, (144 - stage.height * scale) / 2, stage.width * scale, stage.height * scale);
    studio.thumbs.set(scene.id, this.camera.toDataURL('image/jpeg', 0.8));
    studio.thumbStamp++;
    this.content?.sync?.();
  }

  /** Full-bleed, unless the frame itself matters. */
  layout() {
    const { studio } = this;
    const { canvas } = studio;
    const [aw, ah] = studio.project.output.aspect.split(':').map(Number);
    this.framed = this.open === 'render' || Boolean(studio.job) || (!this.root.classList.contains('welcome') && aw / ah < 1.2);
    this.root.classList.toggle('framed', this.framed);
    const W = window.innerWidth;
    const H = window.innerHeight;
    const narrow = W < 760;
    // On a phone the panel is a sheet, so the picture moves up out of its way.
    const sheet = narrow && this.open ? this.panel.offsetHeight - 40 : 0;
    let box = [0, 0, W, H - (sheet ? sheet + this.dock.offsetHeight - 48 : 0)];
    if (this.framed) {
      const top = this.hidden ? 0 : narrow ? 56 : 74;
      const bottom = this.hidden ? 0 : this.dock.offsetHeight + (sheet || 8);
      const side = this.hidden ? 0 : 32;
      const right = this.open && RIGHT.includes(this.open) && !narrow ? this.panel.offsetWidth + 64 : side;
      const left = this.open && !RIGHT.includes(this.open) && !narrow ? this.panel.offsetWidth + 64 : side;
      const w = Math.max(80, W - left - right);
      const hh = Math.max(80, H - top - bottom);
      const width = Math.min(w, (hh * aw) / ah);
      const height = (width * ah) / aw;
      box = [left + (w - width) / 2, top + (hh - height) / 2, width, height];
    }
    const key = box.map((v) => Math.round(v)).join();
    this.root.style.setProperty('--dock', `${this.dock.offsetHeight}px`);
    if (key !== this.boxKey) {
      this.boxKey = key;
      const [x, y, w, hh] = key.split(',');
      Object.assign(canvas.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${hh}px` });
      studio.resize(Number(w), Number(hh));
      if (this.framed) this.setTone({ top: 0, bottom: 0 });
    }
    this.titleState();
  }

  say(message) {
    clearTimeout(this.sayTimer);
    this.notice.textContent = message;
    this.notice.classList.add('on');
    this.sayTimer = setTimeout(() => this.notice.classList.remove('on'), 2600 + message.length * 45);
  }

  showProgress({ done, total, item, items, stage, eta, fps }) {
    const part = total ? done / total : 0;
    this.progress.style.setProperty('--at', part);
    const left = eta > 1 && Number.isFinite(eta) ? `, ${clock(eta)} left` : '';
    const which = items > 1 ? `track ${item + 1} of ${items}, ` : '';
    this.progressText.textContent = stage === 'rendering' ? `${which}${Math.floor(part * 100)}%${left}${fps ? `, ${Math.round(fps)} fps` : ''}` : stage;
  }

  /* ── Cutting ─────────────────────────────────────────────────────────── */

  cut(time, free = false) {
    const { studio } = this;
    if (studio.mode !== 'track') return;
    const at = free ? time : studio.snap(time);
    let made = null;
    studio.editClips((clips) => { const r = cutAt(clips, at, studio.project.sceneId); made = r.id; return r.clips; });
    // Step into the new cut, so the next change lands on it.
    if (made && !studio.player.playing && studio.time < at) studio.player.seek(at + 0.001);
  }

  removeCut() {
    const { clip } = this.studio;
    if (clip) this.studio.editClips((clips) => (clips.length < 2 ? [] : removeCut(clips, clip.id)));
  }

  editClip(values, id = this.studio.clip?.id) {
    if (id) this.studio.editClips((clips) => clips.map((c) => (c.id === id ? { ...c, ...values } : c)));
  }

  /* ── The picture itself ──────────────────────────────────────────────── */

  installOrbit() {
    const { studio } = this;
    const { canvas } = studio;
    let grab = null;
    let pinch = null;
    const fingers = new Map();
    const spread = () => { const [a, b] = [...fingers.values()]; return Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)); };
    const closer = (distance) => studio.editScene({ distance: Math.max(0.3, Math.min(3, distance)) }, 'distance');
    const frame = (anchor, tag) => {
      const { clip, scene } = studio;
      studio.store.edit((p) => {
        const target = p.scenes.find((s) => s.id === scene.id);
        target.anchor = anchor;
        const own = clip?.shot && p.tracks.find((t) => t.id === p.trackId)?.clips.find((c) => c.id === clip.id);
        if (own) own.shot = 'free'; else target.shot = 'free';
      }, { tag });
    };
    canvas.addEventListener('pointerdown', (event) => {
      if (event.button || studio.job || this.root.classList.contains('welcome')) return;
      canvas.setPointerCapture(event.pointerId);
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (fingers.size > 1) {
        // A second finger means closer or further, not turning.
        grab = null;
        pinch = fingers.size === 2 ? { spread: spread(), distance: studio.scene.distance, scene: studio.scene.id } : null;
        return;
      }
      grab = { x: event.clientX, y: event.clientY, base: { ...studio.stage.view.base }, moved: false, scene: studio.scene.id };
    });
    canvas.addEventListener('pointermove', (event) => {
      if (fingers.has(event.pointerId)) fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pinch && studio.scene.id === pinch.scene) closer((pinch.distance * pinch.spread) / spread());
      if (!grab) return;
      const dx = event.clientX - grab.x;
      const dy = event.clientY - grab.y;
      if (!grab.moved && Math.hypot(dx, dy) < 5) return;
      if (studio.scene.id !== grab.scene) { grab = null; return; }
      grab.moved = true;
      const anchor = event.shiftKey
        ? { ...grab.base, y: Math.max(-10, Math.min(10, grab.base.y + dy * 0.012)) }
        : { ...grab.base, az: grab.base.az - dx * 0.35, el: Math.max(-89, Math.min(89, grab.base.el + dy * 0.28)) };
      frame(anchor, `orbit-${grab.scene}`);
    });
    const drop = (event) => {
      fingers.delete(event.pointerId);
      pinch = null;
      if (grab && !grab.moved) {
        if (this.hidden && event.pointerType !== 'mouse') this.hide(false);
        else if (this.open) this.close();
      }
      grab = null;
    };
    canvas.addEventListener('pointerup', drop);
    canvas.addEventListener('pointercancel', drop);
    canvas.addEventListener('dblclick', () => {
      if (studio.job) return;
      if (studio.clip?.shot === 'free') this.editClip({ shot: null });
      else studio.editScene({ shot: 'auto', distance: 1 });
    });
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      if (studio.job || this.root.classList.contains('welcome')) return;
      closer(studio.scene.distance * Math.exp(event.deltaY * 0.0009));
    }, { passive: false });
  }

  installDrop() {
    const { studio } = this;
    let depth = 0;
    const files = (event) => event.dataTransfer?.types.includes('Files');
    const end = () => { depth = 0; this.dropHint.hidden = true; };
    window.addEventListener('dragenter', (event) => { if (files(event)) { depth++; this.dropHint.hidden = false; } });
    window.addEventListener('dragleave', (event) => { if (files(event) && --depth <= 0) end(); });
    window.addEventListener('dragover', (event) => { if (files(event)) event.preventDefault(); });
    window.addEventListener('drop', async (event) => {
      if (!files(event)) return;
      event.preventDefault();
      end();
      if (studio.job) return;
      const list = [...event.dataTransfer.files];
      studio.player.ensureContext();
      this.exploring = true;
      studio.wantPlay = list.some((f) => f.type.startsWith('audio/'));
      await studio.openFiles(list, { as: this.open === 'world' ? 'backdrop' : null });
      this.sync();
    });
  }
}
