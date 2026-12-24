/**
 * boot.js: the start-up sequence. 90s proprietary computing (SGI, NeXT,
 * PlayStation) drawn with canvas and type.
 *
 * Intro animation, terminal widget, power-on self test, splash. A click advances
 * one section; skip() abandons the rest. screen.js decides when it runs.
 */
import {
  BIOS_BANNER, INLINE_HINTS, LOADING_STEPS, SPLASH_HEADER, TIPS,
  buildPost, createBenchmarks, formatDuration, frameLoad, leader, measure, probeSystem, wrapText,
} from './post.js';
import { createLogo, nextIntro } from './intros.js';
import { highlight } from './syntax.js';

const TYPE_CPS = 720;   // characters per second for POST lines
const TIP_CPS = 260;

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

// ── Retro PC audio ──────────────────────────────────────────────────────────
class BootAudio {
  constructor() {
    this.ctx = null;
    this.lpf = null;
    this.noise = null;
  }

  init() {
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.lpf = this.ctx.createBiquadFilter();
    this.lpf.type = 'lowpass';
    this.lpf.frequency.value = 800; // Muffled 90s chassis sound
    this.lpf.connect(this.ctx.destination);

    this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate * 0.4, this.ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }

  get sampleRate() { return this.ctx?.sampleRate ?? 48000; }

  _tone(type, from, to, level, duration) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, now);
    if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, now + duration);
    gain.gain.setValueAtTime(level, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(this.lpf);
    osc.start();
    osc.stop(now + duration);
  }

  _burst(level, duration) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(level, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    source.connect(gain);
    gain.connect(this.lpf);
    source.start(now, Math.random() * 0.2, duration);
  }

  beep(freq = 880, duration = 0.1, type = 'sine') { this._tone(type, freq, freq, 0.05, duration); }

  /** Power-up chord sweep. */
  powerUpSweep(duration = 1.5) { this._tone('sawtooth', 150, 600, 0.08, duration); }

  /** Subtle HDD "chug". */
  chug() { this._burst(0.02, 0.05); }

  /** Monitor coil thump as the tube comes on. */
  degauss() {
    this._tone('sine', 92, 38, 0.22, 0.55);
    this._burst(0.05, 0.18);
  }

  close() {
    this.ctx?.close().catch(() => {});
    this.ctx = null;
  }
}

// ── Boot screen ─────────────────────────────────────────────────────────────
export class BootScreen {
  /**
   * @param {HTMLElement} terminalEl
   * @param {{ gl?: () => (WebGLRenderingContext|null), still?: boolean }} options
   *   `gl` is asked late, once the studio has a context to report on.
   *   `still` drops the large motion for people who prefer less of it.
   */
  constructor(terminalEl, { gl = () => null, still = false } = {}) {
    this.el = terminalEl;
    this.gl = gl;
    this.still = still;
    this.skipped = false;
    this.phaseSkip = -1;    // sections up to and including this one collapse
    this._phase = 0;
    this.audio = new BootAudio();
    this._tips = [...TIPS].sort(() => Math.random() - 0.5);
  }

  /** True if this section should collapse (either advance-click or full skip). */
  _sk() { return this.skipped || this.phaseSkip >= this._phase; }

  /** Left-click: finish the current section. */
  advance() { this.phaseSkip = this._phase; }

  /** Abandon everything that is left. */
  skip() { this.skipped = true; }

  _sleep(ms) {
    if (this._sk() || ms <= 0) return Promise.resolve();
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  _tip() { return this._tips.pop() ?? TIPS[0]; }

  // ── Terminal primitives ───────────────────────────────────────────────────

  /** Fill a node from text segments (see post.js), highlighting plain strings. */
  _paint(node, segments) {
    const parts = [].concat(segments).flatMap((s) => (typeof s === 'string' ? highlight(s) : [s]));
    node.replaceChildren(...parts.map((part) => {
      if (typeof part === 'string') return part;
      const span = el('span', `syn-${part.tone}`, part.text);
      if (part.width) {
        span.classList.add('boot-cells');
        span.style.width = `${part.width}ch`;
      }
      return span;
    }));
    return node;
  }

  /** Append one line. A class name means the caller colours the whole line. */
  _line(segments = '', cls = '') {
    const line = el('div', `boot-line${cls ? ` ${cls}` : ''}`);
    if (cls) line.textContent = segments;
    else this._paint(line, segments);
    this.el.append(line);
    this.el.scrollTop = this.el.scrollHeight;
    return line;
  }

  /** Reveal a line's text with a block cursor, keeping its colours throughout. */
  async _type(segments, { cps = TYPE_CPS } = {}) {
    const line = this._line(segments);
    if (this._sk()) return line;
    this.audio.chug();

    const nodes = [];
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) nodes.push({ node: walker.currentNode, text: walker.currentNode.data });
    const total = nodes.reduce((n, { text }) => n + text.length, 0);
    const caret = el('span', 'boot-caret');
    line.append(caret);

    const start = performance.now();
    for (let shown = 0; shown < total;) {
      shown = this._sk() ? total : Math.min(total, Math.ceil(((performance.now() - start) / 1000) * cps));
      let left = shown;
      for (const { node, text } of nodes) {
        const next = text.slice(0, Math.max(0, left));
        if (node.data !== next) node.data = next;
        if (left > 0 && left <= text.length) node.after(caret);
        left -= text.length;
      }
      if (shown < total) await nextFrame();
    }
    caret.remove();
    return line;
  }

