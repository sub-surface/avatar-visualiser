/**
 * exporter.js: renders tracks to an MP4 with WebCodecs, using the same Session
 * and Stage as the preview, one fixed step at a time. Nothing here touches the
 * page: the caller pauses its own preview loop, shows progress and names files.
 */
import { Muxer, StreamTarget } from 'mp4-muxer';
import {
  audioBitrate, audioSpan, channelSourceMap, codecLabel, describe, dimensions, fallbackCodecs,
  frameRate, frameTimestamp, frameWindow, isKeyframe, outputSampleRate, smallerSize,
} from './spec.js';

const YIELD_MS = 40;
const PROGRESS_MS = 100;
const FILE_CHUNK = 4 * 1024 * 1024;
/** Let this much wait for a slow disk before rendering pauses. */
const FILE_BACKLOG = 128 * 1024 * 1024;
const AUDIO_BLOCK = 4096;
const CHANNELS = 2;

/* ── Small helpers ───────────────────────────────────────────────────────── */

const abortError = () => Object.assign(new Error('Export cancelled.'), { name: 'AbortError' });
const throwIfAborted = (signal) => { if (signal?.aborted) throw abortError(); };

/** Settle with `promise`, or reject as soon as the signal fires. */
function untilAborted(promise, signal) {
  if (!signal) return promise;
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const stop = () => reject(abortError());
    signal.addEventListener('abort', stop, { once: true });
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** Let the page breathe. Timers slow to a crawl in background tabs; messages don't. */
const breathe = (() => {
  let channel = null;
  const waiting = [];
  return () => new Promise((resolve) => {
    if (!channel) {
      channel = new MessageChannel();
      channel.port1.onmessage = () => waiting.shift()?.();
    }
    waiting.push(resolve);
    channel.port2.postMessage(0);
  });
})();

/** Canvas text silently uses a fallback face until the real one has loaded. */
async function loadFonts() {
  if (typeof document === 'undefined' || !document.fonts?.load) return;
  const faces = ['italic 400 54px "Playfair Display"', '400 21px "IBM Plex Mono"', '500 21px "IBM Plex Mono"', '600 21px "IBM Plex Mono"'];
  const loading = Promise.allSettled(faces.map((face) => document.fonts.load(face)));
  await Promise.race([loading, new Promise((resolve) => { setTimeout(resolve, 3000); })]);
}

/* ── Encoders ────────────────────────────────────────────────────────────── */

/**
 * A WebCodecs encoder that remembers why it failed. Without this the only
 * symptom is "cannot call 'encode' on a closed codec" some frames later.
 */
class Encoder {
  constructor(Codec, config, onChunk, name) {
    this.name = name;
    this.error = null;
    this.codec = new Codec({
      output: (chunk, meta) => {
        try { onChunk(chunk, meta); } catch (error) { this.error ??= error; }
      },
      error: (error) => { this.error ??= error; },
    });
    this.codec.configure(config);
  }

  assertWorking() {
    if (this.error || this.codec.state === 'closed') throw this.failure();
  }

  failure(cause = this.error) {
    return new Error(`The ${this.name} encoder stopped: ${this.error?.message ?? cause?.message ?? 'closed unexpectedly'}`, { cause });
  }

  encode(data, options) {
    this.assertWorking();
    try { this.codec.encode(data, options); } catch (error) { throw this.failure(error); }
  }

  /** Once more than `high` jobs are queued, wait for the queue to fall to `low`. */
  async drain(high, low, signal) {
    if (this.codec.encodeQueueSize <= high) return;
    while (this.codec.encodeQueueSize > low) {
      this.assertWorking();
      throwIfAborted(signal);
      await new Promise((resolve) => {
        // The timer is only a safety net for an encoder that dies while we wait.
        const timer = setTimeout(done, 50);
        const { codec } = this;
        function done() {
          clearTimeout(timer);
          codec.removeEventListener('dequeue', done);
          resolve();
        }
        codec.addEventListener('dequeue', done);
      });
    }
  }

  async flush(signal) {
    this.assertWorking();
    try {
      await untilAborted(this.codec.flush(), signal);
    } catch (error) {
      throw signal?.aborted ? error : this.failure(error);
    }
    this.assertWorking();
  }

  close() {
    if (this.codec.state !== 'closed') this.codec.close();
  }
}

/** Encode a moment of nothing. Some encoders claim support and then fail to start. */
async function rehearse(Codec, config, feed) {
  let chunks = 0;
  let encoder = null;
  try {
    encoder = new Encoder(Codec, config, () => { chunks++; }, 'test');
    feed(encoder);
    const patience = new Promise((resolve, reject) => { setTimeout(() => reject(new Error('timed out')), 8000); });
    await Promise.race([encoder.flush(), patience]);
    return chunks > 0;
  } catch {
    return false;
  } finally {
    encoder?.close();
  }
}

function feedBlankFrames(encoder, { width, height, framerate }) {
  const blank = new Uint8Array((width * height * 3) / 2).fill(128);
  for (let i = 0; i < 3; i++) {
    const frame = new VideoFrame(blank, { format: 'I420', codedWidth: width, codedHeight: height, timestamp: frameTimestamp(i, framerate) });
    try { encoder.encode(frame, { keyFrame: i === 0 }); } finally { frame.close(); }
  }
}

function feedSilence(encoder, { sampleRate }) {
  const sound = new AudioData({ format: 'f32-planar', sampleRate, numberOfChannels: CHANNELS, numberOfFrames: AUDIO_BLOCK, timestamp: 0, data: new Float32Array(AUDIO_BLOCK * CHANNELS) });
  try { encoder.encode(sound); } finally { sound.close(); }
}

const claims = (Codec, config) => Codec.isConfigSupported(config).then((answer) => answer.supported, () => false);

const videoChoices = new Map();

/** First codec that really encodes at this size, hardware before software. Null if none does. */
function chooseVideo(output) {
  const { width, height, fps, bitrate } = describe(output);
  const key = [width, height, fps, bitrate].join();
  if (!videoChoices.has(key)) videoChoices.set(key, findVideo(output, { width, height, framerate: fps, bitrate }));
  return videoChoices.get(key);
}

/**
 * Ways to ask for an encoder, best first. Chrome on Windows refuses hardware at
 * 60 fps above 1080p even when the chip can do it, which leaves software: half
 * the speed at 1440p, and hard on the processor. Asking for 30 gets the hardware.
 * Timing and bitrate still follow the timestamps on the frames, so it is a true 60.
 */
function waysToAsk({ framerate }) {
  const ways = [{ hardwareAcceleration: 'prefer-hardware' }, { hardwareAcceleration: 'no-preference' }];
  if (framerate > 30) ways.splice(1, 0, { hardwareAcceleration: 'prefer-hardware', framerate: 30 });
  return ways;
}

async function findVideo(output, shape) {
  for (const { muxer, codec } of fallbackCodecs(output)) {
    for (const way of waysToAsk(shape)) {
      const config = { ...shape, codec, latencyMode: 'quality', ...way };
      if (muxer === 'avc') config.avc = { format: 'avc' };
      if (muxer === 'hevc') config.hevc = { format: 'hevc' };
      if (!await claims(VideoEncoder, config)) continue;
      if (await rehearse(VideoEncoder, config, (encoder) => feedBlankFrames(encoder, config))) {
        return { muxer, codec, hardware: way.hardwareAcceleration === 'prefer-hardware', config };
      }
    }
  }
  return null;
}

/** "3840x2160 at 60 fps doesn't work, but these would." Only suggests what has been checked. */
async function explainUnsupported(output) {
  const [width, height] = dimensions(output);
  const fps = frameRate(output);
  const size = smallerSize(output.size);
  const ideas = [];
  if (size && await chooseVideo({ ...output, size })) ideas.push(size);
  if (fps > 30 && await chooseVideo({ ...output, fps: '30' })) ideas.push('30 fps');
  if (!ideas.length && size && fps > 30 && await chooseVideo({ ...output, size, fps: '30' })) ideas.push(`${size} at 30 fps`);
  const advice = ideas.length ? `Try ${ideas.join(' or ')}.` : 'Try a smaller size, or a current version of Chrome or Edge.';
  return `This browser can't encode ${width}x${height} at ${fps} fps. ${advice}`;
}

/**
 * Can this browser export these settings? Answers are cached, so it is cheap to
 * ask again whenever a setting changes.
 * @returns {Promise<{supported:boolean, codec:string|null, label?:string, hardware:boolean, reason?:string}>}
 */
export async function probe(output) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    return { supported: false, codec: null, hardware: false, reason: 'This browser can\'t export video. Use a current version of Chrome or Edge.' };
  }
  const choice = await chooseVideo(output);
  if (!choice) return { supported: false, codec: null, hardware: false, reason: await explainUnsupported(output) };
  return { supported: true, codec: choice.codec, label: codecLabel(choice.codec), hardware: choice.hardware };
}

