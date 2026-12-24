import { describe, expect, it } from 'vitest';
import {
  INLINE_HINTS, TIPS, buildPost, cleanGpuName, createBenchmarks, formatDuration, frameLoad, hexDump, leader, measure, wrapText,
} from '../src/boot/post.js';
import { nextIntro } from '../src/boot/intros.js';

const text = (segments) => [].concat(segments).map((s) => s.text ?? s).join('');
const sys = {
  gpu: 'NVIDIA GeForce RTX 3070', webgl: '2.0', maxTexture: 16384, threads: 16, memoryGb: 8, sampleRate: 48000,
  videoEncoder: true, audioEncoder: false, mic: 'prompt', display: '1920×1080 @ 1x', finePointer: true,
};

describe('GPU names', () => {
  it.each([
    ['ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 (0x00002488) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'NVIDIA GeForce RTX 3070'],
    ['ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00005917) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'Intel UHD Graphics 620'],
    ['ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)', 'Apple M2'],
    ['Mali-G78', 'Mali-G78'],
    ['', 'RasterPipe-128'],
  ])('%s → %s', (raw, expected) => expect(cleanGpuName(raw)).toBe(expected));
});

describe('POST script', () => {
  it('reports what the probe found', () => {
    const lines = buildPost(sys).filter((e) => e.text).map((e) => text(e.text));
    expect(lines.some((l) => l.includes('NVIDIA GeForce RTX 3070'))).toBe(true);
    expect(lines.find((l) => l.startsWith('Detecting VideoEncoder'))).toMatch(/OK$/);
    expect(lines.find((l) => l.startsWith('Detecting AudioEncoder'))).toMatch(/N\/A$/);
    expect(lines.find((l) => l.startsWith('Microphone'))).toContain('Permission pending');
  });

  it('fits the terminal, with results in one column', () => {
    const lines = buildPost(sys).filter((e) => e.text).map((e) => text(e.text));
    for (const line of lines) expect(line.length, line).toBeLessThanOrEqual(76);
    const passes = lines.filter((l) => l.endsWith(' OK'));
    expect(new Set(passes.map((l) => l.length)).size).toBe(1);
  });

  it('right-aligns leaders and never drops the dots', () => {
    expect(text(leader('A', 'OK', 12))).toBe('A ....... OK');
    expect(text(leader('a very long label', 'OK', 12))).toBe('a very long label ... OK');
  });

  it('halves the hex rows on a narrow screen', () => {
    for (const { text: row } of buildPost({ ...sys, narrow: true }).filter((e) => /^\d{4}: /.test(e.text))) expect(row.length).toBeLessThanOrEqual(42);
  });

  it('dumps readable hex', () => {
    expect(hexDump('UNKNOWN PLEASURES / FACT 10 1979')).toEqual([
      '0000: 55 4E 4B 4E 4F 57 4E 20 50 4C 45 41 53 55 52 45  |UNKNOWN PLEASURE|',
      '0010: 53 20 2F 20 46 41 43 54 20 31 30 20 31 39 37 39  |S / FACT 10 1979|',
    ]);
  });
});

describe('benchmarks', () => {
  it('averages over the runs that fit the budget', () => {
    let clock = 0;
    expect(measure(() => { clock += 0.5; }, 3, () => clock)).toBeCloseTo(0.5);
  });

  it('gives up on a clock that never moves', () => {
    expect(measure(() => {}, 3, () => 0)).toBe(0);
  });

  it('runs every real DSP routine', () => {
    for (const bench of createBenchmarks()) expect(() => bench.run()).not.toThrow();
  });

  it('formats short and long timings', () => {
    expect(formatDuration(0.254)).toBe('0.25 ms');
    expect(formatDuration(0.0123)).toBe('12.3 µs');
    expect(frameLoad(0.0833333)).toBe('1.0%');
  });
});

describe('boot furniture', () => {
  it('keeps one-line comments narrow enough for a phone', () => {
    for (const hint of INLINE_HINTS) expect(hint.length, hint).toBeLessThanOrEqual(60);
  });

  it('wraps every tip without losing words', () => {
    for (const tip of TIPS) {
      const lines = wrapText(tip, 54);
      expect(lines.join(' ')).toBe(tip);
      for (const line of lines) expect(line.length).toBeLessThanOrEqual(54);
    }
  });

  it('plays the ridgeline first and every intro before repeating', () => {
    const data = {};
    const storage = { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
    const names = Array.from({ length: 6 }, () => nextIntro(storage).name);
    expect(names[0]).toBe('ridgeline');
    expect(new Set(names.slice(0, 5)).size).toBe(5);
    expect(names[5]).toBe(names[0]);
    expect(nextIntro(null).name).toBe('ridgeline');
  });
});
