/**
 * demo.js: a short track written in code, so there is something to look at before
 * anyone has opened a file. Slow pads over a fast break, 168 bpm, about a minute.
 */
import { createRandom } from '../core/dsp.js';

const BPM = 168;
const STEP = 60 / BPM / 4;
const BAR = STEP * 16;
const BARS = 40;
const RATE = 44100;
/** Arrangement in bars. */
const PART = { drums: [8, 24, 28, 38], bass: [6, 24, 28, 38], keys: [2, 38], pads: [0, 39], hats: [4, 24, 27, 38] };
const CHORDS = [[41, 60, 63, 67, 70], [37, 56, 60, 63, 68], [44, 58, 63, 67, 72], [39, 58, 62, 65, 70]];

export const DEMO = Object.freeze({ title: 'Loading Screen', artist: 'avatar', genre: 'demo', bpm: BPM, offset: 0 });

const hz = (note) => 440 * 2 ** ((note - 69) / 12);
const within = (bar, spans) => {
  for (let i = 0; i < spans.length; i += 2) if (bar >= spans[i] && bar < spans[i + 1]) return true;
  return false;
};

function buffer(context, seconds, channels, fill) {
  const b = context.createBuffer(channels, Math.ceil(seconds * RATE), RATE);
  for (let c = 0; c < channels; c++) {
    const data = b.getChannelData(c);
    for (let i = 0; i < data.length; i++) data[i] = fill(i / RATE, c);
  }
  return b;
}

let ready = null;

/** Rendered once and kept; takes a few seconds, off the main thread. */
export const renderDemo = () => (ready ??= compose());