/** AAC at the best bitrate on offer (Windows stops at 192k), else Opus, else null. */
async function chooseAudio(output, sourceRate) {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') return null;
  const wanted = audioBitrate(output);
  const sampleRate = outputSampleRate(sourceRate);
  const choices = [wanted, 192e3, 160e3, 128e3]
    .filter((bits, i, all) => bits <= wanted && all.indexOf(bits) === i)
    .map((bitrate) => ({ muxer: 'aac', codec: 'mp4a.40.2', sampleRate, bitrate }));
  choices.push({ muxer: 'opus', codec: 'opus', sampleRate: 48000, bitrate: wanted });
  for (const { muxer, codec, sampleRate: rate, bitrate } of choices) {
    const config = { codec, sampleRate: rate, numberOfChannels: CHANNELS, bitrate };
    if (!await claims(AudioEncoder, config)) continue;
    if (await rehearse(AudioEncoder, config, (encoder) => feedSilence(encoder, config))) return { muxer, config };
  }
  return null;
}

/* ── Where the bytes go ──────────────────────────────────────────────────── */

/** Writes to disk strictly in order, and remembers the first failure. */
class FileSink {
  constructor(writable) {
    this.writable = writable;
    this.chain = Promise.resolve();
    this.error = null;
    this.bytes = 0;
    this.pending = 0;
  }