  /** Bordered block; the border is CSS so it lines up in every font. */
  _frame(lines, cls = '') {
    const box = el('div', `boot-frame${cls ? ` ${cls}` : ''}`);
    for (const line of lines) box.append(this._paint(el('div'), line));
    this.el.append(box);
    this.el.scrollTop = this.el.scrollHeight;
    return box;
  }

  // ── Terminal widgets ──────────────────────────────────────────────────────

  /** Oscilloscope pulse: a single animated scan-line that builds then decays. */
  async _scopePulse() {
    const line = this._line('', 'syn-key');
    const frames = 18;
    for (let f = 0; f <= frames && !this._sk(); f++) {
      const t = f / frames;
      line.textContent = `  ${Array.from({ length: 48 }, (_, i) => {
        const y = Math.sin((i / 48 - 0.5) * Math.PI * 4 + t * Math.PI * 4) * (1 - t * 0.7);
        if (y > 0.55) return '▄';
        if (y > 0.15) return '▃';
        if (y > -0.15) return '─';
        if (y > -0.55) return '▁';
        return ' ';
      }).join('')}`;
      await this._sleep(28);
    }
    await this._sleep(60);
    line.remove();
  }

  /** Branching tree grows from a single trunk. */
  async _branchTree() {
    const rows = [
      '         │         ',
      '        ╱│╲        ',
      '       ╱ │ ╲       ',
      '      ╱  ╪  ╲      ',
      '    ╱╲  ╱ ╲  ╱╲   ',
      '   ╱  ╲╱   ╲╱  ╲  ',
      '  ───────────────  ',
    ];
    const lines = [];
    for (let i = 0; i < rows.length && !this._sk(); i++) {
      lines.push(this._line(rows[i], 'syn-string'));
      this.audio.beep(580 - i * 60, 0.04, 'sine');
      await this._sleep(55);
    }
    await this._sleep(180);
    lines.forEach((line) => line.remove());
  }

  /** Echo text: a word printed then reverbed into silence. */
  async _echoText(word = 'INITIALISING') {
    const lines = [];
    const tails = ['', '·', ':', '·.', '  .'];
    for (let i = 0; i < tails.length && !this._sk(); i++) {
      lines.push(this._line('  '.repeat(i) + word + tails[i], i === 0 ? 'syn-type' : 'syn-comment'));
      this.audio.beep(880 / (1 + i * 0.4), 0.03, 'sine');
      await this._sleep(70 + i * 20);
    }
    await this._sleep(200);
    lines.forEach((line) => line.remove());
  }

  // ── POST steps ────────────────────────────────────────────────────────────

  async _memtest(gigabytes) {
    // Browsers round this figure and cap it, hence the "+". No figure: 640K,
    // which ought to be enough for anybody.
    const target = gigabytes ? gigabytes * 1048576 : 640;
    const label = { text: 'Memory Test:', tone: 'keyword' };
    const line = this._line();
    const steps = 22;
    for (let i = 0; i <= steps && !this._sk(); i++) {
      this._paint(line, [label, `  ${String(Math.round((target * i) / steps)).padStart(8)}K`]);
      if (i % 2 === 0) this.audio.chug();
      await this._sleep(24);
    }
    this._paint(line, [label, `  ${String(target).padStart(8)}K${gigabytes ? '+' : ''} OK`]);
    this.audio.beep(990, 0.06, 'square');
  }

  async _dots(n = 14) {
    const line = this._line('', 'syn-func');
    for (let i = 0; i < n && !this._sk(); i++) {
      line.textContent += '.';
      this.audio.chug();
      await this._sleep(32);
    }
    line.textContent = '.'.repeat(n);
  }

