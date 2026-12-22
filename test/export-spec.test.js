import { describe, expect, it } from 'vitest';
import * as spec from '../src/export/spec.js';
import { OUTPUT } from '../src/core/schema.js';

const out = (extra) => ({ aspect: '16:9', size: '1080', fps: '60', quality: 'high', ...extra });

describe('dimensions', () => {
  it('takes size as the short side, for every shape', () => {
    const table = {
      '16:9': [[854, 480], [1280, 720], [1920, 1080], [2560, 1440], [3840, 2160]],
      '9:16': [[480, 854], [720, 1280], [1080, 1920], [1440, 2560], [2160, 3840]],
      '1:1': [[480, 480], [720, 720], [1080, 1080], [1440, 1440], [2160, 2160]],
      '4:5': [[480, 600], [720, 900], [1080, 1350], [1440, 1800], [2160, 2700]],
      '4:3': [[640, 480], [960, 720], [1440, 1080], [1920, 1440], [2880, 2160]],
      '21:9': [[1120, 480], [1680, 720], [2520, 1080], [3360, 1440], [5040, 2160]],
    };
    for (const aspect of OUTPUT.aspect.options) {
      OUTPUT.size.options.forEach((size, i) => expect(spec.dimensions({ aspect, size }), `${aspect} ${size}`).toEqual(table[aspect][i]));
    }
  });

  it('is even and close to the asked-for shape everywhere', () => {
    for (const aspect of OUTPUT.aspect.options) {
      const [a, b] = aspect.split(':').map(Number);
      for (const size of OUTPUT.size.options) {
        const [w, h] = spec.dimensions({ aspect, size });
        expect([w % 2, h % 2]).toEqual([0, 0]);
        expect(Math.min(w, h)).toBe(Number(size));
        expect(Math.abs(w / h / (a / b) - 1)).toBeLessThan(0.002);
      }
    }
  });

  it('falls back to 1080p for nonsense', () => {
    expect(spec.dimensions()).toEqual([1920, 1080]);
    expect(spec.dimensions({ aspect: 'x', size: 'y' })).toEqual([1920, 1080]);
  });

  it('knows the next size down', () => {
    expect(spec.smallerSize('2160')).toBe('1440');
    expect(spec.smallerSize('480')).toBeNull();
  });
});

describe('bitrate', () => {
  it('hits the reference numbers at 1080p60', () => {
    expect(spec.bitrate(out({ quality: 'draft' }))).toBe(5e6);
    expect(spec.bitrate(out())).toBe(16e6);
    expect(spec.bitrate(out({ quality: 'master' }))).toBe(40e6);
  });

  it('grows with size and speed, but less than in proportion', () => {
    const slow = spec.bitrate(out({ fps: '30' }));
    const big = spec.bitrate(out({ size: '2160' }));
    expect(slow).toBeGreaterThan(8e6);
    expect(slow).toBeLessThan(16e6);
    expect(big).toBeGreaterThan(40e6);
    expect(big).toBeLessThan(64e6);
  });

  it('is the same either way up', () => {
    expect(spec.bitrate(out({ aspect: '9:16' }))).toBe(spec.bitrate(out()));
  });
});