  write(data, position) {
    this.bytes = Math.max(this.bytes, position + data.byteLength);
    this.pending += data.byteLength;
    this.chain = this.chain.then(async () => {
      if (!this.error) await this.writable.write({ type: 'write', data, position });
    }).catch((error) => { this.error ??= error; }).finally(() => { this.pending -= data.byteLength; });
  }

  async settle() {
    await this.chain;
    if (this.error) throw new Error(`Couldn't write the file: ${this.error.message}`, { cause: this.error });
  }

  async finish() {
    await this.settle();
    await this.writable.close();
    return null;
  }

  async abort() {
    this.error ??= abortError(); // skips whatever is still queued
    await this.chain;
    await this.writable.abort().catch(() => {});
  }
}

/** Collects the file as fixed-size pages, for browsers with no save dialog. */
class MemorySink {
  constructor() {
    this.pages = [];
    this.bytes = 0;
    this.pending = 0;
    this.error = null;
  }

  write(data, position) {
    // The muxer never lets a write cross a chunk boundary, so one page is enough.
    const page = Math.floor(position / FILE_CHUNK);
    this.bytes = Math.max(this.bytes, position + data.byteLength);
    if (data.byteLength === FILE_CHUNK) {
      this.pages[page] = data;
      return;
    }
    this.pages[page] ??= new Uint8Array(FILE_CHUNK);
    this.pages[page].set(data, position - page * FILE_CHUNK);
  }

  async settle() {}

  async finish() {
    const parts = Array.from(this.pages, (page, i) => (page ?? new Uint8Array(FILE_CHUNK)).subarray(0, Math.min(FILE_CHUNK, this.bytes - i * FILE_CHUNK)));
    this.pages = [];
    return new Blob(parts, { type: 'video/mp4' });
  }

  async abort() { this.pages = []; }
}