  /** Time the visualiser's own DSP routines, on this machine, right now. */
  async _perfTests() {
    let fftMs = 0;
    for (const bench of createBenchmarks(this.audio.sampleRate)) {
      const line = this._line(`  running ${bench.label.padEnd(25)}...`);
      await this._sleep(45);
      if (this.skipped) return;
      const ms = measure(bench.run);
      if (bench.id === 'fft') fftMs = ms;
      this._paint(line, `  running ${bench.label.padEnd(25)}${formatDuration(ms).padStart(9)}  [PASSED]`);
      if (!this._sk()) this.audio.beep(440, 0.05);
      await this._sleep(35);
    }
    await this._type(leader('  Stereo FFT share of a 60 fps frame', { text: frameLoad(fftMs), tone: 'number' }, 54));
  }

  async _tipBlock(tip) {
    if (Math.random() < 0.5) {
      const lines = wrapText(tip, 54);
      this._line();
      const box = this._frame(lines, 'boot-frame-tip');
      box.dataset.title = 'TIP';
    } else {
      this._line();
      this._line(pick(INLINE_HINTS));
      for (const [i, text] of wrapText(tip, 56).entries()) {
        await this._type(`${i ? '    ' : '  → '}${text}`, { cps: TIP_CPS });
      }
    }
    this._line();
    await this._sleep(260);
  }

  async _post(sys, three) {
    for (const entry of buildPost(sys, three)) {
      if (this.skipped) return;
      if (entry.gap) { this._line(); await this._sleep(28); }
      else if (entry.action === 'banner') { this._frame(BIOS_BANNER); await this._sleep(120); }
      else if (entry.action === 'memtest') await this._memtest(sys.memoryGb);
      else if (entry.action === 'tip') await this._tipBlock(this._tip());
      else if (entry.action === 'perf') await this._perfTests();
      else if (entry.action === 'dots') await this._dots();
      else await this._type(entry.text);
    }
  }

  // ── Splash ────────────────────────────────────────────────────────────────

  async _splash() {
    this.el.replaceChildren();
    // Everything is laid out up front, so nothing shifts while it fills in.
    const stage = el('div', 'boot-stage');
    const header = el('div', 'boot-header');
    SPLASH_HEADER.forEach((line) => header.append(this._paint(el('div'), line)));
    const steps = el('div', 'boot-steps');
    const meters = LOADING_STEPS.map(([label, duration]) => {
      const row = el('div', 'boot-step');
      const meter = el('span', 'boot-meter');
      const fill = el('span', 'boot-meter-fill');
      const status = el('span', 'boot-step-status syn-ok');
      meter.append(fill);
      const [verb, ...rest] = label.split(' ');
      const text = this._paint(el('span', 'boot-step-label'), [{ text: verb, tone: 'keyword' }, ` ${rest.join(' ')}`]);
      row.append(text, meter, status);
      steps.append(row);
      return { row, fill, status, duration };
    });
    const tip = el('div', 'boot-stage-tip syn-comment', `// ${this._tip()}`);
    const ready = el('div', 'boot-stage-ready boot-bright');
    stage.append(createLogo(this.el, { still: this.still }), header, steps, tip, ready);
    this.el.append(stage);
    this.audio.powerUpSweep(1.2);
    await this._sleep(520);

    for (const { row, fill, status, duration } of meters) {
      if (this.skipped) return;
      row.classList.add('active');
      if (!this._sk()) {
        fill.style.transitionDuration = `${duration}ms`;
        this.audio.chug();
      }
      fill.style.width = '100%';
      await this._sleep(duration + 15);
      status.textContent = 'OK';
    }

    if (this.skipped) return;
    this._paint(ready, [{ text: 'System ready.', tone: 'ok' }, ' Initialising visualiser...']);
    this.audio.beep(880, 0.1, 'sine');
    // Hold long enough to read, even when this section was clicked through.
    const until = performance.now() + (this._sk() ? 350 : 900);
    while (performance.now() < until && !this.skipped) await nextFrame();
  }

  // ── Sequence ──────────────────────────────────────────────────────────────

  async run(containerEl, { three, storage = null } = {}) {
    this.audio.init();
    if (this.skipped) return;
    this.audio.degauss();
    await this._sleep(260);
    this.audio.beep(880, 0.15, 'square');
    await this._sleep(80);
    this.audio.beep(1200, 0.1, 'sine');
    await this._sleep(50);
    this.audio.beep(660, 0.12, 'sine');

    this._phase = 0;
    if (!this.still) await nextIntro(storage)(containerEl, () => this._sk());
    if (this.skipped) return;

    this._phase = 1;
    await pick([
      () => this._scopePulse(),
      () => this._branchTree(),
      () => this._echoText(),
    ])();
    if (this.skipped) return;

    this._phase = 2;
    await this._post(await probeSystem({ gl: this.gl(), sampleRate: this.audio.sampleRate }), three);
    if (this.skipped) return;

    this._phase = 3;
    await this._splash();
  }
}
