/**
 * signal.js: the one analyzer. Live input, file preview and export all push PCM
 * windows through `step()`, so a given moment of audio always yields the same frame.
 */
import { FFT, bandBounds, clamp, follow, magnitudeToLevel } from './dsp.js';

export const FFT_SIZE = 2048;
export const BINS = FFT_SIZE / 2;
/** Samples per waveform row: matches BINS so both histories share one texture width. */
export const WAVE = 1024;

const TAU = Math.PI * 2;

export function oscillator(phase, shape) {
  const t = phase - Math.floor(phase);
  if (shape === 'square') return t < 0.5 ? 1 : -1;
  if (shape === 'saw') return t * 2 - 1;
  if (shape === 'triangle') return t < 0.5 ? t * 4 - 1 : 3 - t * 4;
  return Math.sin(t * TAU);
}

/** A neutral frame, handy as a default and for tests. */
export function createFrame() {
  return {
    index: 0,
    time: 0,
    dt: 1 / 60,
    sampleRate: 44100,
    specL: new Float32Array(BINS),
    specR: new Float32Array(BINS),
    waveL: new Float32Array(WAVE),
    waveR: new Float32Array(WAVE),
    env: { sub: 0, kick: 0, mid: 0, high: 0, level: 0, hit: 0 },
    /** Position in beats, and a 1→0 pulse that restarts on every beat. */
    beat: 0,
    pulse: 0,
    lfo1: 0,
    lfo2: 0,
    /** 0..1 through the track (0 when live). */
    progress: 0,
  };
}

const averageBand = (data, [low, high]) => {
  let sum = 0;
  for (let i = low; i <= high; i++) sum += data[i];
  return sum / (high - low + 1);
};
const peakBand = (data, [low, high]) => {
  let peak = 0;
  for (let i = low; i <= high; i++) if (data[i] > peak) peak = data[i];
  return peak;
};

/** Loudness of a level that sits on a pedestal: silence → 0, loud → 1, with headroom. */
const lift = (value, floor, ceiling) => clamp((value - floor) / (ceiling - floor), 0, 1);

export class SignalAnalyzer {
  constructor() {
    this.fft = new FFT(FFT_SIZE);
    this.pcmL = new Float32Array(FFT_SIZE);
    this.pcmR = new Float32Array(FFT_SIZE);
    this.magL = new Float32Array(BINS);
    this.magR = new Float32Array(BINS);
    this.mono = new Float32Array(BINS);
    this.frame = createFrame();
    this.previousFlux = 0;
    this.previousMono = new Float32Array(BINS);
    this.configure(44100);
  }

  configure(sampleRate) {
    const next = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 44100;
    if (this.bands && next === this.frame.sampleRate) return;
    this.frame.sampleRate = next;
    this.bands = {
      sub: bandBounds(25, 90, next, FFT_SIZE),
      kick: bandBounds(45, 140, next, FFT_SIZE),
      mid: bandBounds(400, 3500, next, FFT_SIZE),
      high: bandBounds(5000, 14000, next, FFT_SIZE),
    };
    // Music falls ~4.5 dB/oct. Without a tilt the lows pin at full scale and the
    // highs never move, which reads as a plateau instead of a spectrum.
    this.tilt = new Float32Array(BINS);
    for (let i = 0; i < BINS; i++) {
      const hz = Math.max(30, (i * next) / FFT_SIZE);
      this.tilt[i] = clamp(Math.pow(hz / 1000, 0.62), 0.09, 4);
    }
  }

  reset() {
    const f = this.frame;
    f.index = 0;
    f.specL.fill(0);
    f.specR.fill(0);
    f.waveL.fill(0);
    f.waveR.fill(0);
    this.previousMono.fill(0);
    this.previousFlux = 0;
    for (const key of Object.keys(f.env)) f.env[key] = 0;
    f.pulse = 0;
  }

  /** Analyse the FFT_SIZE samples ending at `sampleIndex` of a decoded buffer. */
  stepBuffer(channelL, channelR, sampleIndex, options) {
    const start = Math.floor(sampleIndex) - FFT_SIZE;
    const right = channelR ?? channelL;
    for (let i = 0; i < FFT_SIZE; i++) {
      const at = start + i;
      const inside = at >= 0 && at < channelL.length;
      this.pcmL[i] = inside ? channelL[at] : 0;
      this.pcmR[i] = inside ? right[at] : 0;
    }
    return this.step(this.pcmL, this.pcmR, options);
  }