describe('H.264 levels', () => {
  it('matches table A-1 at the sizes people use', () => {
    const cases = [
      [1280, 720, 30, 31], [1280, 720, 60, 32], [1920, 1080, 30, 40], [1920, 1080, 60, 42], [1080, 1920, 60, 42],
      [2520, 1080, 30, 50], [2560, 1440, 30, 50], [2560, 1440, 60, 51], [3840, 2160, 30, 51], [3840, 2160, 60, 52], [5040, 2160, 60, 60],
    ];
    for (const [w, h, fps, level] of cases) expect(spec.avcLevel(w, h, fps), `${w}x${h}@${fps}`).toBe(level);
  });

  it('steps up exactly one macroblock past a limit', () => {
    // 1280x720 is 3600 blocks: the whole of level 3.1, at exactly 30 fps.
    expect(spec.avcLevel(1280, 720, 30)).toBe(31);
    expect(spec.avcLevel(1280, 720, 30.01)).toBe(32);
    expect(spec.avcLevel(1280, 736, 29)).toBe(32);
    // 2048x1024 is 8192 blocks: the whole of level 4 at 30 fps.
    expect(spec.avcLevel(2048, 1024, 30)).toBe(40);
    expect(spec.avcLevel(2048, 1040, 30)).toBe(42);
    expect(spec.avcLevel(2048, 1024, 31)).toBe(42);
  });

  it('counts partial macroblocks', () => {
    expect(spec.avcLevel(1282, 720, 24)).toBe(32);
  });

  it('refuses frames that are too long for the level even when the area fits', () => {
    // 3000x32 is few blocks but 188 across; level 3.1 allows sqrt(3600 * 8) = 169.
    expect(spec.avcLevel(3000, 32, 24)).toBe(32);
  });

  it('allows for the bitrate', () => {
    expect(spec.avcLevel(1920, 1080, 30, 25e6)).toBe(40);
    expect(spec.avcLevel(1920, 1080, 30, 25.1e6)).toBe(41);
    expect(spec.avcLevel(1280, 720, 30, 30e6)).toBe(41);
  });

  it('writes the level in hex', () => {
    expect(spec.avcCodecString(1920, 1080, 30)).toBe('avc1.640028');
    expect(spec.avcCodecString(1920, 1080, 60)).toBe('avc1.64002A');
    expect(spec.avcCodecString(3840, 2160, 60)).toBe('avc1.640034');
    expect(spec.avcCodecString(5040, 2160, 60)).toBe('avc1.64003C');
  });
});

describe('codec candidates', () => {
  it('tries H.264 first, then the rest', () => {
    expect(spec.fallbackCodecs(out())).toEqual([
      { muxer: 'avc', codec: 'avc1.64002A' },
      { muxer: 'hevc', codec: 'hvc1.1.6.L123.B0' },
      { muxer: 'vp9', codec: 'vp09.00.41.08' },
      { muxer: 'av1', codec: 'av01.0.09M.08' },
    ]);
  });

  it('raises every level for 4K60 and for ultrawide 4K', () => {
    expect(spec.fallbackCodecs(out({ size: '2160' })).map((c) => c.codec)).toEqual(['avc1.640034', 'hvc1.1.6.L153.B0', 'vp09.00.51.08', 'av01.0.13M.08']);
    expect(spec.fallbackCodecs(out({ size: '2160', aspect: '21:9' })).map((c) => c.codec)).toEqual(['avc1.64003C', 'hvc1.1.6.L180.B0', 'vp09.00.60.08', 'av01.0.16M.08']);
  });

  it('names them for people', () => {
    expect(spec.codecLabel('avc1.64002A')).toBe('H.264 High 4.2');
    expect(spec.codecLabel('hvc1.1.6.L153.B0')).toBe('HEVC');
    expect(spec.codecLabel('av01.0.13M.08')).toBe('AV1');
  });
});

describe('describe', () => {
  it('sums up an export', () => {
    const about = spec.describe(out(), 120);
    expect(about).toMatchObject({ width: 1920, height: 1080, fps: 60, bitrate: 16e6, audioBitrate: 256e3, frames: 7200, codec: 'avc1.64002A', label: 'H.264 High 4.2' });
    // (16 Mbps + 256 kbps) / 8 for two minutes, plus a little for the container
    expect(about.estimatedBytes / 1e6).toBeCloseTo(246.3, 0);
  });

  it('copes with nothing to export', () => {
    expect(spec.describe(out({ quality: 'draft' }))).toMatchObject({ frames: 0, estimatedBytes: 0, audioBitrate: 160e3 });
  });
});

describe('clip ranges', () => {
  it('starts at the playhead, moves back to fit, or takes the whole track', () => {
    expect(spec.clipRange(180, 42, 10)).toEqual({ start: 42, end: 52 });
    expect(spec.clipRange(180, 178, 10)).toEqual({ start: 170, end: 180 });
    expect(spec.clipRange(4, 2, 10)).toEqual({ start: 0, end: 4 });
  });
});

