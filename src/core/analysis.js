/**
 * analysis.js: offline study of a decoded track: overview waveform, tempo,
 * beat grid and sections. Pure functions; runs in a worker or directly in tests.
 */
import { FFT, clamp, bandBounds } from './dsp.js';

const SIZE = 1024;
const HOP = 512;
/** Log-spaced tone bands used to notice chord and timbre changes. */
const COLOURS = 30;

/** Per-hop features: spectral flux and three band energies. */
export function extractFeatures(mono, sampleRate) {
  const hops = Math.max(1, Math.floor((mono.length - SIZE) / HOP) + 1);
  const fft = new FFT(SIZE);
  const mag = new Float32Array(SIZE / 2);
  const prev = new Float32Array(SIZE / 2);
  const window = new Float32Array(SIZE);
  const bands = [
    bandBounds(30, 160, sampleRate, SIZE),
    bandBounds(200, 3000, sampleRate, SIZE),
    bandBounds(4000, 15000, sampleRate, SIZE),
  ];
  const flux = new Float32Array(hops);
  const energy = [new Float32Array(hops), new Float32Array(hops), new Float32Array(hops)];
  const peak = new Float32Array(hops);
  const colour = new Float32Array(hops * COLOURS);
  const colourOf = new Int8Array(SIZE / 2).fill(-1);
  for (let k = 1; k < colourOf.length; k++) {
    const octave = Math.log2(((k * sampleRate) / SIZE) / 80);
    if (octave >= 0 && octave < 5) colourOf[k] = Math.floor((octave / 5) * COLOURS);
  }
  for (let h = 0; h < hops; h++) {
    const at = h * HOP;
    let top = 0;
    for (let i = 0; i < SIZE; i++) {
      const v = mono[at + i] || 0;
      window[i] = v;
      const a = v < 0 ? -v : v;
      if (i < HOP && a > top) top = a;
    }
    peak[h] = top;
    fft.magnitudes(window, mag);
    let rise = 0;
    for (let k = 1; k < mag.length; k++) {
      const compressed = Math.log1p(mag[k] * 1000);
      const d = compressed - prev[k];
      if (d > 0) rise += d;
      prev[k] = compressed;
      if (colourOf[k] >= 0) colour[h * COLOURS + colourOf[k]] += compressed;
    }
    flux[h] = rise / mag.length;
    for (let b = 0; b < 3; b++) {
      let sum = 0;
      for (let k = bands[b][0]; k <= bands[b][1]; k++) sum += mag[k] * mag[k];
      energy[b][h] = Math.sqrt(sum);
    }
  }
  return { hops, hopSeconds: HOP / sampleRate, flux, energy, peak, colour };
}

function onsetEnvelope(flux, hopSeconds) {
  // Remove the local mean so sustained pads don't bury the hits.
  const radius = Math.max(2, Math.round(0.2 / hopSeconds));
  const out = new Float32Array(flux.length);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < Math.min(radius, flux.length); i++) { sum += flux[i]; count++; }
  for (let i = 0; i < flux.length; i++) {
    if (i + radius < flux.length) { sum += flux[i + radius]; count++; }
    if (i - radius - 1 >= 0) { sum -= flux[i - radius - 1]; count--; }
    out[i] = Math.max(0, flux[i] - sum / count);
  }
  return out;
}

const sampleAt = (data, position) => {
  const i = Math.floor(position);
  if (i < 0 || i + 1 >= data.length) return 0;
  const f = position - i;
  return data[i] * (1 - f) + data[i + 1] * f;
};

/** Mean onset strength on a grid of `period` hops starting at `phase`. */
function combScore(onsets, period, phase) {
  let sum = 0;
  let n = 0;
  for (let p = phase; p < onsets.length - 1; p += period) { sum += sampleAt(onsets, p); n++; }
  return n ? sum / n : 0;
}