async function openSink(destination) {
  if (!destination) return new MemorySink();
  try {
    return new FileSink(await destination.createWritable());
  } catch (error) {
    throw new Error(`The browser wouldn't open that file for writing: ${error.message}`, { cause: error });
  }
}

/* ── Sound ───────────────────────────────────────────────────────────────── */

/**
 * Feeds the audio encoder one unbroken run of samples for the whole file.
 * Encoders count samples and ignore gaps in timestamps, so tracks are lined up
 * with their pictures by padding with silence, never by jumping ahead.
 */
class Soundtrack {
  constructor(encoder, sampleRate) {
    this.encoder = encoder;
    this.sampleRate = sampleRate;
    this.position = 0;
    this.block = new Float32Array(AUDIO_BLOCK * CHANNELS);
    this.load(null);
  }

  /** From here on, output sample `this.position` is sample `offset` of `channels`. */
  load(channels, offset = 0) {
    this.channels = channels;
    this.shift = offset - this.position;
  }

  /** Encode up to output sample `end`. Whole blocks only, unless `all`. */
  async fill(end, signal, all = false) {
    while (this.position < end && (all || end - this.position >= AUDIO_BLOCK)) {
      await this.encoder.drain(24, 12, signal);
      this.encodeBlock(Math.min(AUDIO_BLOCK, end - this.position));
    }
  }

  encodeBlock(length) {
    const planar = this.block.subarray(0, length * CHANNELS).fill(0);
    const from = this.position + this.shift;
    this.channels?.forEach((samples, c) => planar.set(samples.subarray(from, from + length), c * length));
    const sound = new AudioData({
      format: 'f32-planar',
      sampleRate: this.sampleRate,
      numberOfChannels: CHANNELS,
      numberOfFrames: length,
      timestamp: Math.round((this.position / this.sampleRate) * 1e6),
      data: planar,
    });
    try { this.encoder.encode(sound); } finally { sound.close(); }
    this.position += length;
  }
}

/** The part of a buffer one item plays, as stereo at `sampleRate`: `{ channels, offset }`. */
async function soundFor(buffer, { startFrame, encodedFrames }, fps, sampleRate) {
  const { start } = audioSpan(startFrame, encodedFrames, fps, sampleRate);
  if (buffer.sampleRate === sampleRate) {
    return { channels: channelSourceMap(buffer.numberOfChannels, CHANNELS).map((c) => buffer.getChannelData(c)), offset: start };
  }
  const length = Math.max(1, Math.ceil((encodedFrames * sampleRate) / fps));
  const context = new OfflineAudioContext(CHANNELS, length, sampleRate);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  source.start(0, startFrame / fps);
  const resampled = await context.startRendering();
  return { channels: [resampled.getChannelData(0), resampled.getChannelData(1)], offset: 0 };
}

/* ── Items ───────────────────────────────────────────────────────────────── */

const nameOf = (item, index) => item.track?.title || `Track ${index + 1}`;

async function loadBuffer(item, index) {
  let buffer;
  try {
    buffer = await (typeof item.buffer === 'function' ? item.buffer() : item.buffer);
  } catch (error) {
    throw new Error(`Couldn't load the audio for "${nameOf(item, index)}": ${error?.message ?? error}`, { cause: error });
  }
  if (!buffer?.length) throw new Error(`"${nameOf(item, index)}" has no audio to render.`);
  return buffer;
}

const windowOf = ({ range }, duration, fps) => frameWindow(duration, fps, range?.start ?? 0, range?.end ?? duration);

/** Frame counts before anything is decoded. `exact` when none of them is a guess. */
function estimateFrames(items, fps) {
  let exact = true;
  const counts = items.map((item) => {
    if (typeof item.buffer !== 'function' && item.buffer?.duration) return windowOf(item, item.buffer.duration, fps).encodedFrames;
    exact = false;
    return windowOf(item, item.track?.duration || item.range?.end || 0, fps).encodedFrames;
  });
  return { counts, exact };
}

/** Reports about ten times a second, with a speed that follows recent frames. */
class Progress {
  constructor(callback, counts) {
    this.callback = callback;
    this.counts = counts;
    this.stage = 'preparing';
    this.item = 0;
    this.done = 0;
    this.fps = 0;
    this.sentAt = -Infinity;
    this.mark = null;
  }

