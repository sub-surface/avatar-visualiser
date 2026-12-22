/**
 * pictures.js: canvases that become textures: the cover art and the little live
 * screen on the phone and television.
 */
import * as THREE from 'three';
import { createRandom, hashString } from '../core/dsp.js';

const ART = 1024;
const SCREEN = [384, 288];

const texture = (canvas, mipmaps) => {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = mipmaps;
  t.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 8;
  return t;
};

function canvasOf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

const mix = (a, b, t) => {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const c = [16, 8, 0].map((s) => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t));
  return `rgb(${c.join(',')})`;
};

/** Square cover, always the same size, so materials never need rebinding. */
export class Artwork {
  constructor() {
    this.canvas = canvasOf(ART, ART);
    this.texture = texture(this.canvas, true);
    this.image = null;
    this.version = 0;
  }

  setImage(image) {
    this.image = image;
    this.key = '';
  }

  /** Redraw only if something it depends on changed. */
  update({ ink, peak, base, title = '', artist = '' }, analysis) {
    const key = this.image ? 'image' : [ink, peak, base, title, artist, analysis?.duration].join('|');
    if (key === this.key) return;
    this.key = key;
    this.version++;
    const g = this.canvas.getContext('2d');
    if (this.image) {
      const w = this.image.naturalWidth || this.image.width;
      const h = this.image.naturalHeight || this.image.height;
      const side = Math.min(w, h);
      g.drawImage(this.image, (w - side) / 2, (h - side) / 2, side, side, 0, 0, ART, ART);
    } else {
      this.drawSleeve(g, { ink, peak, base, title, artist }, analysis);
    }
    this.texture.needsUpdate = true;
  }

  /** No cover? Print one: the track's own waveform as a sleeve. */
  drawSleeve(g, { ink, peak, base, title, artist }, analysis) {
    const random = createRandom(hashString(`${title}${artist}`) || 7);
    const back = g.createLinearGradient(0, 0, ART * 0.4, ART);
    back.addColorStop(0, mix(base, ink, 0.1));
    back.addColorStop(1, mix(base, peak, 0.34));
    g.fillStyle = back;
    g.fillRect(0, 0, ART, ART);
    const cx = ART / 2;
    const cy = ART * 0.5;
    const peaks = analysis?.peaks;
    const n = 400;
    for (let ring = 0; ring < 34; ring++) {
      const r0 = 70 + ring * 10.5;
      g.beginPath();
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2 - Math.PI / 2;
        const at = (((i % n) / n + ring * 0.031) % 1);
        const v = peaks ? peaks[Math.floor(at * peaks.length)] : 0.35 + 0.65 * Math.abs(Math.sin(at * 40 + ring) * Math.sin(at * 13));
        const r = r0 + v * v * 40 * (0.3 + ring / 34);
        g[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
      g.strokeStyle = mix(ink, peak, ring / 33);
      g.globalAlpha = 0.9 - ring * 0.014;
      g.lineWidth = 2.4;
      g.stroke();
    }
    g.globalAlpha = 1;
    g.fillStyle = ink;
    g.textBaseline = 'alphabetic';
    g.font = 'italic 400 62px "DM Serif Display", Georgia, serif';
    g.fillText(fit(g, title || 'Avatar', ART - 130), 64, ART - 74);
    g.font = '500 23px "DM Mono", ui-monospace, monospace';
    g.fillText(fit(g, artist || 'sub-surface', ART - 400), 66, 88);
    g.textAlign = 'right';
    g.fillText(`SST-${String(Math.floor(random() * 900) + 100)}`, ART - 64, 88);
    g.textAlign = 'left';
  }

  dispose() {
    this.texture.dispose();
  }
}

export function fit(g, text, width) {
  if (g.measureText(text).width <= width) return text;
  let t = text;
  while (t.length > 1 && g.measureText(`${t}…`).width > width) t = t.slice(0, -1);
  return `${t}…`;
}

/** Live picture for displays. Drawn from the frame alone, so it is repeatable. */
export class LiveScreen {
  constructor() {
    this.canvas = canvasOf(...SCREEN);
    this.texture = texture(this.canvas, false);
  }

  update({ ink, peak, base, title }, frame) {
    const [w, h] = SCREEN;
    const g = this.canvas.getContext('2d');
    g.fillStyle = mix('#000000', peak, 0.1 + frame.env.kick * 0.08);
    g.fillRect(0, 0, w, h);
    const bars = 24;
    for (let i = 0; i < bars; i++) {
      const bin = Math.floor(3 * 1.235 ** i);
      const v = Math.max(frame.specL[Math.min(1000, bin)], frame.specR[Math.min(1000, bin)]) ** 2.2;
      const cells = Math.round(v * 12);
      for (let c = 0; c < cells; c++) {
        g.fillStyle = mix(ink, peak, c / 12);
        g.globalAlpha = 0.5;
        g.fillRect(18 + i * 14.6, h - 34 - c * 9, 11.5, 6.5);
      }
    }
    g.globalAlpha = 1;
    g.lineJoin = 'round';
    for (const [wave, colour, y] of [[frame.waveL, ink, 0.34], [frame.waveR, peak, 0.42]]) {
      g.beginPath();
      for (let i = 0; i < 256; i++) g[i ? 'lineTo' : 'moveTo'](14 + (i / 255) * (w - 28), h * y - wave[i * 3] * 74);
      g.strokeStyle = colour;
      g.lineWidth = 2.6;
      g.stroke();
    }
    g.fillStyle = ink;
    g.font = '600 17px "DM Mono", ui-monospace, monospace';
    g.fillText(fit(g, title || 'avatar', w - 130), 18, 28);
    g.textAlign = 'right';
    const s = Math.max(0, Math.floor(frame.time));
    g.fillText(`${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, w - 18, 28);
    g.textAlign = 'left';
    g.fillStyle = peak;
    g.fillRect(18, h - 18, (w - 36) * frame.progress, 4);
    this.texture.needsUpdate = true;
  }

  dispose() {
    this.texture.dispose();
  }
}
