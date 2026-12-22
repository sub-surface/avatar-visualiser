/**
 * timeline.js: the waveform and the cuts. Click to go there, drag a cut to move it
 * (it finds the beat; hold alt to place it freely), scroll to zoom.
 */
import { h, clock } from './dom.js';
import { clipIndexAt, moveCut } from '../core/timeline.js';

const WAVE = 46;
const LANE = 24;
const GRAB = 6;

export class Timeline {
  constructor(studio) {
    this.studio = studio;
    this.canvas = h('canvas', {
      tabIndex: 0, role: 'slider', 'aria-label': 'position in the track', 'aria-valuemin': 0,
      onpointerdown: (e) => this.down(e), onpointermove: (e) => this.move(e), onpointerup: (e) => this.up(e), onpointercancel: (e) => this.up(e),
      onpointerleave: () => { this.hover = null; this.draw(); },
      ondblclick: (e) => { if (e.offsetY < WAVE) this.oncut?.(this.timeAt(e.offsetX), e.altKey); },
      onwheel: (e) => this.wheel(e),
    });
    this.node = h('div.timeline', {}, this.canvas);
    this.view = { start: 0, span: 0 };
    this.hover = null;
    this.drag = null;
    this.oncut = null;
    this.progress = null;
    new ResizeObserver(() => this.resize()).observe(this.node);
  }

  get duration() {
    return this.studio.player.duration || this.studio.track?.duration || 0;
  }

  resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.width = this.node.clientWidth;
    this.canvas.width = Math.round(this.width * ratio);
    this.canvas.height = Math.round((WAVE + LANE) * ratio);
    this.canvas.style.height = `${WAVE + LANE}px`;
    this.ratio = ratio;
    this.draw();
  }

  fit() {
    this.view = { start: 0, span: this.duration };
    this.draw();
  }

  timeAt(x) {
    return this.view.start + (x / this.width) * this.view.span;
  }

  xOf(time) {
    return ((time - this.view.start) / this.view.span) * this.width;
  }

  cutNear(x) {
    const clips = this.studio.track?.clips ?? [];
    let best = null;
    let gap = GRAB;
    for (const clip of clips.slice(1)) {
      const d = Math.abs(this.xOf(clip.t) - x);
      if (d <= gap) { gap = d; best = clip; }
    }
    return best;
  }

  down(event) {
    if (!this.duration || event.button) return;
    this.canvas.setPointerCapture(event.pointerId);
    const cut = event.offsetY > WAVE - 6 ? this.cutNear(event.offsetX) : null;
    this.drag = cut ? { cut: cut.id, moved: false } : { scrub: true, playing: this.studio.player.playing };
    if (!cut) {
      this.studio.player.pause();
      this.studio.player.seek(this.timeAt(event.offsetX));
    }
  }

  move(event) {
    const x = event.offsetX;
    this.hover = this.duration ? { x, cut: event.offsetY > WAVE - 6 ? this.cutNear(x)?.id : null } : null;
    this.canvas.style.cursor = this.hover?.cut || this.drag?.cut ? 'ew-resize' : 'default';
    if (this.drag?.scrub) this.studio.player.seek(this.timeAt(Math.max(0, Math.min(this.width, x))));
    if (this.drag?.cut) {
      const time = Math.min(this.timeAt(x), this.duration - 0.2);
      this.drag.moved = true;
      const { cut } = this.drag;
      this.studio.editClips((clips) => moveCut(clips, cut, event.altKey ? time : Math.min(this.studio.snap(time), this.duration - 0.2)), `move-${cut}`);
    }
    this.draw();
  }

  up() {
    if (this.drag?.scrub && this.drag.playing) this.studio.player.play();
    if (this.drag?.cut && !this.drag.moved) {
      const clip = this.studio.track?.clips.find((c) => c.id === this.drag.cut);
      if (clip) this.studio.player.seek(clip.t);
    }
    this.drag = null;
  }

  wheel(event) {
    if (!this.duration) return;
    event.preventDefault();
    const { view } = this;
    if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      view.start += ((event.deltaX || event.deltaY) / this.width) * view.span;
    } else {
      const at = this.timeAt(event.offsetX);
      const span = Math.min(this.duration, Math.max(4, view.span * Math.exp(event.deltaY * 0.0016)));
      view.start = at - ((at - view.start) * span) / view.span;
      view.span = span;
    }
    this.clampView();
    this.draw();
  }

  clampView() {
    const { view, duration } = this;
    view.span = Math.min(view.span || duration, duration);
    view.start = Math.max(0, Math.min(view.start, duration - view.span));
  }

  /** Keep the playhead in sight when zoomed in. */
  follow(time) {
    const { view } = this;
    if (this.drag || view.span >= this.duration - 0.01) return;
    if (time < view.start || time > view.start + view.span * 0.94) {
      view.start = time - view.span * 0.06;
      this.clampView();
    }
  }

  draw() {
    const { width, ratio, studio, view } = this;
    if (!width) return;
    const g = this.canvas.getContext('2d');
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, width, WAVE + LANE);
    const { duration } = this;
    const ink = getComputedStyle(this.node).color;
    if (!duration) return;
    if (!view.span) this.fit();
    const time = this.progress ?? studio.time;
    if (studio.player.playing) this.follow(time);
    const { analysis, track } = studio;
    const playX = this.xOf(time);

    // Waveform: one bar every three pixels, brighter once it has been heard.
    const peaks = analysis?.peaks;
    g.fillStyle = ink;
    const middle = WAVE * 0.52;
    for (let x = 0; x < width; x += 3) {
      const a = this.timeAt(x) / duration;
      const b = this.timeAt(x + 3) / duration;
      let level = 0.02;
      if (peaks) {
        const to = Math.max(Math.floor(a * peaks.length) + 1, Math.ceil(b * peaks.length));
        for (let i = Math.floor(a * peaks.length); i < to && i < peaks.length; i++) level = Math.max(level, peaks[i]);
      }
      const tall = Math.max(1, level * WAVE * 0.86);
      g.globalAlpha = x < playX ? 0.92 : 0.34;
      g.fillRect(x, middle - tall / 2, 1.4, tall);
    }

    // Beats appear once there is room for them.
    if (track) {
      const beat = 60 / track.bpm;
      const gap = (beat / view.span) * width;
      const step = gap > 9 ? 1 : gap * 4 > 9 ? 4 : 0;
      if (step) {
        for (let n = Math.ceil((view.start - track.offset) / beat); ; n++) {
          const x = this.xOf(track.offset + n * beat);
          if (x > width) break;
          if (n % step) continue;
          g.globalAlpha = n % 4 === 0 ? 0.4 : 0.16;
          g.fillRect(x, WAVE - 3, 1, 3);
        }
      }
    }

    this.drawClips(g, track, duration, time);

    g.globalAlpha = 1;
    g.fillStyle = ink;
    g.fillRect(Math.round(playX), 0, 1, WAVE + LANE);
    if (this.hover && !this.drag) {
      g.globalAlpha = 0.45;
      g.fillRect(Math.round(this.hover.x), 0, 1, WAVE);
      g.globalAlpha = 0.9;
      g.font = '400 10px "DM Mono", monospace';
      const right = this.hover.x > width - 44;
      g.textAlign = right ? 'right' : 'left';
      g.fillText(clock(this.timeAt(this.hover.x)), this.hover.x + (right ? -5 : 5), 9);
      g.textAlign = 'left';
    }
    g.globalAlpha = 1;
    this.canvas.setAttribute('aria-valuemax', Math.round(duration));
    this.canvas.setAttribute('aria-valuenow', Math.round(time));
    this.canvas.setAttribute('aria-valuetext', `${clock(time)} of ${clock(duration)}`);
  }

  drawClips(g, track, duration, time) {
    const clips = track?.clips ?? [];
    if (!clips.length) return;
    const { studio, width } = this;
    const scenes = new Map(studio.project.scenes.map((s) => [s.id, s]));
    const current = clipIndexAt(clips, time);
    const top = WAVE + 5;
    const ink = g.fillStyle;
    g.font = '400 10px "DM Mono", monospace';
    g.textBaseline = 'alphabetic';
    clips.forEach((clip, i) => {
      const from = this.xOf(clip.t);
      const to = this.xOf(clips[i + 1]?.t ?? duration);
      if (to < 0 || from > width) return;
      const scene = scenes.get(clip.scene);
      const lit = i === current;
      g.globalAlpha = lit ? 1 : 0.62;
      g.fillStyle = scene?.peak ?? ink;
      g.fillRect(from + (i ? 1.5 : 0), top, Math.max(1, to - from - 2), lit ? 3 : 2);
      g.fillStyle = ink;
      if (i && this.hover?.cut === clip.id) {
        g.globalAlpha = 0.9;
        g.fillRect(from, WAVE - 4, 1, LANE);
      }
      // Name only where the scene changes and it fits.
      const fresh = i === 0 || clips[i - 1].scene !== clip.scene;
      if (!fresh || !scene) return;
      let end = to;
      for (let k = i + 1; k < clips.length && clips[k].scene === clip.scene; k++) end = this.xOf(clips[k + 1]?.t ?? duration);
      const label = scene.name;
      if (g.measureText(label).width < end - Math.max(0, from) - 6) {
        g.globalAlpha = lit ? 0.95 : 0.5;
        g.fillText(label, Math.max(0, from) + (i ? 1.5 : 0), top + 15);
      }
    });
    g.fillStyle = ink;
  }
}