  enter(stage, item = this.item) {
    this.stage = stage;
    this.item = item;
    this.mark = null;
    this.send(performance.now());
  }

  tick(done) {
    this.done = done;
    const now = performance.now();
    if (now - this.sentAt < PROGRESS_MS) return;
    this.measure(now);
    this.send(now);
  }

  measure(now) {
    if (this.mark && this.done > this.mark.done) {
      const seconds = (now - this.mark.at) / 1000;
      const speed = (this.done - this.mark.done) / seconds;
      const blend = this.fps ? 1 - Math.exp(-seconds / 3) : 1;
      this.fps += (speed - this.fps) * blend;
    }
    this.mark = { at: now, done: this.done };
  }

  send(now) {
    this.sentAt = now;
    const total = Math.max(this.done, this.counts.reduce((sum, n) => sum + n, 0));
    this.callback?.({
      done: this.done, total, item: this.item, items: this.counts.length, stage: this.stage,
      fps: this.fps, eta: this.fps > 0 ? (total - this.done) / this.fps : null,
    });
  }
}

/* ── Pictures ────────────────────────────────────────────────────────────── */

/** Borrow the stage at another size. Returns the function that hands it back. */
function borrowStage(stage, session, width, height) {
  const before = { width: stage.width, height: stage.height, meta: stage.meta, analysis: stage.analysis };
  stage.setSize(width, height);
  const giveBack = () => {
    stage.setTrack(before.meta, before.analysis);
    stage.setSize(before.width, before.height);
    session.reset();
  };
  const gl = stage.renderer.getContext();
  if (gl.drawingBufferWidth === width && gl.drawingBufferHeight === height) return giveBack;
  giveBack();
  throw new Error(`This graphics card can't draw ${width}x${height}. Try a smaller size.`);
}

function assertContext(stage) {
  if (stage.renderer.getContext().isContextLost()) {
    throw new Error('The graphics card was reset part-way through. Close other heavy tabs and try again.');
  }
}

/** Pose frame `index` of a track and, if `draw`, put it on the canvas. */
function renderFrame({ stage, session, titles, project, track, buffer, set, position, width, height }, index, draw) {
  const fps = frameRate(project.output);
  const time = index / fps;
  // A resize during an export would change the picture, so insist on ours.
  stage.setSize(width, height);
  session.step(project, track, { time, dt: 1 / fps, buffer });
  if (!draw) return;
  const { output } = project;
  const texture = titles?.update({
    output, track, set, index: position, state: session.state, time, duration: buffer?.duration ?? 0, width, height,
  }) ?? null;
  stage.draw({ frameIndex: index, titles: texture, titlesInSignal: output.titlesInSignal });
}

function begin({ stage, session, track }) {
  session.reset();
  stage.setTrack(track, track?.analysis ?? null);
}

/* ── Export ──────────────────────────────────────────────────────────────── */

function createMuxer(sink, about, video, audio, exactFrames) {
  // With the length known, leave room for the index at the front so the file
  // starts playing before it has finished downloading.
  const seconds = (exactFrames ?? 0) / about.fps;
  const fastStart = exactFrames ? {
    expectedVideoChunks: exactFrames + 16,
    ...(audio && { expectedAudioChunks: Math.ceil((seconds * audio.config.sampleRate) / 960) + 64 }),
  } : false;
  return new Muxer({
    target: new StreamTarget({ chunked: true, chunkSize: FILE_CHUNK, onData: (data, position) => sink.write(data, position) }),
    video: { codec: video.muxer, width: about.width, height: about.height },
    ...(audio && { audio: { codec: audio.muxer, sampleRate: audio.config.sampleRate, numberOfChannels: CHANNELS } }),
    fastStart,
  });
}

/**
 * Render every frame of one item and feed the encoders.
 * `firstFrame` is where the item starts in the file, in frames.
 */
