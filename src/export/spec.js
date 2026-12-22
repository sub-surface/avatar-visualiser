/**
 * spec.js: export arithmetic. Sizes, bitrates, codec strings, frame ranges and
 * where each track's sound sits in a set. No DOM, no three.js, no codecs.
 */

const ASPECTS = { '16:9': [16, 9], '9:16': [9, 16], '1:1': [1, 1], '4:5': [4, 5], '4:3': [4, 3], '21:9': [21, 9] };
const SIZES = [480, 720, 1080, 1440, 2160];

/** Rows on stage reach ~4.2 s back, so the signal is replayed for this long before a clip. */
export const SIGNAL_PREROLL = 4.5;
/** The last part of that is drawn too, so trails and held frames have settled. */
export const DRAWN_PREROLL = 2;

const KEYFRAME_SECONDS = 2;
const EPSILON = 1e-6;
const even = (n) => Math.max(2, Math.round(n / 2) * 2);

/** `output.size` is the short side. Both sides come out even, as video needs. */
export function dimensions({ aspect = '16:9', size = '1080' } = {}) {
  const [across, down] = ASPECTS[aspect] ?? ASPECTS['16:9'];
  const unit = (Number(size) || 1080) / Math.min(across, down);
  return [even(across * unit), even(down * unit)];
}

/** The next size down, or null at the smallest. */
export function smallerSize(size) {
  return String(SIZES[SIZES.indexOf(Number(size)) - 1] ?? '') || null;
}

export const frameRate = ({ fps } = {}) => Number(fps) || 60;

/* ── Bitrate ─────────────────────────────────────────────────────────────── */

/** Bits per second at 1080p60. Fine moving lines are hard to compress, so these run high. */
const BITRATE_1080P60 = { draft: 5e6, high: 16e6, master: 40e6 };
const RATE_1080P60 = 1920 * 1080 * 60;

/** Small or slow video needs more bits per pixel, hence the power below 1. */
export function bitrate(output = {}) {
  const [width, height] = dimensions(output);
  const load = (width * height * frameRate(output)) / RATE_1080P60;
  const base = BITRATE_1080P60[output.quality] ?? BITRATE_1080P60.high;
  return Math.round((base * load ** 0.8) / 1e5) * 1e5;
}

export const audioBitrate = ({ quality } = {}) => (quality === 'draft' ? 160e3 : 256e3);

/* ── Codecs ──────────────────────────────────────────────────────────────── */

/**
 * ITU-T H.264 table A-1: level_idc, macroblocks per second, macroblocks per
 * frame, kbit/s for Main (High profile allows 1.25 times as much).
 */
const AVC_LEVELS = [
  [30, 40500, 1620, 10000],
  [31, 108000, 3600, 14000],
  [32, 216000, 5120, 20000],
  [40, 245760, 8192, 20000],
  [41, 245760, 8192, 50000],
  [42, 522240, 8704, 50000],
  [50, 589824, 22080, 135000],
  [51, 983040, 36864, 240000],
  [52, 2073600, 36864, 240000],
  [60, 4177920, 139264, 240000],
  [61, 8355840, 139264, 480000],
  [62, 16711680, 139264, 800000],
];

/** Lowest level_idc (42 means 4.2) that allows this size, speed and bitrate in High profile. */
export function avcLevel(width, height, fps, bitsPerSecond = 0) {
  const across = Math.ceil(width / 16);
  const down = Math.ceil(height / 16);
  const blocks = across * down;
  const fits = ([, perSecond, perFrame, kbps]) => blocks <= perFrame
    && blocks * fps <= perSecond
    && Math.max(across, down) ** 2 <= perFrame * 8
    && bitsPerSecond <= kbps * 1250;
  return (AVC_LEVELS.find(fits) ?? AVC_LEVELS.at(-1))[0];
}

export function avcCodecString(width, height, fps, bitsPerSecond = 0) {
  return `avc1.6400${avcLevel(width, height, fps, bitsPerSecond).toString(16).padStart(2, '0').toUpperCase()}`;
}

/**
 * HEVC, VP9 and AV1 levels line up closely enough to share a table. Limits are
 * the tightest of the three: pixels per frame, pixels per second, then each name.
 */
const MODERN_LEVELS = [
  [983040, 31950720, 93, '31', '05'],
  [2228224, 66846720, 120, '40', '08'],
  [2228224, 133693440, 123, '41', '09'],
  [8912896, 267386880, 150, '50', '12'],
  [8912896, 534773760, 153, '51', '13'],
  [8912896, 1069547520, 156, '52', '14'],
  [35651584, 1069547520, 180, '60', '16'],
  [35651584, 2139095040, 183, '61', '17'],
  [35651584, 4278190080, 186, '62', '18'],
];

