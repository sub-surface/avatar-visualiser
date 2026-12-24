/**
 * post.js — power-on self test content.
 *
 * The hardware, codec, count and timing lines are real: probed from this machine,
 * read from the app, or measured by running its own code. The rest is theatre.
 */
import { FFT, createRandom, magnitudeToLevel } from '../core/dsp.js';
import { sanitizeProject } from '../core/project.js';
import { shuffleScene, starterScenes } from '../core/presets.js';
import { FIELDS, OBJECTS, SCENE, WORLDS } from '../core/schema.js';
import { BINS, FFT_SIZE } from '../core/signal.js';

const LINE_WIDTH = 62;
const FRAME_MS = 1000 / 60;

/* ── Text segments: strings, or { text, tone, width } ────────
   Plain strings are highlighted automatically (see syntax.js). */
const tone = (name) => (text) => ({ text, tone: name });
const key = tone('key');
const type = tone('type');
const keyword = tone('keyword');
const punct = tone('punct');
const string = tone('string');
const ok = tone('ok');
const bad = tone('bad');
/** Block glyphs often come from a fallback font, so pin them to a fixed width. */
const cells = (text, name, width = text.length) => ({ text, tone: name, width });

const length = (segments) => segments.reduce((n, s) => n + (s.width ?? (s.text ?? s).length), 0);

/** Left text, dot leader, right-hand result. */
export function leader(left, result, width = LINE_WIDTH) {
  const segments = [].concat(left);
  const used = length(segments) + length([result]) + 2;
  return [...segments, punct(` ${'.'.repeat(Math.max(3, width - used))} `), result];
}