/** Constant-tempo estimate: autocorrelation for the ballpark, comb search for precision. */
export function estimateTempo({ flux, energy, hopSeconds, colour, hops }) {
  const energyLow = energy[0];
  const onsets = onsetEnvelope(flux, hopSeconds);
  const fallback = { bpm: 120, offset: 0, confidence: 0 };
  if (onsets.length * hopSeconds < 4) return fallback;

  const minLag = Math.floor(60 / 190 / hopSeconds);
  const maxLag = Math.min(onsets.length >> 1, Math.ceil(60 / 62 / hopSeconds));
  let zero = 0;
  for (let i = 0; i < onsets.length; i++) zero += onsets[i] * onsets[i];
  if (zero < 1e-9) return fallback;
  const ac = new Float32Array(maxLag * 2 + 2);
  for (let lag = minLag; lag < ac.length; lag++) {
    let sum = 0;
    for (let i = 0; i + lag < onsets.length; i++) sum += onsets[i] * onsets[i + lag];
    ac[lag] = sum / (onsets.length - lag);
  }
  let best = minLag;
  let bestScore = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = 60 / (lag * hopSeconds);
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 122) / 0.65) ** 2);
    const double = Math.max(ac[lag * 2 - 1] || 0, ac[lag * 2] || 0, ac[lag * 2 + 1] || 0);
    const score = (ac[lag] + 0.5 * double) * prior;
    if (score > bestScore) { bestScore = score; best = lag; }
  }

  // Refine period and phase together: a tiny tempo error drifts badly over a whole track.
  let result = { score: -1, period: best, phase: 0 };
  const search = (centre, span, steps, phaseSteps) => {
    for (let s = -steps; s <= steps; s++) {
      const period = centre + (s / steps) * span;
      for (let p = 0; p < phaseSteps; p++) {
        const phase = (p / phaseSteps) * period;
        const score = combScore(onsets, period, phase);
        if (score > result.score) result = { score, period, phase };
      }
    }
  };
  search(best, 0.9, 36, 24);
  search(result.period, 0.03, 30, 48);

  let bpm = 60 / (result.period * hopSeconds);
  // Produced music almost always sits on a whole or half BPM.
  const snapped = Math.round(bpm * 2) / 2;
  if (Math.abs(snapped - bpm) < 0.12) bpm = snapped;
  const period = 60 / bpm / hopSeconds;
  // Phase follows the low end where there is one: off-beat hats often carry more
  // broadband flux than the kick, and would pull the grid half a beat out.
  const rises = new Float32Array(energyLow.length);
  for (let i = 1; i < rises.length; i++) rises[i] = Math.max(0, energyLow[i] - energyLow[i - 1]);
  const average = (data) => data.reduce((sum, v) => sum + v, 0) / data.length + 1e-9;
  const mean = average(onsets);
  const lowMean = average(rises);
  let phase = result.phase;
  let phaseScore = -1;
  for (let p = 0; p < 96; p++) {
    const candidate = (p / 96) * period;
    const score = combScore(onsets, period, candidate) / mean
      + (1.6 * combScore(rises, period, candidate)) / lowMean;
    if (score > phaseScore) { phaseScore = score; phase = candidate; }
  }

  // Bar start: chords and arrangement change on bar lines, so pick the beat of
  // four across which the tone colour changes most.
  const beats = Math.floor((hops - phase) / period);
  const tone = [];
  for (let b = 0; b < beats; b++) {
    const v = new Float32Array(COLOURS);
    const from = Math.floor(phase + (b + 0.15) * period);
    const to = Math.min(hops, Math.floor(phase + (b + 0.95) * period));
    for (let h = from; h < to; h++) for (let c = 0; c < COLOURS; c++) v[c] += colour[h * COLOURS + c];
    for (let c = 0; c < COLOURS; c++) v[c] /= Math.max(1, to - from);
    tone.push(v);
  }
  const change = [0, 0, 0, 0];
  for (let b = 1; b < beats; b++) {
    let d = 0;
    for (let c = 0; c < COLOURS; c++) d += Math.abs(tone[b][c] - tone[b - 1][c]);
    change[b % 4] += d;
  }
  const downbeat = change.indexOf(Math.max(...change));
  // Flux peaks when the hit enters the window, half a window after the hop starts.
  const offset = (phase + downbeat * period) * hopSeconds + (SIZE * 0.5 * hopSeconds) / HOP;
  const bar = 240 / bpm;
  return {
    bpm: +bpm.toFixed(2),
    offset: +(offset % bar).toFixed(4),
    confidence: clamp((phaseScore - 2.6) / 10, 0, 1),
  };
}

