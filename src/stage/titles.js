/**
 * titles.js: track name, on-screen display and tracklist, drawn to one canvas
 * texture that the look pipeline composites. Same canvas in preview and export.
 */
import * as THREE from 'three';
import { fit } from './pictures.js';
import { isLight } from './worlds.js';
import { smoothstep } from '../core/dsp.js';

const SERIF = '"DM Serif Display", Georgia, serif';
const MONO = '"DM Mono", ui-monospace, "Courier New", monospace';
/** Seconds the intro-only titles stay up, and how long they take to leave. */
const INTRO = 7;
const FADE = 1.2;
/** Tracklist shows at both ends of each track in a set. */
const LIST = 4.4;

const clock = (seconds) => {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export const titleAlpha = (mode, time, duration) => {
  if (mode !== 'intro') return 1;
  const opening = 1 - smoothstep(INTRO, INTRO + FADE, time);
  const closing = duration > INTRO * 3 ? smoothstep(duration - INTRO, duration - INTRO + FADE, time) : 0;
  return Math.max(opening, closing);
};

export const tracklistAlpha = (time, duration) => {
  const opening = smoothstep(0.2, 0.8, time) * (1 - smoothstep(LIST, LIST + 0.8, time));
  const closing = duration > LIST * 3 ? smoothstep(duration - LIST, duration - LIST + 0.6, time) : 0;
  return Math.max(opening, closing);
};

export class Titles {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = 2;
    this.texture = null;
    this.key = '';
    this.visible = false;
  }

  /**
   * Redraw if needed.
   * @param {object} a
   * @param {{titles:string, titlesFor:string, tracklist:boolean}} a.output
   * @param {{title:string, artist:string, genre:string, bpm:number}|null} a.track
   * @param {{title:string, artist:string}[]} [a.set] the whole tracklist, when there is more than one
   * @param {number} [a.index] position in the set
   * @param {{ink:string, base:string}} a.state
   * @returns {THREE.Texture|null} null when there is nothing to show
   */
  update({ output, track, set = [], index = 0, state, time, duration, width, height, live = false }) {
    const style = output.titles;
    const alpha = style === 'off' ? 0 : Math.round(titleAlpha(output.titlesFor, time, duration) * 24) / 24;
    const list = output.tracklist && set.length > 1 ? Math.round(tracklistAlpha(time, duration) * 24) / 24 : 0;
    const named = Boolean(track?.title || track?.artist);
    this.visible = (alpha > 0 && (named || style === 'osd')) || list > 0;
    if (!this.visible) return null;

    const tick = style === 'osd' ? Math.floor(time * 30) : Math.floor(time);
    const key = [style, alpha, list, tick, width, height, state.ink, state.base, state.world, track?.title, track?.artist, track?.genre, track?.bpm, index, set.length, live].join('|');
    if (key === this.key) return this.texture;
    this.key = key;
    if (this.canvas.width !== width || this.canvas.height !== height || !this.texture) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.texture?.dispose();
      this.texture = new THREE.CanvasTexture(this.canvas);
      this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
      this.texture.generateMipmaps = false;
      this.texture.premultiplyAlpha = true;
    }
    const g = this.canvas.getContext('2d');
    g.clearRect(0, 0, width, height);
    const unit = Math.min(width, height) / 1080;
    const light = isLight(state);
    const paint = { g, w: width, h: height, u: unit, ink: light ? '#16161a' : '#f2efe9' };
    // A soft halo of the ground, for when the picture runs behind the words.
    g.shadowColor = light ? 'rgba(240,238,232,0.5)' : 'rgba(6,6,8,0.55)';
    g.shadowBlur = 22 * unit;
    if (alpha > 0) {
      g.globalAlpha = alpha;
      if (style === 'corner') this.corner(paint, track, time, duration);
      if (style === 'card') this.card(paint, track, time, duration);
      if (style === 'osd') this.osd(paint, track, time, live);
    }
    if (list > 0) {
      g.globalAlpha = list;
      this.list(paint, set, index);
    }
    g.globalAlpha = 1;
    g.shadowColor = 'transparent';
    this.texture.needsUpdate = true;
    return this.texture;
  }

  facts(track, time, duration) {
    return [duration ? `${clock(time)} / ${clock(duration)}` : '', track?.bpm ? `${Math.round(track.bpm)} bpm` : '', track?.genre].filter(Boolean).join('   ');
  }

  /** Small, bottom-left, out of the way. */
  corner({ g, w, h, u, ink }, track, time, duration) {
    const m = 64 * u;
    g.fillStyle = ink;
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
    g.font = `italic 400 ${54 * u}px ${SERIF}`;
    const room = w - m * 2;
    g.fillText(fit(g, track.title || track.artist, room * 0.8), m, h - m - 40 * u);
    g.font = `400 ${21 * u}px ${MONO}`;
    if (track.title && track.artist) g.fillText(fit(g, track.artist, room * 0.6), m + 2 * u, h - m);
    g.globalAlpha *= 0.62;
    g.textAlign = 'right';
    g.fillText(this.facts(null, time, duration), w - m, h - m);
  }

  /** Centred and larger: for openings. */
  card({ g, w, h, u, ink }, track, time, duration) {
    const y = h * 0.8;
    g.fillStyle = ink;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.font = `italic 400 ${96 * u}px ${SERIF}`;
    g.fillText(fit(g, track.title || track.artist, w * 0.86), w / 2, y);
    g.font = `400 ${23 * u}px ${MONO}`;
    if (track.title && track.artist) g.fillText(fit(g, track.artist, w * 0.7), w / 2, y + 52 * u);
    g.globalAlpha *= 0.6;
    g.fillText(this.facts(track, time, duration), w / 2, y + 92 * u);
  }

  /** The deck's own display. */
  osd({ g, w, h, u }, track, time, live) {
    const m = 78 * u;
    const size = 42 * u;
    g.font = `600 ${size}px ${MONO}`;
    g.textBaseline = 'top';
    g.fillStyle = '#eafff0';
    g.shadowColor = 'rgba(0,0,0,0.85)';
    g.shadowBlur = 0;
    g.shadowOffsetX = g.shadowOffsetY = 3 * u;
    g.textAlign = 'left';
    g.fillText(live ? 'LINE IN' : 'PLAY', m, m);
    const x = m + g.measureText(live ? 'LINE IN ' : 'PLAY ').width;
    g.beginPath();
    g.moveTo(x, m + 2 * u);
    g.lineTo(x + size * 0.72, m + size * 0.42);
    g.lineTo(x, m + size * 0.82);
    g.fill();
    g.fillText('SP', m, m + size * 1.35);
    g.textAlign = 'right';
    g.fillText('HI-FI', w - m, m);
    const s = Math.max(0, time);
    const parts = [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s) % 60, Math.floor((s % 1) * 30)];
    g.textBaseline = 'alphabetic';
    g.fillText(parts.map((n, i) => (i ? String(n).padStart(2, '0') : n)).join(':'), w - m, h - m);
    g.textAlign = 'left';
    const name = [track?.artist, track?.title].filter(Boolean).join(' - ').toUpperCase();
    g.fillText(fit(g, name, w * 0.55), m, h - m);
    g.shadowColor = 'transparent';
    g.shadowOffsetX = g.shadowOffsetY = 0;
  }

  list({ g, w, u, ink }, set, index) {
    const m = 64 * u;
    const step = 38 * u;
    const from = Math.max(0, Math.min(index - 4, set.length - 9));
    g.textAlign = 'right';
    g.textBaseline = 'top';
    g.fillStyle = ink;
    const alpha = g.globalAlpha;
    set.slice(from, from + 9).forEach((entry, i) => {
      const at = from + i;
      g.globalAlpha = alpha * (at === index ? 1 : at < index ? 0.3 : 0.55);
      g.font = `${at === index ? 600 : 400} ${22 * u}px ${MONO}`;
      g.fillText(`${fit(g, entry.title || 'untitled', w * 0.4)}   ${String(at + 1).padStart(2, '0')}`, w - m, m + i * step);
    });
    g.globalAlpha = alpha;
  }

  dispose() {
    this.texture?.dispose();
  }
}
