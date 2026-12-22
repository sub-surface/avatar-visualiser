import { describe, expect, it } from 'vitest';
import { FFT, createRandom, hashString } from '../src/core/dsp.js';
import { BINS, FFT_SIZE, SignalAnalyzer } from '../src/core/signal.js';

const RATE = 44100;
const tone = (hz, seconds, level = 0.8) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => Math.sin((2 * Math.PI * hz * i) / RATE) * level);
const clicks = (bpm, seconds) => {
  const out = new Float32Array(Math.round(seconds * RATE));
  const step = (60 / bpm) * RATE;
  for (let at = 0; at < out.length; at += step) {
    for (let i = 0; i < 4000 && at + i < out.length; i++) out[Math.floor(at) + i] += Math.sin((2 * Math.PI * 55 * i) / RATE) * Math.exp(-i / 900);
  }
  return out;
};
const run = (pcm, fps, until, options = {}) => {
  const analyzer = new SignalAnalyzer();
  const frames = [];
  for (let f = 0; f <= until * fps; f++) {
    const time = f / fps;
    const frame = analyzer.stepBuffer(pcm, pcm, time * RATE, { time, dt: 1 / fps, sampleRate: RATE, ...options });
    frames.push({ time, env: { ...frame.env }, lfo1: frame.lfo1, beat: frame.beat });
  }
  return { analyzer, frames };
};

describe('fft', () => {
  it('puts a tone in its own bin', () => {
    const size = FFT_SIZE;
    const out = new Float32Array(size / 2);
    new FFT(size).magnitudes(tone((100 * RATE) / size, 1).subarray(0, size), out);
    expect(out.indexOf(Math.max(...out))).toBe(100);
  });
});

describe('signal analyser', () => {
  it('keeps every value finite and in range, for any input', () => {
    for (const pcm of [new Float32Array(RATE), tone(60, 1, 4), tone(9000, 1)]) {
      const { analyzer } = run(pcm, 60, 0.9);
      const { env, specL, waveL } = analyzer.frame;
      for (const v of [...Object.values(env), ...specL, ...waveL.map(Math.abs)]) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      expect(specL).toHaveLength(BINS);
    }
  });

  it('is silent in silence and hears bass as bass', () => {
    const quiet = run(new Float32Array(RATE), 60, 0.9).frames.at(-1).env;
    expect(Math.max(...Object.values(quiet))).toBeLessThan(0.02);
    const low = run(tone(50, 1), 60, 0.9).frames.at(-1).env;
    const high = run(tone(9000, 1), 60, 0.9).frames.at(-1).env;
    expect(low.sub).toBeGreaterThan(0.4);
    expect(low.high).toBeLessThan(0.1);
    expect(high.high).toBeGreaterThan(low.high);
    expect(high.sub).toBeLessThan(0.05);
  });

  it('moves the same way at 30 and 60 frames a second', () => {
    const pcm = clicks(120, 4);
    const slow = run(pcm, 30, 3.5).frames;
    const fast = run(pcm, 60, 3.5).frames;
    let worst = 0;
    let total = 0;
    slow.forEach((frame, i) => {
      const gap = Math.abs(frame.env.sub - fast[i * 2].env.sub);
      worst = Math.max(worst, gap);
      total += gap;
    });
    expect(total / slow.length).toBeLessThan(0.05);
    expect(worst).toBeLessThan(0.3);
  });

  it('gives identical results for identical runs', () => {
    const pcm = clicks(128, 2);
    expect(run(pcm, 60, 1.5).frames).toEqual(run(pcm, 60, 1.5).frames);
  });

  it('counts beats from the offset it is given', () => {
    const { frames } = run(new Float32Array(RATE * 2), 60, 1.5, { bpm: 120, beatOffset: 0.25 });
    expect(frames[15].beat).toBeCloseTo(0, 5);
    expect(frames[45].beat).toBeCloseTo(1, 5);
  });
});

describe('random', () => {
  it('repeats for the same seed', () => {
    const a = createRandom(9);
    const b = createRandom(9);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(hashString('low orbit')).toBe(hashString('low orbit'));
  });
});
