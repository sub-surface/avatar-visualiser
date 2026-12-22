/**
 * history.js: rolling GPU record of the signal. One row per 1/60 s regardless of
 * frame rate, so a 30 fps render and a 144 Hz preview show the same geometry.
 *
 * R,G: spectrum L,R on a log-frequency axis.  B,A: waveform L,R.
 */
import * as THREE from 'three';
import { BINS, FFT_SIZE, WAVE } from '../core/signal.js';

export const WIDTH = 1024;
export const ROWS = 256;
export const RATE = 60;
const LOW_HZ = 32;
const HIGH_HZ = 16000;

export class SignalHistory {
  constructor() {
    this.data = new Uint16Array(WIDTH * ROWS * 4);
    this.texture = new THREE.DataTexture(this.data, WIDTH, ROWS, THREE.RGBAFormat, THREE.HalfFloatType);
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.RepeatWrapping;
    this.table = null;
    this.now = new Float32Array(WIDTH * 4);
    this.before = new Float32Array(WIDTH * 4);
    this.reset();
  }

  reset() {
    this.data.fill(0);
    this.now.fill(0);
    this.before.fill(0);
    this.head = 0;
    this.slot = null;
    this.scroll = 0;
    this.texture.needsUpdate = true;
  }

  /** Where each log-spaced column reads from, and how wide a span it covers. */
  buildTable(sampleRate) {
    this.sampleRate = sampleRate;
    this.table = new Float32Array(WIDTH * 2);
    const top = Math.min(HIGH_HZ, sampleRate * 0.48);
    for (let i = 0; i < WIDTH; i++) {
      const hz = (t) => LOW_HZ * (top / LOW_HZ) ** t;
      this.table[i * 2] = (hz(i / WIDTH) * FFT_SIZE) / sampleRate;
      this.table[i * 2 + 1] = (hz((i + 1) / WIDTH) * FFT_SIZE) / sampleRate;
    }
  }

  static read(spectrum, from, to) {
    if (to - from > 1.5) {
      let peak = 0;
      const end = Math.min(BINS - 1, Math.ceil(to));
      for (let k = Math.floor(from); k <= end; k++) if (spectrum[k] > peak) peak = spectrum[k];
      return peak;
    }
    // Few bins down here, so round the corners with a cubic.
    const i = Math.min(BINS - 3, Math.max(1, Math.floor(from)));
    const t = Math.max(0, from - i);
    const a = spectrum[i - 1], b = spectrum[i], c = spectrum[i + 1], d = spectrum[i + 2];
    const v = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
    return Math.max(0, v);
  }

  /** Fold the newest frame in. Row boundaries depend only on `frame.time`. */
  push(frame) {
    if (!this.table || this.sampleRate !== frame.sampleRate) this.buildTable(frame.sampleRate);
    const position = frame.time * RATE + 1e-4;
    const slot = Math.floor(position);
    this.scroll = position - slot;
    // A seek (or the first frame) starts a fresh run instead of filling the gap.
    const steps = this.slot === null || slot < this.slot || slot - this.slot > 30 ? 1 : slot - this.slot;
    this.slot = slot;
    if (steps === 0) return;

    this.before.set(this.now);
    const { now, table } = this;
    for (let i = 0; i < WIDTH; i++) {
      const o = i * 4;
      now[o] = SignalHistory.read(frame.specL, table[i * 2], table[i * 2 + 1]);
      now[o + 1] = SignalHistory.read(frame.specR, table[i * 2], table[i * 2 + 1]);
      now[o + 2] = frame.waveL[i % WAVE];
      now[o + 3] = frame.waveR[i % WAVE];
    }
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      this.head = (this.head + ROWS - 1) % ROWS;
      const at = this.head * WIDTH * 4;
      for (let i = 0; i < now.length; i++) {
        this.data[at + i] = THREE.DataUtils.toHalfFloat(this.before[i] + (now[i] - this.before[i]) * t);
      }
    }
    this.texture.needsUpdate = true;
  }

  dispose() {
    this.texture.dispose();
  }
}