  /**
   * @param {object} options
   * @param {object} options.signal project.signal: gain, smoothing, LFO settings
   * @param {number} options.bpm
   * @param {number} [options.beatOffset] seconds of the first downbeat
   */
  step(pcmL, pcmR, { dt = 1 / 60, time = 0, sampleRate = 44100, signal = {}, bpm = 120, beatOffset = 0, progress = 0 } = {}) {
    this.configure(sampleRate);
    const f = this.frame;
    const safeDt = clamp(Number.isFinite(dt) ? dt : 1 / 60, 1 / 1000, 0.25);
    const gain = signal.gain ?? 1;
    const smooth = Math.pow(clamp(signal.smoothing ?? 0.6, 0, 0.98), safeDt * 60);

    this.fft.magnitudes(pcmL, this.magL);
    this.fft.magnitudes(pcmR, this.magR);

    let flux = 0;
    for (let i = 0; i < BINS; i++) {
      const tilt = this.tilt[i] * gain;
      const left = magnitudeToLevel(this.magL[i] * tilt);
      const right = magnitudeToLevel(this.magR[i] * tilt);
      // Rise fast, fall at the smoothing rate: keeps transients sharp.
      const riseL = left > f.specL[i] ? smooth * 0.45 : smooth;
      const riseR = right > f.specR[i] ? smooth * 0.45 : smooth;
      f.specL[i] = riseL * f.specL[i] + (1 - riseL) * left;
      f.specR[i] = riseR * f.specR[i] + (1 - riseR) * right;
      const mono = (left + right) * 0.5;
      this.mono[i] = mono;
      if (i < 420) flux += Math.max(0, mono - this.previousMono[i]);
      this.previousMono[i] = mono;
    }

    this.captureWave(pcmL, pcmR, gain);

    let sum = 0;
    for (let i = FFT_SIZE - 1024; i < FFT_SIZE; i++) sum += pcmL[i] * pcmL[i] + pcmR[i] * pcmR[i];
    const rms = Math.sqrt(sum / 2048) * gain;

    const env = f.env;
    env.sub = follow(env.sub, lift(averageBand(this.mono, this.bands.sub), 0.4, 0.74), 0.02, 0.2, safeDt);
    env.kick = follow(env.kick, lift(peakBand(this.mono, this.bands.kick), 0.62, 0.9), 0.008, 0.13, safeDt);
    env.mid = follow(env.mid, lift(averageBand(this.mono, this.bands.mid), 0.24, 0.62), 0.03, 0.3, safeDt);
    env.high = follow(env.high, lift(averageBand(this.mono, this.bands.high), 0.24, 0.72), 0.012, 0.16, safeDt);
    env.level = follow(env.level, clamp(rms * 2.6, 0, 1), 0.04, 0.5, safeDt);
    const hit = clamp((flux / 420) * 9 - 0.25, 0, 1);
    env.hit = follow(env.hit, hit, 0.004, 0.11, safeDt);

    const beat = ((time - beatOffset) * bpm) / 60;
    f.beat = beat;
    const phase = beat - Math.floor(beat);
    f.pulse = Math.exp(-phase * 4.2) * clamp(env.level * 2.5, 0, 1);
    f.lfo1 = oscillator(beat * (signal.lfo1Rate ?? 0.25), signal.lfo1Shape);
    f.lfo2 = oscillator(beat * (signal.lfo2Rate ?? 0.0625), signal.lfo2Shape);

    f.index++;
    f.time = time;
    f.dt = safeDt;
    f.progress = progress;
    return f;
  }

  /** Copy a phase-aligned slice of PCM, so periodic sounds hold still like a triggered scope. */
  captureWave(pcmL, pcmR, gain) {
    const search = FFT_SIZE - WAVE;
    let trigger = search;
    let steepest = 0;
    let previous = 0;
    // A cheap low-passed mono sum picks out the fundamental's rising edge.
    let low = 0;
    for (let i = 0; i < search; i++) {
      low += ((pcmL[i] + pcmR[i]) * 0.5 - low) * 0.06;
      if (previous <= 0 && low > 0) {
        const slope = low - previous;
        if (slope > steepest * 1.02) {
          steepest = slope;
          trigger = i;
        }
      }
      previous = low;
    }
    const { waveL, waveR } = this.frame;
    for (let i = 0; i < WAVE; i++) {
      waveL[i] = clamp(pcmL[trigger + i] * gain, -1, 1);
      waveR[i] = clamp(pcmR[trigger + i] * gain, -1, 1);
    }
  }
}
