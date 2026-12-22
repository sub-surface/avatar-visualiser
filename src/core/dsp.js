/**
 * dsp.js: pure signal maths. No DOM, no three.js, no allocation in hot paths.
 */

/** Radix-2 FFT with precomputed window, twiddles and bit-reversal table. */
export class FFT {
  constructor(size) {
    if (size < 4 || (size & (size - 1)) !== 0) throw new Error('FFT size must be a power of two');
    this.size = size;
    this.re = new Float32Array(size);
    this.im = new Float32Array(size);
    this.cos = new Float32Array(size / 2);
    this.sin = new Float32Array(size / 2);
    this.window = new Float32Array(size);
    this.reverse = new Uint32Array(size);
    const bits = Math.log2(size);
    for (let i = 0; i < size; i++) {
      this.window[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (size - 1)));
      let r = 0;
      for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
      this.reverse[i] = r;
    }
    for (let i = 0; i < size / 2; i++) {
      this.cos[i] = Math.cos((-2 * Math.PI * i) / size);
      this.sin[i] = Math.sin((-2 * Math.PI * i) / size);
    }
  }

  /** Hann-windowed forward transform of `input`; magnitudes (scaled 1/N) go to `out`. */
  magnitudes(input, out) {
    const { size, re, im, cos, sin, window, reverse } = this;
    for (let i = 0; i < size; i++) {
      re[reverse[i]] = input[i] * window[i];
    }
    im.fill(0);
    for (let len = 2; len <= size; len <<= 1) {
      const half = len >> 1;
      const stride = size / len;
      for (let start = 0; start < size; start += len) {
        for (let k = 0, t = 0; k < half; k++, t += stride) {
          const a = start + k;
          const b = a + half;
          const vr = re[b] * cos[t] - im[b] * sin[t];
          const vi = re[b] * sin[t] + im[b] * cos[t];
          re[b] = re[a] - vr;
          im[b] = im[a] - vi;
          re[a] += vr;
          im[a] += vi;
        }
      }
    }
    const bins = Math.min(out.length, size / 2);
    for (let k = 0; k < bins; k++) out[k] = Math.sqrt(re[k] * re[k] + im[k] * im[k]) / size;
    return out;
  }
}

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

const MIN_DB = -92;
const MAX_DB = -22;

/** Linear FFT magnitude → 0..1 on a perceptual dB scale. */
export function magnitudeToLevel(magnitude) {
  if (magnitude <= 0) return 0;
  return clamp((20 * Math.log10(magnitude) - MIN_DB) / (MAX_DB - MIN_DB), 0, 1);
}

/** One-pole follower with separate attack and release, independent of frame rate. */
export function follow(current, target, attackSeconds, releaseSeconds, dt) {
  const tau = target > current ? attackSeconds : releaseSeconds;
  return current + (target - current) * (1 - Math.exp(-Math.max(0, dt) / Math.max(1e-4, tau)));
}

export function bandBounds(lowHz, highHz, sampleRate, fftSize) {
  const last = fftSize / 2 - 1;
  const low = clamp(Math.floor((lowHz * fftSize) / sampleRate), 1, last);
  const high = clamp(Math.ceil((highHz * fftSize) / sampleRate), low, last);
  return [low, high];
}

/** Deterministic PRNG (mulberry32). */
export function createRandom(seed = 1) {
  let state = (Number(seed) >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let v = state;
    v = Math.imul(v ^ (v >>> 15), v | 1);
    v ^= v + Math.imul(v ^ (v >>> 7), v | 61);
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}
