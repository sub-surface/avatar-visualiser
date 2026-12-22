/**
 * live.js: visuals from a microphone, line input, or another tab's sound.
 * Hands the same stereo PCM window to the analyser that a decoded file would.
 */
import { FFT_SIZE } from '../core/signal.js';

const explain = (error, kind) => {
  if (error?.name === 'NotAllowedError') return kind === 'tab' ? 'Sharing was cancelled.' : 'Microphone access was refused.';
  if (error?.name === 'NotFoundError') return 'No audio input was found.';
  return error?.message || 'That input could not be opened.';
};

export class LiveInput {
  constructor(player) {
    this.player = player;
    this.pcm = [new Float32Array(FFT_SIZE), new Float32Array(FFT_SIZE)];
    this.stream = null;
    this.kind = null;
    this.onend = null;
    this.token = 0;
  }

  get active() {
    return Boolean(this.stream);
  }

  get sampleRate() {
    return this.player.context?.sampleRate ?? 48000;
  }

  /** Every browser can share a screen, but only some include the sound. Those know this setting. */
  static get tabSupported() {
    const devices = navigator.mediaDevices;
    return Boolean(devices?.getDisplayMedia && devices.getSupportedConstraints?.().suppressLocalAudioPlayback);
  }

  /**
   * @param {'mic'|'tab'} kind
   * @returns {Promise<boolean>} false if something else was started or stopped meanwhile
   */
  async start(kind) {
    this.stop();
    const { token } = this;
    const devices = navigator.mediaDevices;
    if (!devices) throw new Error('Live input needs a secure (https) page.');
    let stream;
    try {
      // Voice processing would flatten music.
      const raw = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
      stream = kind === 'tab'
        ? await devices.getDisplayMedia({ video: true, audio: { ...raw, suppressLocalAudioPlayback: false }, preferCurrentTab: false, selfBrowserSurface: 'include', systemAudio: 'include' })
        : await devices.getUserMedia({ audio: { ...raw, channelCount: 2 } });
    } catch (error) {
      if (token !== this.token) return false;
      throw new Error(explain(error, kind));
    }
    if (token !== this.token) {
      for (const track of stream.getTracks()) track.stop();
      return false;
    }
    const audio = stream.getAudioTracks();
    if (!audio.length) {
      for (const track of stream.getTracks()) track.stop();
      throw new Error('No sound was shared. Choose a tab and tick “share tab audio”.');
    }
    const context = this.player.ensureContext();
    const source = context.createMediaStreamSource(new MediaStream(audio));
    const splitter = context.createChannelSplitter(2);
    const stereo = (audio[0].getSettings?.().channelCount ?? 2) > 1;
    this.analysers = [0, 1].map((channel) => {
      const node = context.createAnalyser();
      node.fftSize = FFT_SIZE;
      node.smoothingTimeConstant = 0;
      splitter.connect(node, stereo ? channel : 0);
      return node;
    });
    source.connect(splitter);
    this.source = source;
    this.stream = stream;
    this.kind = kind;
    this.startedAt = context.currentTime;
    audio[0].addEventListener('ended', () => {
      if (this.stream !== stream) return;
      this.stop();
      this.onend?.();
    });
    return true;
  }

  get time() {
    return this.player.context ? this.player.context.currentTime - this.startedAt : 0;
  }

  read() {
    if (!this.analysers) return this.pcm;
    this.analysers[0].getFloatTimeDomainData(this.pcm[0]);
    this.analysers[1].getFloatTimeDomainData(this.pcm[1]);
    return this.pcm;
  }

  stop() {
    this.token++;
    this.source?.disconnect();
    for (const track of this.stream?.getTracks() ?? []) track.stop();
    this.stream = this.source = this.analysers = this.kind = null;
  }
}
