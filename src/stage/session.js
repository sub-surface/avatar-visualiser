/**
 * session.js: the one clock everything runs on. Give it a time; it analyses the
 * audio there, resolves the timeline and poses the stage. Preview, scrubbing and
 * export differ only in who supplies the time.
 */
import { SignalAnalyzer } from '../core/signal.js';
import { createState, resolveScene } from '../core/timeline.js';
import { lerp } from '../core/dsp.js';

const mixHex = (a, b, t) => {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  let out = 0;
  for (const s of [16, 8, 0]) out |= Math.round(lerp((pa >> s) & 255, (pb >> s) & 255, t)) << s;
  return `#${out.toString(16).padStart(6, '0')}`;
};

export class Session {
  constructor(stage) {
    this.stage = stage;
    this.analyzer = new SignalAnalyzer();
    this.state = createState();
    this.frame = this.analyzer.frame;
  }

  reset() {
    this.analyzer.reset();
    this.stage.reset();
  }

  /**
   * @param {object} project
   * @param {object|null} track  the playing track (null when live or idle)
   * @param {{time:number, dt:number, buffer?:AudioBuffer|null, pcm?:[Float32Array,Float32Array], sampleRate?:number, sceneId?:string}} at
   *   `sceneId` pins one scene, ignoring the timeline.
   */
  step(project, track, { time, dt, buffer = null, pcm = null, sampleRate, sceneId }) {
    const options = {
      dt, time, signal: project.signal,
      sampleRate: buffer?.sampleRate ?? sampleRate ?? 44100,
      bpm: track?.bpm ?? 120,
      beatOffset: track?.offset ?? 0,
      progress: buffer ? Math.min(1, time / buffer.duration) : 0,
    };
    if (buffer) {
      const left = buffer.getChannelData(0);
      const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
      this.frame = this.analyzer.stepBuffer(left, right, time * buffer.sampleRate, options);
    } else {
      const [left, right] = pcm ?? SILENCE;
      this.frame = this.analyzer.step(left, right, options);
    }
    const state = resolveScene({
      scenes: project.scenes,
      clips: sceneId || !track ? NONE : track.clips,
      fallbackId: sceneId ?? project.sceneId,
      time,
      frame: this.frame,
      splice: Boolean(buffer && track && project.output.tracklist && project.tracks.length > 1 && project.tracks[0].id !== track.id),
    }, this.state);
    // "Breathe": ink and peak trade places over a bar.
    state.inkNow = state.ink;
    state.peakNow = state.peak;
    if (state.cycle > 0) {
      const t = (0.5 - 0.5 * Math.cos((this.frame.beat * Math.PI) / 2)) * state.cycle;
      state.inkNow = mixHex(state.ink, state.peak, t);
      state.peakNow = mixHex(state.peak, state.ink, t);
    }
    this.stage.step(state, this.frame);
    return state;
  }
}

const NONE = Object.freeze([]);
const SILENCE = [new Float32Array(2048), new Float32Array(2048)];
