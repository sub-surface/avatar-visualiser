import { describe, expect, it } from 'vitest';
import { analyseTrack } from '../src/core/analysis.js';
import { createRandom } from '../src/core/dsp.js';

const RATE = 22050;

/** Kick on every beat, hats between, and a stretch without drums. */
function track({ bpm, seconds, lead = 0, quiet = [Infinity, Infinity] }) {
  const out = new Float32Array(seconds * RATE);
  const random = createRandom(3);
  const beat = 60 / bpm;
  for (let i = 0; i < out.length; i++) {
    const t = i / RATE;
    const b = (t - lead) / beat;
    out[i] = Math.sin(2 * Math.PI * 220 * t) * 0.06;
    if (b < 0 || (t >= quiet[0] && t < quiet[1])) continue;
    const since = (b % 1) * beat;
    const accent = Math.floor(b) % 4 === 0 ? 1 : 0.75;
    out[i] += Math.sin(2 * Math.PI * (50 * since + 3 * (1 - Math.exp(-since * 40)))) * Math.exp(-since * 14) * accent * 0.8;
    const off = ((b + 0.5) % 1) * beat;
    out[i] += (random() * 2 - 1) * Math.exp(-off * 60) * 0.12;
  }
  return out;
}

describe('track analysis', () => {
  for (const bpm of [92, 120, 128, 140]) {
    it(`finds ${bpm} bpm`, () => {
      const result = analyseTrack(track({ bpm, seconds: 24 }), RATE);
      expect(Math.abs(result.bpm - bpm)).toBeLessThan(0.4);
    });
  }

  it('locks to the kick, not the hats between', () => {
    const beat = 60 / 120;
    const { offset } = analyseTrack(track({ bpm: 120, seconds: 24, lead: 0.2 }), RATE);
    const phase = (((offset - 0.2) % beat) + beat) % beat;
    expect(Math.min(phase, beat - phase)).toBeLessThan(0.03);
  });

  it('finds where the drums stop and start', () => {
    const { sections } = analyseTrack(track({ bpm: 120, seconds: 48, quiet: [16, 24] }), RATE);
    const starts = sections.map((s) => s.start);
    for (const at of [16, 24]) expect(Math.min(...starts.map((s) => Math.abs(s - at)))).toBeLessThan(0.6);
    const middle = sections.find((s) => s.start <= 20 && s.end > 20);
    expect(middle.energy).toBeLessThan(sections.at(-1).energy);
    expect(sections[0].start).toBe(0);
    expect(sections.at(-1).end).toBeCloseTo(48, 1);
  });

  it('copes with silence and with very short files', () => {
    for (const pcm of [new Float32Array(RATE * 5), new Float32Array(400), track({ bpm: 120, seconds: 1 })]) {
      const result = analyseTrack(pcm, RATE);
      expect(result.bpm).toBeGreaterThan(30);
      expect(Number.isFinite(result.offset)).toBe(true);
      expect(result.sections.length).toBeGreaterThan(0);
    }
  });
});