function compose() {
  const context = new OfflineAudioContext(2, Math.ceil(BARS * BAR * RATE), RATE);
  const random = createRandom(4);
  const noise = () => random() * 2 - 1;

  const master = context.createDynamicsCompressor();
  master.threshold.value = -14;
  master.ratio.value = 3;
  master.attack.value = 0.006;
  master.release.value = 0.16;
  const out = context.createGain();
  out.gain.value = 0.86;
  master.connect(out).connect(context.destination);

  const room = context.createConvolver();
  room.buffer = buffer(context, 3.2, 2, (t) => noise() * Math.exp(-t * 1.9) * Math.min(1, t * 60));
  const wet = context.createGain();
  wet.gain.value = 0.5;
  room.connect(wet).connect(master);

  // Ping-pong, dotted eighths.
  const left = context.createDelay(1);
  const right = context.createDelay(1);
  left.delayTime.value = STEP * 3;
  right.delayTime.value = STEP * 3;
  const feedback = context.createGain();
  feedback.gain.value = 0.42;
  const panL = context.createStereoPanner();
  const panR = context.createStereoPanner();
  panL.pan.value = -0.75;
  panR.pan.value = 0.75;
  left.connect(right);
  right.connect(feedback).connect(left);
  left.connect(panL).connect(master);
  right.connect(panR).connect(master);
  panR.connect(room);

  /**
   * Hits are mixed straight into one long buffer per bus. A node for each of the
   * thousand or so notes would take the browser fifteen seconds to render.
   */
  const bus = (level, { pan = 0, send = 0, echo = 0 } = {}) => {
    const mix = context.createBuffer(1, context.length, RATE);
    const node = context.createBufferSource();
    node.buffer = mix;
    const gain = context.createGain();
    gain.gain.value = level;
    const panner = context.createStereoPanner();
    panner.pan.value = pan;
    node.connect(gain).connect(panner).connect(master);
    for (const [amount, target] of [[send, room], [echo, left]]) {
      if (!amount) continue;
      const g = context.createGain();
      g.gain.value = amount;
      panner.connect(g).connect(target);
    }
    node.start();
    return mix.getChannelData(0);
  };
  const shot = (sound, at, target, level = 1, rate = 1) => {
    const start = Math.round(at * RATE);
    const length = Math.min(Math.floor((sound.length - 1) / rate), target.length - start);
    for (let i = 0; i < length; i++) {
      const x = i * rate;
      const k = x | 0;
      target[start + i] += (sound[k] + (sound[k + 1] - sound[k]) * (x - k)) * level;
    }
  };
  const sample = (seconds, fill) => {
    const data = new Float32Array(Math.ceil(seconds * RATE));
    for (let i = 0; i < data.length; i++) data[i] = fill(i / RATE);
    return data;
  };

  // Drum hits.
  const kick = sample(0.3, (t) => Math.tanh(Math.sin(Math.PI * 2 * (52 * t + 4.4 * (1 - Math.exp(-t * 34)))) * Math.exp(-t * 13) * 1.7));
  let last = 0;
  const bright = () => { const n = noise(); const v = n - last; last = n; return v; };
  const snare = sample(0.24, (t) => bright() * 0.42 * Math.exp(-t * 21) + Math.sin(Math.PI * 2 * 196 * t) * 0.55 * Math.exp(-t * 32));
  const hat = sample(0.09, (t) => bright() * Math.exp(-t * 62) * 0.5);
  const ride = sample(0.7, (t) => (bright() * 0.22 + Math.sin(t * 33100) * Math.sin(t * 21470) * 0.16) * Math.exp(-t * 7));
  const drums = bus(0.9, { send: 0.07 });
  const metal = bus(0.34, { pan: 0.25, send: 0.12 });

  const KICKS = { 0: 1, 10: 0.92 };
  const SNARES = { 4: 1, 7: 0.24, 9: 0.3, 12: 1, 15: 0.2 };
  const pump = context.createGain();
  pump.connect(master);
  const swing = (step) => (step % 2 ? STEP * 0.09 : 0);

  for (let bar = 0; bar < BARS; bar++) {
    const start = bar * BAR;
    const beatOn = within(bar, PART.drums);
    for (let step = 0; step < 16; step++) {
      const at = start + step * STEP + swing(step);
      if (beatOn) {
        const turn = bar % 4 === 3;
        if (KICKS[step]) {
          shot(kick, at, drums, KICKS[step]);
          pump.gain.setTargetAtTime(0.45, at, 0.004);
          pump.gain.setTargetAtTime(1, at + 0.05, 0.07);
        }
        const hit = turn && step === 14 ? 0.8 : SNARES[step];
        if (hit) shot(snare, at, drums, hit, 0.97 + random() * 0.06);
      }
      if (within(bar, PART.hats) && step % 2 === 0) shot(hat, at, metal, step % 4 === 2 ? 1 : 0.5, 0.95 + random() * 0.1);
      if (beatOn && bar >= 16 && step % 4 === 0) shot(ride, at, metal, 0.6);
    }
  }

  // Pads: four detuned saws a note, filter opening as the track does.
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = 0.8;
  filter.frequency.setValueAtTime(300, 0);
  filter.frequency.linearRampToValueAtTime(1500, 8 * BAR);
  filter.frequency.linearRampToValueAtTime(2600, 23.5 * BAR);
  filter.frequency.linearRampToValueAtTime(520, 25 * BAR);
  filter.frequency.linearRampToValueAtTime(3000, 32 * BAR);
  filter.frequency.linearRampToValueAtTime(380, BARS * BAR);
  const padSend = context.createGain();
  padSend.gain.value = 0.6;
  filter.connect(pump);
  filter.connect(padSend).connect(room);
  for (let voice = 1; voice < 5; voice++) {
    for (const cents of [-9, 7]) {
      const osc = context.createOscillator();
      osc.type = 'sawtooth';
      osc.detune.value = cents + voice * 1.5;
      const gain = context.createGain();
      gain.gain.value = 0;
      for (let bar = PART.pads[0]; bar < PART.pads[1]; bar += 2) {
        const at = bar * BAR;
        osc.frequency.setValueAtTime(hz(CHORDS[(bar / 2) % 4][voice]), at);
        gain.gain.setValueAtTime(0, at);
        gain.gain.linearRampToValueAtTime(0.045, at + BAR * 0.4);
        gain.gain.setValueAtTime(0.045, at + BAR * 1.75);
        gain.gain.linearRampToValueAtTime(0, at + BAR * 1.99);
      }
      const pan = context.createStereoPanner();
      pan.pan.value = (cents > 0 ? 1 : -1) * 0.6;
      osc.connect(gain).connect(pan).connect(filter);
      osc.start();
    }
  }

  // Electric piano: a sine bent by another sine, picking notes out of the chord.
  const keys = bus(0.55, { send: 0.35, echo: 0.4 });
  const PHRASE = [[0, 4], [3, 2], [6, 3], [11, 1], [14, 4], [19, 3], [22, 2], [27, 4], [30, 1]];
  const notes = new Map();
  const note = (pitch) => {
    if (!notes.has(pitch)) {
      const w = Math.PI * 2 * pitch;
      notes.set(pitch, sample(1.1, (t) => Math.sin(w * t + 0.33 * Math.exp(-t * 11) * Math.sin(w * 4 * t)) * Math.min(1, t * 250) * Math.exp(-t * 4.6)));
    }
    return notes.get(pitch);
  };
  for (let bar = PART.keys[0]; bar < PART.keys[1]; bar += 2) {
    const chord = CHORDS[(bar / 2) % 4];
    for (const [step, pick] of PHRASE) {
      if (random() < 0.18) continue;
      shot(note(hz(chord[pick] + 12)), bar * BAR + step * STEP, keys, 0.12 + random() * 0.08);
    }
  }

  // Sub: long notes that slide into the next root.
  const BASS = [[0, 7], [10, 5], [18, 4], [26, 6]];
  const sub = context.createOscillator();
  const subGain = context.createGain();
  subGain.gain.value = 0;
  for (let bar = 0; bar < BARS; bar += 2) {
    if (!within(bar, PART.bass)) continue;
    const root = CHORDS[(bar / 2) % 4][0];
    for (const [step, length] of BASS) {
      const at = bar * BAR + step * STEP;
      const end = at + length * STEP - 0.005;
      sub.frequency.setValueAtTime(hz(root) * (step === 26 ? 1.5 : 1), at);
      if (step === 26) sub.frequency.exponentialRampToValueAtTime(hz(root), end);
      subGain.gain.setValueAtTime(0, at);
      subGain.gain.linearRampToValueAtTime(0.4, at + 0.012);
      subGain.gain.setValueAtTime(0.4, end - 0.06);
      subGain.gain.linearRampToValueAtTime(0, end);
    }
  }
  sub.connect(subGain).connect(pump);
  sub.start();

  return context.startRendering();
}