/** Video codecs worth trying, best supported by players first. `muxer` is mp4-muxer's name for it. */
export function fallbackCodecs(output = {}) {
  const [width, height] = dimensions(output);
  const fps = frameRate(output);
  const pixels = width * height;
  const [, , hevc, vp9, av1] = MODERN_LEVELS.find(([size, rate]) => pixels <= size && pixels * fps <= rate) ?? MODERN_LEVELS.at(-1);
  return [
    { muxer: 'avc', codec: avcCodecString(width, height, fps, bitrate(output)) },
    { muxer: 'hevc', codec: `hvc1.1.6.L${hevc}.B0` },
    { muxer: 'vp9', codec: `vp09.00.${vp9}.08` },
    { muxer: 'av1', codec: `av01.0.${av1}M.08` },
  ];
}

const FAMILIES = { avc1: 'H.264', hvc1: 'HEVC', vp09: 'VP9', av01: 'AV1' };

/** 'avc1.64002A' reads as 'H.264 High 4.2'; the others by family name. */
export function codecLabel(codec) {
  const family = FAMILIES[codec.slice(0, 4)] ?? codec;
  if (family !== 'H.264') return family;
  const level = parseInt(codec.slice(-2), 16);
  return `H.264 High ${Math.floor(level / 10)}.${level % 10}`;
}

/** Everything the export panel shows, before a single frame is drawn. */
export function describe(output = {}, seconds = 0) {
  const [width, height] = dimensions(output);
  const fps = frameRate(output);
  const video = bitrate(output);
  const audio = audioBitrate(output);
  const length = Math.max(0, Number(seconds) || 0);
  const codec = avcCodecString(width, height, fps, video);
  return {
    width,
    height,
    fps,
    bitrate: video,
    audioBitrate: audio,
    frames: frameWindow(length, fps).totalFrames,
    estimatedBytes: Math.round(((video + audio) / 8) * length * 1.01),
    codec,
    label: codecLabel(codec),
  };
}

/* ── Time ────────────────────────────────────────────────────────────────── */

/** `length` seconds from the playhead, moved back if needed so it fits inside the track. */
export function clipRange(duration, playhead = 0, length = 10) {
  const total = Math.max(0, Number(duration) || 0);
  const span = Math.min(total, Math.max(0.5, Number(length) || 10));
  const start = Math.min(Math.max(0, Number(playhead) || 0), Math.max(0, total - span));
  return { start, end: start + span };
}

/**
 * Frames to render for a range. Numbers count from the start of the track, so
 * frame n is always the picture at n / fps whether it is part of a clip or not.
 *
 *   stepFrom … drawFrom … startFrame … endFrame
 *   signal     drawn too   encoded
 */
export function frameWindow(duration, fps, startTime = 0, endTime = duration) {
  const totalFrames = Math.max(0, Math.ceil(duration * fps - EPSILON));
  const startFrame = Math.min(totalFrames, Math.max(0, Math.floor(startTime * fps + EPSILON)));
  const endFrame = Math.max(startFrame, Math.min(totalFrames, Math.ceil(endTime * fps - EPSILON)));
  return {
    totalFrames,
    startFrame,
    endFrame,
    encodedFrames: endFrame - startFrame,
    drawFrom: Math.max(0, startFrame - Math.round(DRAWN_PREROLL * fps)),
    stepFrom: Math.max(0, startFrame - Math.round(SIGNAL_PREROLL * fps)),
  };
}

export const frameTimestamp = (frame, fps) => Math.round((frame * 1e6) / fps);
export const isKeyframe = (frame, fps) => frame % (fps * KEYFRAME_SECONDS) === 0;

/**
 * Samples that play under `frames` frames starting at `firstFrame`. Both ends
 * are rounded from the start of the file, so spans meet exactly and a set of any
 * length stays within half a sample of its pictures.
 */
export function audioSpan(firstFrame, frames, fps, sampleRate) {
  const at = (frame) => Math.round((frame * sampleRate) / fps);
  return { start: at(firstFrame), end: at(firstFrame + frames) };
}

/** AAC encoders only promise 44.1 and 48 kHz; anything else goes up to 48. */
export const outputSampleRate = (sampleRate) => (sampleRate === 44100 ? 44100 : 48000);

/** Which source channel feeds each output channel: mono is doubled, extras dropped. */
export function channelSourceMap(sourceChannels, targetChannels) {
  const last = Math.max(0, sourceChannels - 1);
  return Array.from({ length: targetChannels }, (_, channel) => Math.min(channel, last));
}

/* ── Words ───────────────────────────────────────────────────────────────── */

export function formatClock(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function formatBytes(bytes) {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  return `${(bytes / 1e6).toFixed(1)} MB`;
}