/** Split the track where its band energies change character, snapped to bars. */
export function findSections(features, tempo, duration) {
  const { hopSeconds, energy } = features;
  const bar = 240 / tempo.bpm;
  const bars = Math.max(1, Math.floor((duration - tempo.offset) / bar));
  const vectors = [];
  const top = [1e-6, 1e-6, 1e-6];
  for (let b = 0; b < bars; b++) {
    const from = Math.floor((tempo.offset + b * bar) / hopSeconds);
    const to = Math.min(features.hops, Math.floor((tempo.offset + (b + 1) * bar) / hopSeconds));
    const v = [0, 0, 0];
    for (let band = 0; band < 3; band++) {
      let sum = 0;
      for (let h = from; h < to; h++) sum += energy[band][h];
      v[band] = sum / Math.max(1, to - from);
      top[band] = Math.max(top[band], v[band]);
    }
    vectors.push(v);
  }
  for (const v of vectors) for (let band = 0; band < 3; band++) v[band] = Math.sqrt(v[band] / top[band]);
  const loudness = vectors.map((v) => v[0] * 0.5 + v[1] * 0.3 + v[2] * 0.2);

  const mean = (from, to) => {
    const m = [0, 0, 0];
    const a = Math.max(0, from);
    const z = Math.min(bars, to);
    for (let b = a; b < z; b++) for (let k = 0; k < 3; k++) m[k] += vectors[b][k];
    return m.map((x) => x / Math.max(1, z - a));
  };
  // Compare about seven seconds either side: four bars, or two when they are slow.
  const reach = clamp(Math.round(7 / bar), 2, 4);
  const novelty = new Float32Array(bars);
  for (let b = 1; b < bars; b++) {
    const p = mean(b - reach, b);
    const n = mean(b, b + reach);
    novelty[b] = Math.hypot(n[0] - p[0], n[1] - p[1], n[2] - p[2]);
  }
  const order = [...novelty.keys()].filter((b) => novelty[b] > 0.16).sort((a, b) => novelty[b] - novelty[a]);
  const picked = [];
  for (const b of order) if (picked.every((p) => Math.abs(p - b) >= reach) && bars - b >= 2) picked.push(b);
  picked.sort((a, b) => a - b);

  const starts = [0, ...picked.map((b) => tempo.offset + b * bar)];
  return starts.map((start, i) => {
    const end = starts[i + 1] ?? duration;
    const from = i === 0 ? 0 : picked[i - 1];
    const to = picked[i] ?? bars;
    let sum = 0;
    for (let b = from; b < to; b++) sum += loudness[b];
    return { start: +start.toFixed(4), end: +end.toFixed(4), energy: +clamp(sum / Math.max(1, to - from), 0, 1).toFixed(3) };
  });
}

/** Compact overview for drawing: peak and low/high balance per column. */
export function overview(features, columns = 1600) {
  const count = Math.min(columns, features.hops);
  const peaks = new Float32Array(count);
  const tone = new Float32Array(count);
  let top = 1e-6;
  for (let c = 0; c < count; c++) {
    const from = Math.floor((c / count) * features.hops);
    const to = Math.max(from + 1, Math.floor(((c + 1) / count) * features.hops));
    let peak = 0;
    let low = 0;
    let high = 0;
    for (let h = from; h < to; h++) {
      if (features.peak[h] > peak) peak = features.peak[h];
      low += features.energy[0][h];
      high += features.energy[1][h] * 1.4 + features.energy[2][h] * 5;
    }
    peaks[c] = peak;
    tone[c] = high / (low + high + 1e-9);
    top = Math.max(top, peak);
  }
  for (let c = 0; c < count; c++) peaks[c] /= top;
  return { peaks, tone };
}

export function analyseTrack(mono, sampleRate) {
  const duration = mono.length / sampleRate;
  const features = extractFeatures(mono, sampleRate);
  const tempo = estimateTempo(features);
  return { duration, ...tempo, sections: findSections(features, tempo, duration), ...overview(features) };
}
