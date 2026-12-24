/**
 * player.js: playback, and the only owner of the AudioContext. `time` is what the
 * listener is hearing right now, so the picture lines up with the sound.
 */
const FADE = 0.012;

export class Player extends EventTarget {
  constructor() {
    super();
    this.context = null;
    this.buffer = null;
    this.node = null;
    this.playing = false;
    this.position = 0;
    this.startedAt = 0;
    this.level = 0.9;
    this.token = 0;
  }

  /** Browsers only allow this after a click or key press. */
  ensureContext() {
    if (!this.context) {
      this.context = new AudioContext({ latencyHint: 'playback' });
      this.gain = this.context.createGain();
      this.gain.gain.value = this.level;
      this.gain.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    return this.context;
  }

  /** Whether sound is allowed yet. A dropped file doesn't count as permission. */
  async allowed() {
    const context = this.ensureContext();
    if (context.state !== 'running') await Promise.race([context.resume().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 400))]);
    return context.state === 'running';
  }

  async decode(arrayBuffer) {
    // An offline context decodes without needing permission to make sound.
    const context = this.context ?? new OfflineAudioContext(2, 2, 48000);
    return context.decodeAudioData(arrayBuffer);
  }

  get duration() {
    return this.buffer?.duration ?? 0;
  }

  get time() {
    if (!this.playing) return this.position;
    const { context } = this;
    const latency = context.outputLatency || context.baseLatency || 0;
    const heard = this.position + Math.max(0, context.currentTime - this.startedAt - latency);
    return Math.min(heard, this.duration);
  }

  load(buffer, { position = 0 } = {}) {
    this.halt();
    this.buffer = buffer;
    this.position = Math.min(position, buffer?.duration ?? 0);
    this.emit('change');
  }

  play() {
    if (!this.buffer || this.playing) return;
    const context = this.ensureContext();
    if (this.position >= this.duration - 0.02) this.position = 0;
    const node = context.createBufferSource();
    const envelope = context.createGain();
    node.buffer = this.buffer;
    node.connect(envelope).connect(this.gain);
    envelope.gain.setValueAtTime(0, context.currentTime);
    envelope.gain.linearRampToValueAtTime(1, context.currentTime + FADE);
    const token = ++this.token;
    node.onended = () => {
      if (token !== this.token) return;
      this.playing = false;
      this.node = null;
      this.position = this.duration;
      this.emit('ended');
      this.emit('change');
    };
    node.start(0, this.position);
    this.node = node;
    this.envelope = envelope;
    this.startedAt = context.currentTime;
    this.playing = true;
    this.emit('change');
  }

  pause() {
    if (!this.playing) return;
    this.position = this.time;
    this.halt();
    this.emit('change');
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  seek(time) {
    const resume = this.playing;
    this.halt();
    this.position = Math.max(0, Math.min(time, this.duration));
    const ended = resume && this.position >= this.duration;
    if (resume && !ended) this.play();
    this.emit('seek');
    if (ended) {
      this.emit('ended');
      this.emit('change');
    }
  }

  /** Stop the current node quietly, without a click. */
  halt() {
    this.token++;
    this.playing = false;
    const { node, envelope, context } = this;
    this.node = null;
    if (!node) return;
    const now = context.currentTime;
    envelope.gain.cancelScheduledValues(now);
    envelope.gain.setValueAtTime(envelope.gain.value, now);
    envelope.gain.linearRampToValueAtTime(0, now + FADE);
    node.stop(now + FADE + 0.005);
  }

  set volume(value) {
    this.level = Math.max(0, Math.min(1, value));
    if (this.gain) this.gain.gain.setTargetAtTime(this.level ** 1.6, this.context.currentTime, 0.02);
  }

  get volume() {
    return this.level;
  }

  /** One-shot sound outside the timeline, such as the start-up chord. */
  async chime(url, volume = 0.5, { sweep = false } = {}) {
    const context = this.ensureContext();
    const response = await fetch(url);
    if (!response.ok) return null;
    const buffer = await context.decodeAudioData(await response.arrayBuffer());
    const node = context.createBufferSource();
    const gain = context.createGain();
    gain.gain.value = volume;
    node.buffer = buffer;
    let head = node;
    if (sweep) {
      // Opens up from a muffled thud, as the old start-up did.
      const filter = context.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(165, context.currentTime);
      filter.frequency.exponentialRampToValueAtTime(5000, context.currentTime + 3.5);
      head = node.connect(filter);
    }
    head.connect(gain).connect(context.destination);
    node.start();
    return {
      stop() {
        gain.gain.setTargetAtTime(0, context.currentTime, 0.12);
        node.stop(context.currentTime + 0.8);
      },
    };
  }

  emit(name) {
    this.dispatchEvent(new Event(name));
  }
}