async function renderItem(job, item, scene, window, firstFrame) {
  const { stage, video, sound, sink, progress, fps, signal, onFrame, onItem } = job;
  begin(scene);
  // The caller may dress the stage for this track, with its cover for instance.
  await untilAborted(onItem?.(item, scene.position), signal);
  let breathedAt = performance.now();
  for (let index = window.stepFrom; index < window.endFrame; index++) {
    throwIfAborted(signal);
    await video.drain(8, 4, signal);
    if (sink.error || sink.pending > FILE_BACKLOG) await untilAborted(sink.settle(), signal);

    renderFrame(scene, index, index >= window.drawFrom);
    const outputFrame = firstFrame + index - window.startFrame;
    if (index >= window.startFrame) {
      // The canvas is only readable until this task ends, so nothing may be awaited here.
      const timestamp = frameTimestamp(outputFrame, fps);
      const frame = new VideoFrame(stage.canvas, { timestamp, duration: frameTimestamp(outputFrame + 1, fps) - timestamp, alpha: 'discard' });
      try {
        video.encode(frame, { keyFrame: index === window.startFrame || isKeyframe(outputFrame, fps) });
      } finally {
        frame.close();
      }
      onFrame?.({ item: scene.position, frameIndex: index, outputFrame, time: index / fps });
      await sound?.fill(audioSpan(0, outputFrame + 1, fps, sound.sampleRate).end, signal);
    }

    if (performance.now() - breathedAt >= YIELD_MS) {
      progress.tick(Math.max(firstFrame, outputFrame + 1));
      await breathe();
      assertContext(stage);
      breathedAt = performance.now();
    }
  }
  const end = firstFrame + window.encodedFrames;
  await sound?.fill(audioSpan(0, end, fps, sound.sampleRate).end, signal, true);
  progress.tick(end);
}

/**
 * Render one track, a clip of one, or a continuous set to MP4.
 *
 * The stage is busy until this settles: don't step or draw it meanwhile.
 *
 * @param {object} args
 * @param {object} args.project an immutable snapshot
 * @param {{track:object, buffer:AudioBuffer|(() => Promise<AudioBuffer>), range?:{start:number,end:number}}[]} args.items
 * @param {FileSystemFileHandle|null} [args.destination] null collects the file in memory and returns a Blob
 * @param {(p:{done:number, total:number, item:number, items:number, stage:'preparing'|'rendering'|'audio'|'finishing', fps:number, eta:number|null}) => void} [args.onProgress]
 *   `done` and `total` are frames, `item` counts from 0, `eta` is in seconds
 * @param {AbortSignal} [args.signal]
 * @param {(f:{item:number, frameIndex:number, outputFrame:number, time:number}) => void} [args.onFrame]
 *   called while the frame is still on the canvas
 * @param {(item:object, index:number) => (void|Promise<void>)} [args.onItem]
 *   awaited before each item's first frame, once `stage.setTrack` has been called
 * @returns {Promise<{bytes:number, seconds:number, mediaSeconds:number, codec:string, hardware:boolean, audio:{codec:string, bitrate:number, sampleRate:number}|null, blob:Blob|null}>}
 *   `audio` is null when the browser could encode no sound at all
 */