export function hexDump(text, perRow = 16) {
  const rows = [];
  for (let offset = 0; offset < text.length; offset += perRow) {
    const chunk = text.slice(offset, offset + perRow);
    const hex = [...chunk].map((c) => c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
    rows.push(`${offset.toString(16).padStart(4, '0')}: ${hex.join(' ').padEnd(perRow * 3 - 1)}  |${chunk.padEnd(perRow)}|`);
  }
  return rows;
}

/* ── Hardware probe ────────────────────────────────────────── */
/** "ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 (0x2488) Direct3D11 …)" → "NVIDIA GeForce RTX 3070" */
export function cleanGpuName(raw) {
  let name = String(raw || '').trim();
  const angle = name.match(/^ANGLE \((.*)\)$/);
  if (angle) {
    const parts = angle[1].split(', ');
    name = parts[1] ?? parts[0];
  }
  name = name
    .replace(/^ANGLE Metal Renderer:\s*/i, '')
    .replace(/\s*\(0x[0-9a-f]+\)/ig, '')
    .replace(/\s+(Direct3D|OpenGL|Vulkan|Metal|D3D)\S*.*$/i, '')
    .replace(/\((R|TM)\)/ig, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (name.length > 38) name = `${name.slice(0, 37)}…`;
  return name || 'RasterPipe-128';
}

function readGpu(gl) {
  if (!gl) return cleanGpuName('');
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return cleanGpuName(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}

async function micState() {
  try {
    const query = navigator.permissions.query({ name: 'microphone' }).then((status) => status.state);
    const timeout = new Promise((resolve) => setTimeout(resolve, 250, 'prompt'));
    return await Promise.race([query, timeout]);
  } catch {
    return 'prompt';
  }
}

export async function probeSystem({ gl = null, sampleRate = 48000 } = {}) {
  return {
    gpu: readGpu(gl),
    webgl: typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext ? '2.0' : '1.0',
    maxTexture: gl?.getParameter(gl.MAX_TEXTURE_SIZE) ?? 0,
    threads: navigator.hardwareConcurrency || 0,
    memoryGb: navigator.deviceMemory || 0,
    sampleRate,
    videoEncoder: typeof VideoEncoder !== 'undefined',
    audioEncoder: typeof AudioEncoder !== 'undefined',
    mic: await micState(),
    display: `${window.innerWidth}×${window.innerHeight} @ ${Number((window.devicePixelRatio || 1).toFixed(2))}x`,
    finePointer: window.matchMedia('(any-pointer: fine)').matches,
    narrow: window.innerWidth < 560,
  };
}

/* ── Benchmarks ────────────────────────────────────────────── */
/** Mean milliseconds per call, sampled for a few ms so coarse clocks still resolve it. */
export function measure(fn, budgetMs = 3, now = () => performance.now()) {
  fn(); // let the JIT see it once
  const start = now();
  let runs = 0;
  let elapsed = 0;
  do {
    fn();
    runs++;
    elapsed = now() - start;
  } while (elapsed < budgetMs && runs < 20000);
  return elapsed / runs;
}

export function formatDuration(ms) {
  return ms >= 0.1 ? `${ms.toFixed(2)} ms` : `${(ms * 1000).toFixed(1)} µs`;
}

export function createBenchmarks() {
  const pcm = Float32Array.from({ length: FFT_SIZE }, (_, i) => Math.sin(i * 0.11) * 0.6);
  const magnitudes = new Float32Array(BINS);
  const fft = new FFT(FFT_SIZE);
  const random = createRandom(1979);
  const saved = { scenes: starterScenes() };
  return [
    { id: 'fft', label: 'fft.magnitudes(2048)', run: () => fft.magnitudes(pcm, magnitudes) },
    { id: 'level', label: 'magnitudeToLevel(1024)', run: () => { for (let i = 0; i < BINS; i++) magnitudeToLevel(magnitudes[i]); } },
    { id: 'starters', label: 'starterScenes()', run: () => starterScenes() },
    { id: 'shuffle', label: 'shuffleScene()', run: () => shuffleScene(random) },
    { id: 'project', label: 'sanitizeProject()', run: () => sanitizeProject(saved) },
  ];
}

/** Share of a 60 fps frame spent on the stereo FFT pair. */
export function frameLoad(fftMs) {
  return `${((fftMs * 2 * 100) / FRAME_MS).toFixed(1)}%`;
}

/* ── POST script ───────────────────────────────────────────── */
export const BIOS_BANNER = [
  'SUB-SURFACE DSP-CORE BIOS  v3.0.0  (C) 2026  sub-surface',
  'WaveCore FFT Engine · WebGL Stage · WebCodecs',
];

const MIC_TEXT = { granted: 'Listening', denied: 'Muted by request', prompt: 'Permission pending' };

/** How many of each thing the app offers, not counting 'none' and your own. */
const count = (list) => list.filter((id) => !['none', 'custom', 'image'].includes(id)).length;

export function buildPost(sys, three = '169') {
  const spec = (name, value, detail) => ({ text: [key(name.padEnd(16)), ': ', type(value), `  ${detail}`] });
  const pass = (left, good = true) => ({ text: leader(left, good ? ok('OK') : bad('N/A')) });
  const heading = (text) => ({ text: [keyword(text)] });
  const gap = { gap: true };

  return [
    { action: 'banner' },
    gap,
    spec('Main Processor', 'WaveCore DSP-X', sys.threads ? `${sys.threads} threads` : 'thread count classified'),
    spec('Co-Processor', 'FFT Radix-2', '(2048-point stereo pair)'),
    spec('Geometry Engine', `Three.js r${three}`, `(WebGL ${sys.webgl})`),
    spec('Video Adapter', sys.gpu, ''),
    spec('Display', sys.display, ''),
    spec('Codec Unit', 'WebCodecs', 'H.264 / AAC  (to 2160p, 60fps)'),
    gap,
    { action: 'memtest' },
    gap,
    pass(`Detecting WebGL ${sys.webgl}${sys.maxTexture ? `  (${sys.maxTexture}px textures)` : ''}`),
    pass(`Detecting Web Audio  (${(sys.sampleRate / 1000).toFixed(1)}kHz stereo)`),
    pass('Detecting VideoEncoder', sys.videoEncoder),
    pass('Detecting AudioEncoder', sys.audioEncoder),
    gap,
    heading('Memory Map:'),
    { text: ['  0x0000  ', cells('█'.repeat(16), 'keyword'), '  [KERNEL]'] },
    { text: ['  0x4000  ', cells('▓▓▓▓▓▓▓▓░░░░░░░░', 'func'), '  [AUDIO_BUF]'] },
    { text: ['  0x8000  ', cells('▒'.repeat(16), 'string'), '  [FFT_WIN]'] },
    { text: ['  0xC000  ', cells('░'.repeat(16), 'punct'), '  [FREE]'] },
    gap,
    heading('Network Handshake:'),
    { text: '  TX  >>> SYN [0x1A] ... ACK' },
    { text: '  RX  <<< SYN/ACK [0x4F] ... ESTABLISHED' },
    gap,
    pass(`Field geometry     ${SCENE.rows.value} rows × ${SCENE.detail.value} cols`),
    pass(`Field shapes       ${count(FIELDS)}`),
    pass(`Objects / worlds   ${count(OBJECTS)} / ${count(WORLDS)}`),
    pass('Tempo detection    on every track opened'),
    pass('Cuts               on the beat'),
    gap,
    heading('Spectral Analysis:'),
    { text: ['  LOW  ', cells('▇▇▇▇▆▆▅▄▃', 'number', 11), ' -12dB'] },
    { text: ['  MID  ', cells('▇▇▆▅▄▃▂', 'type', 11), ' -24dB'] },
    { text: ['  HI   ', cells('▇▆▅▄▂', 'key', 11), ' -36dB'] },
    gap,
    ...hexDump('UNKNOWN PLEASURES / FACT 10 1979', sys.narrow ? 8 : 16).map((row) => ({ text: row })),
    gap,
    { text: [key('Microphone'), ' ....... ', MIC_TEXT[sys.mic] ?? MIC_TEXT.prompt] },
    { text: [key('Subwoofer'), ' ........ ', string('Strongly recommended')] },
    { text: [key('Mouse'), ' ............ ', sys.finePointer ? 'Detected  (hover is enough)' : 'Not found  (touch is enough)'] },
    { text: [key('Soul'), ' ............. ', ok('Waveform detected'), '  ', keyword('∿∿∿∿∿∿∿∿∿∿')] },
    { action: 'tip' },
    { action: 'perf' },
    gap,
    { text: 'Loading AVATAR OS ...' },
    { action: 'dots' },
  ];
}

/* ── Splash ────────────────────────────────────────────────── */
export const SPLASH_HEADER = [
  'SUB-SURFACE AVATAR VISUALISER  v3.0',
  'A music visualiser that directs itself',
  'Three.js · Web Audio API · WebCodecs · WebGL 2.0',
  '∿ Joy Division "Unknown Pleasures" — reimagined ∿',
];

export const LOADING_STEPS = [
  ['Initialising FFT radix-2 pipeline', 120],
  ['Listening for the downbeat', 80],
  ['Calibrating field displacement', 140],
  ['Compiling vertex shader geometry', 100],
  ['Establishing stereo audio context', 130],
  ['Mapping 1024 frequency bins', 70],
  ['Synchronising envelope followers', 110],
  ['Suppressing harmonic resonance', 90],
  ['Dealing the opening scenes', 80],
  ['Preparing cinematic camera rig', 100],
];

export const TIPS = [
  // Controls
  'Space plays. Arrows jump five seconds; with shift, one bar.',
  '1 to 9 shows that scene. r shuffles it.',
  'c cuts on the nearest beat. Backspace takes the cut away.',
  'h hides everything. Press it again to bring it back.',
  's saves a still of exactly what you see.',
  'Drag the picture to frame it, scroll to move closer, double-click to go back.',
  'Scroll over the waveform to zoom. Double-click it to cut.',
  'Ctrl+Z undoes. Shuffle without fear.',
  // Making it yours
  'Press ~ beside any slider to let the music move it.',
  'Double-click a slider to put it back where it was.',
  'Drop artwork on the window, then take the colours from it.',
  'Drop a glb, obj, stl or dae file to put your own model in the scene.',
  'Paste a SoundCloud link to pull in a name and a sleeve.',
  // Rendering
  'The video is the preview, frame for frame.',
  'A saved project keeps everything except the sound.',
  'Set the frame to 9:16 for shorts and reels.',
  // Humorous
  'Subwoofer strongly recommended. Laptop speakers will try their best. They will fail.',
  'If it looks right, turn it up. If it looks wrong, turn it up more.',
  'The system has detected your taste in music. Results: inconclusive. Sample size: 1.',
  'The ghost look remembers everything you did a second ago.',
];

export const INLINE_HINTS = [
  '// 2048-point FFT, both channels, every frame',
  '// the same moment of audio always draws the same frame',
  '// nothing you open leaves this computer',
  '// lfo 1 runs a quarter cycle per beat until told otherwise',
  '// everything marked PASSED was just measured right here',
];

export function wrapText(text, width) {
  const lines = [''];
  for (const word of text.split(' ')) {
    const line = lines[lines.length - 1];
    if (line && line.length + 1 + word.length > width) lines.push(word);
    else lines[lines.length - 1] = line ? `${line} ${word}` : word;
  }
  return lines;
}