describe('frame windows', () => {
  it('replays 4.5 s of signal and draws the last 2 before a clip', () => {
    expect(spec.frameWindow(180, 30, 42, 52)).toEqual({ totalFrames: 5400, startFrame: 1260, endFrame: 1560, encodedFrames: 300, drawFrom: 1200, stepFrom: 1125 });
  });

  it('has nothing to replay at the start of a track', () => {
    expect(spec.frameWindow(10, 30)).toEqual({ totalFrames: 300, startFrame: 0, endFrame: 300, encodedFrames: 300, drawFrom: 0, stepFrom: 0 });
    expect(spec.frameWindow(10, 30, 1, 2)).toMatchObject({ startFrame: 30, drawFrom: 0, stepFrom: 0 });
  });

  it('keeps the last part-frame of a track', () => {
    expect(spec.frameWindow(10.01, 60).totalFrames).toBe(601);
  });

  it('lands on the same frame however the time was reached', () => {
    for (const fps of [24, 25, 30, 50, 60]) {
      for (let frame = 0; frame < 4000; frame += 7) {
        const { startFrame, encodedFrames } = spec.frameWindow(1000, fps, frame / fps, frame / fps + 5);
        expect(startFrame).toBe(frame);
        expect(encodedFrames).toBe(5 * fps);
      }
    }
  });
});

describe('sync across a set', () => {
  it('joins every track to the next with no gap or overlap, and never drifts', () => {
    const lengths = [201.337, 187.0021, 243.9999, 95.5, 312.77777, 60.01];
    for (const fps of [24, 25, 30, 50, 60]) {
      for (const rate of [44100, 48000]) {
        let frame = 0;
        let sample = 0;
        for (let i = 0; i < 60; i++) {
          const { encodedFrames } = spec.frameWindow(lengths[i % lengths.length], fps);
          const { start, end } = spec.audioSpan(frame, encodedFrames, fps, rate);
          expect(start).toBe(sample);
          expect(Math.abs(start / rate - frame / fps)).toBeLessThanOrEqual(0.5 / rate + 1e-9);
          frame += encodedFrames;
          sample = end;
        }
        expect(Math.abs(sample / rate - spec.frameTimestamp(frame, fps) / 1e6)).toBeLessThan(2 / rate);
      }
    }
  });

  it('gives each track at least as much room as its sound needs', () => {
    const seconds = 201.337;
    const { encodedFrames } = spec.frameWindow(seconds, 30);
    const { start, end } = spec.audioSpan(777, encodedFrames, 30, 44100);
    expect(end - start).toBeGreaterThanOrEqual(Math.floor(seconds * 44100));
    expect(end - start - seconds * 44100).toBeLessThan(44100 / 30 + 1);
  });

  it('puts a keyframe every two seconds', () => {
    expect([0, 1, 59, 60, 120].map((f) => spec.isKeyframe(f, 30))).toEqual([true, false, false, true, true]);
  });
});

describe('audio format', () => {
  it('keeps 44.1 and 48 kHz and lifts everything else', () => {
    expect([44100, 48000, 22050, 96000, 32000].map(spec.outputSampleRate)).toEqual([44100, 48000, 48000, 48000, 48000]);
  });

  it('doubles mono and drops surround extras', () => {
    expect(spec.channelSourceMap(1, 2)).toEqual([0, 0]);
    expect(spec.channelSourceMap(2, 2)).toEqual([0, 1]);
    expect(spec.channelSourceMap(6, 2)).toEqual([0, 1]);
  });
});

describe('formatting', () => {
  it('formats clocks and sizes', () => {
    expect([0, 65.4, 3725].map(spec.formatClock)).toEqual(['0:00', '1:05', '1:02:05']);
    expect(spec.formatBytes(84_000_000)).toBe('84.0 MB');
    expect(spec.formatBytes(2_500_000_000)).toBe('2.50 GB');
  });
});