export async function exportVideo({ stage, session, titles, project, items, destination = null, onProgress, signal, onFrame, onItem }) {
  if (!items?.length) throw new Error('There is nothing to export yet.');
  const startedAt = performance.now();
  const { output } = project;
  const about = describe(output);
  const { width, height, fps } = about;
  const { counts, exact } = estimateFrames(items, fps);
  const progress = new Progress(onProgress, counts);
  let giveBack = null;
  let wakeLock = null;
  let sink = null;
  let video = null;
  let voice = null;
  let finished = false;

  try {
    throwIfAborted(signal);
    progress.enter('preparing');
    wakeLock = await navigator.wakeLock?.request('screen').catch(() => null);
    const support = await untilAborted(probe(output), signal);
    if (!support.supported) throw new Error(support.reason);
    const choice = await chooseVideo(output);
    await untilAborted(loadFonts(), signal);

    let upcoming = loadBuffer(items[0], 0);
    const first = await untilAborted(upcoming, signal);
    const audio = await untilAborted(chooseAudio(output, first.sampleRate), signal);

    sink = await openSink(destination);
    const muxer = createMuxer(sink, about, choice, audio, exact ? counts.reduce((sum, n) => sum + n, 0) : null);
    video = new Encoder(VideoEncoder, choice.config, (chunk, meta) => muxer.addVideoChunk(chunk, meta), 'video');
    voice = audio && new Encoder(AudioEncoder, audio.config, (chunk, meta) => muxer.addAudioChunk(chunk, meta), 'audio');
    const sound = voice && new Soundtrack(voice, audio.config.sampleRate);
    giveBack = borrowStage(stage, session, width, height);

    const job = { stage, video, sound, sink, progress, fps, signal, onFrame, onItem };
    const set = items.length > 1 ? items.map((item) => item.track) : [];
    let firstFrame = 0;
    for (let i = 0; i < items.length; i++) {
      progress.enter('preparing', i);
      const buffer = await untilAborted(upcoming, signal);
      // Fetch the next one while this one renders. A failure waits its turn.
      upcoming = i + 1 < items.length ? loadBuffer(items[i + 1], i + 1) : null;
      upcoming?.catch(() => {});
      const window = windowOf(items[i], buffer.duration, fps);
      counts[i] = window.encodedFrames;
      if (sound) {
        progress.enter('audio');
        const { channels, offset } = await untilAborted(soundFor(buffer, window, fps, sound.sampleRate), signal);
        sound.load(channels, offset);
      }
      progress.enter('rendering');
      const scene = { stage, session, titles, project, track: items[i].track, buffer, set, position: i, width, height };
      await renderItem(job, items[i], scene, window, firstFrame);
      sound?.load(null);
      firstFrame += window.encodedFrames;
    }
    if (!firstFrame) throw new Error('That range is empty. Choose a longer one.');

    progress.enter('finishing');
    await video.flush(signal);
    await voice?.flush(signal);
    muxer.finalize();
    const blob = await untilAborted(sink.finish(), signal);
    finished = true;
    return {
      bytes: sink.bytes,
      seconds: (performance.now() - startedAt) / 1000,
      mediaSeconds: firstFrame / fps,
      codec: choice.codec,
      hardware: choice.hardware,
      audio: audio && { codec: audio.config.codec, bitrate: audio.config.bitrate, sampleRate: audio.config.sampleRate },
      blob,
    };
  } finally {
    video?.close();
    voice?.close();
    if (!finished) await sink?.abort();
    giveBack?.();
    await wakeLock?.release().catch(() => {});
  }
}

/**
 * One frame as a PNG, exactly as an export would show it, at `scale` times the
 * export size.
 */
export async function saveStill({ stage, session, titles, project, track, buffer, time, scale = 1 }) {
  const { output } = project;
  const fps = frameRate(output);
  const [width, height] = dimensions(output).map((side) => Math.max(2, Math.round(side * scale)));
  await loadFonts();
  const giveBack = borrowStage(stage, session, width, height);
  try {
    const wanted = Math.max(0, Math.round(time * fps));
    const index = buffer ? Math.min(wanted, frameWindow(buffer.duration, fps).totalFrames - 1) : wanted;
    const { drawFrom, stepFrom } = frameWindow(Infinity, fps, index / fps, index / fps);
    const scene = { stage, session, titles, project, track, buffer, set: [], position: 0, width, height };
    let breathedAt = performance.now();
    begin(scene);
    for (let i = stepFrom; i < index; i++) {
      renderFrame(scene, i, i >= drawFrom);
      if (performance.now() - breathedAt < YIELD_MS) continue;
      await breathe();
      breathedAt = performance.now();
    }
    renderFrame(scene, index, true);
    assertContext(stage);
    // Same task as the draw: the canvas is wiped once the browser composites it.
    const blob = await new Promise((resolve) => { stage.canvas.toBlob(resolve, 'image/png'); });
    if (!blob) throw new Error('The still could not be saved. Try a smaller size.');
    return blob;
  } finally {
    giveBack();
  }
}
