import { describe, expect, it } from 'vitest';
import { highlight } from '../src/boot/syntax.js';
import { INLINE_HINTS, SPLASH_HEADER, TIPS, createBenchmarks, hexDump } from '../src/boot/post.js';

const toneOf = (text, token) => highlight(text).find((s) => s.text === token)?.tone;

describe('boot syntax highlighting', () => {
  it('never changes the text', () => {
    const samples = [
      ...INLINE_HINTS, ...SPLASH_HEADER, ...TIPS, ...hexDump('UNKNOWN PLEASURES / FACT 10 1979'),
      ...createBenchmarks().map((b) => `  running ${b.label}  12.3 µs  [PASSED]`), '', '   ',
    ];
    for (const sample of samples) expect(highlight(sample).map((s) => s.text ?? s).join('')).toBe(sample);
  });

  it.each([
    ['  running buildBinMap("dnb")   8.0 µs  [PASSED]', 'running', 'keyword'],
    ['  running buildBinMap("dnb")   8.0 µs  [PASSED]', 'buildBinMap', 'func'],
    ['  running buildBinMap("dnb")   8.0 µs  [PASSED]', '"dnb"', 'string'],
    ['  running buildBinMap("dnb")   8.0 µs  [PASSED]', '8.0 µs', 'number'],
    ['  running buildBinMap("dnb")   8.0 µs  [PASSED]', '[PASSED]', 'ok'],
    ['  0x4000  [AUDIO_BUF]', '0x4000', 'number'],
    ['  0x4000  [AUDIO_BUF]', '[AUDIO_BUF]', 'type'],
    [' -12dB', '-12dB', 'number'],
    ['VISUALISER  v2.0', 'v2.0', 'number'],
    ['// 2048-point FFT', '// 2048-point FFT', 'comment'],
  ])('%s: %s is %s', (text, token, tone) => expect(toneOf(text, token)).toBe(tone));
});
