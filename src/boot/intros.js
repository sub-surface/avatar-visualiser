/**
 * intros.js — canvas animations for the boot: five intros and the splash logo.
 */

import { syntaxGradient } from './syntax.js';

/** The boot's accent as [r, g, b], read from boot.css. */
export function accentRgb(element) {
  const raw = getComputedStyle(element).getPropertyValue('--ui-accent-rgb');
  const rgb = raw.split(',').map((n) => parseInt(n, 10));
  return rgb.length === 3 && rgb.every(Number.isFinite) ? rgb : [162, 182, 192];
}

const rgba = ([r, g, b], a) => `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a))})`;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const easeOut = (t) => 1 - (1 - clamp01(t)) ** 3;
const easeInOut = (t) => { const x = clamp01(t); return x * x * (3 - 2 * x); };

/**
 * Full-screen canvas loop. `draw` gets progress t (0..1); the last frame holds
 * for a moment. `trails` leaves previous frames on screen.
 */
function play(container, skipped, { duration, hold = 250, trails = false }, draw) {
  const canvas = document.createElement('canvas');
  canvas.className = 'boot-intro';
  container.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  const W = container.clientWidth || window.innerWidth;
  const H = container.clientHeight || window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.scale(dpr, dpr);
  const rgb = accentRgb(container);
  const hue = syntaxGradient(container, rgb);

  return new Promise((resolve) => {
    const start = performance.now();
    function frame() {
      const elapsed = performance.now() - start;
      if (skipped() || elapsed >= duration + hold) {
        canvas.remove();
        resolve();
        return;
      }
      if (!trails) {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, W, H);
      }
      draw(ctx, { W, H, rgb, hue, t: Math.min(1, elapsed / duration) });
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
}

/* ── Ridgeline: the "Unknown Pleasures" plot switches itself on ── */
function ridgeline(container, skipped) {
  const ROWS = 46;
  const POINTS = 110;
  // Each row gets a few pulses, crowded towards the middle like CP 1919.
  const pulses = Array.from({ length: ROWS }, () => (
    Array.from({ length: 4 + Math.floor(Math.random() * 4) }, () => ({
      x: 0.5 + (Math.random() + Math.random() - 1) * 0.24,
      width: 0.012 + Math.random() * 0.03,
      height: 0.25 + Math.random() * 0.75,
      phase: Math.random() * Math.PI * 2,
    }))
  ));

  const ridge = new Float32Array(POINTS + 1);

  return play(container, skipped, { duration: 3400, hold: 60 }, (ctx, { W, H, rgb, hue, t }) => {
    const height = Math.min(H * 0.66, W * 0.8);
    const width = height * 0.78;
    const top = (H - height) / 2 + height * 0.06;
    const spacing = height / ROWS;
    const collapse = easeInOut((t - 0.84) / 0.13);
    ctx.lineJoin = 'round';

    for (let r = 0; r < ROWS; r++) {
      const appear = (r / ROWS) * 0.34;
      const draw = easeOut((t - appear) / 0.14);
      if (draw <= 0) continue;
      const rise = easeOut((t - appear - 0.08) / 0.22) * (1 - collapse);
      // A wavefront rolls down the stack once everything is up.
      const front = Math.exp(-(((r / ROWS) - (t - 0.45) / 0.36) ** 2) / 0.012);
      const y = (top + r * spacing) * (1 - collapse) + (H / 2) * collapse;
      const half = (width / 2) * draw + (W / 2 - width / 2) * collapse;

      for (let i = 0; i <= POINTS; i++) {
        const u = i / POINTS;
        let peak = Math.sin(u * 90 + r * 7 + t * 12) * 0.018;
        for (const p of pulses[r]) {
          const d = (u - p.x) / p.width;
          if (d > -4 && d < 4) peak += Math.exp(-d * d) * p.height * (0.78 + 0.22 * Math.sin(t * 26 + p.phase));
        }
        ridge[i] = y - Math.max(0, peak) * spacing * 4.2 * rise * (1 + front * 0.7);
      }
      const trace = () => {
        ctx.beginPath();
        for (let i = 0; i <= POINTS; i++) ctx.lineTo(W / 2 + (i / POINTS - 0.5) * 2 * half, ridge[i]);
      };

      // Black below each line, so nearer rows hide the ones behind.
      trace();
      ctx.lineTo(W / 2 + half, y + spacing * (1 - collapse));
      ctx.lineTo(W / 2 - half, y + spacing * (1 - collapse));
      ctx.fillStyle = '#000';
      ctx.fill();
      trace();
      // Rows take on colour as the wavefront passes through them.
      const tint = hue(r / (ROWS - 1));
      ctx.strokeStyle = rgba(rgb.map((c, i) => Math.round(c + (tint[i] - c) * Math.min(1, 0.25 + front))), 0.55 + front * 0.45 + collapse * 0.4);
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }
  });
}

/* ── Vector converge: lines fly in and leave a burning diamond ── */
function vector(container, skipped) {
  return play(container, skipped, { duration: 2000, hold: 300, trails: true }, (ctx, { W, H, rgb, t }) => {
    const cx = W / 2;
    const cy = H / 2;
    const alpha = t < 0.8 ? 1 : 1 - (t - 0.8) / 0.2;
    const size = Math.min(W, H) * 0.2;
    const reach = size + (1 - t) ** 4 * 1000;
    ctx.globalCompositeOperation = 'lighter';

    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2;
      const px = cx + Math.cos(angle) * reach;
      const py = cy + Math.sin(angle) * reach;
      ctx.strokeStyle = rgba(rgb, alpha * 0.8);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(cx, cy);
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px - 20, py); ctx.lineTo(px + 20, py);
      ctx.moveTo(px, py - 20); ctx.lineTo(px, py + 20);
      ctx.stroke();
    }

    if (t > 0.5) {
      ctx.strokeStyle = rgba(rgb, (t - 0.5) * 2 * alpha);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(cx, cy - size);
      ctx.lineTo(cx + size, cy);
      ctx.lineTo(cx, cy + size);
      ctx.lineTo(cx - size, cy);
      ctx.closePath();
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.strokeRect(cx - size / 2, cy - size / 2, size, size);
    }
  });
}

/* ── Raster scan: Amiga-style bars build a frame ─────────────── */
function raster(container, skipped) {
  const lavender = [209, 194, 217];
  return play(container, skipped, { duration: 2200, hold: 200 }, (ctx, { W, H, rgb, t }) => {
    const bars = 12;
    const barH = H / bars;
    const alpha = Math.sin(t * Math.PI) * 0.6;
    for (let i = 0; i < bars; i++) {
      ctx.fillStyle = rgba(i % 2 === 0 ? rgb : lavender, alpha);
      ctx.fillRect(0, i * barH, W, 2);
      const sway = Math.sin(t * 5 + i) * 100 * (1 - t);
      const x = ((t * (1 + i * 0.2) * W) % (W * 2)) - W / 2 + sway;
      ctx.fillRect(x, i * barH - 10, 40, 20);
    }
    ctx.strokeStyle = rgba(rgb, t);
    ctx.lineWidth = Math.max(1, 40 * (1 - t));
    ctx.strokeRect(W / 4, H / 4, W / 2, H / 2);
  });
}

/* ── Geometry engine: wireframe cube under binary rain ───────── */
const CUBE = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
const EDGES = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];

function geometry(container, skipped) {
  return play(container, skipped, { duration: 2400, hold: 0 }, (ctx, { W, H, rgb, t }) => {
    const alpha = Math.sin(t * Math.PI);
    const cos = Math.cos(t * Math.PI);
    const sin = Math.sin(t * Math.PI);
    const project = ([x, y, z]) => {
      const scale = 400 / (400 + (x * sin + z * cos) * 100);
      return [W / 2 + (x * cos - z * sin) * 100 * scale, H / 2 + y * 100 * scale];
    };
    ctx.strokeStyle = rgba(rgb, alpha * 0.7);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (const [a, b] of EDGES) {
      ctx.moveTo(...project(CUBE[a]));
      ctx.lineTo(...project(CUBE[b]));
    }
    ctx.stroke();

    ctx.font = '10px monospace';
    ctx.fillStyle = rgba(rgb, alpha * 0.2);
    for (let i = 0; i < 20; i++) {
      ctx.fillText(Math.random() > 0.5 ? '1' : '0', (i / 20) * W, (t * H + i * 20) % H);
    }
  });
}

/* ── Signal sync: a circular scope locks on ──────────────────── */
function signal(container, skipped) {
  return play(container, skipped, { duration: 2600, hold: 200 }, (ctx, { W, H, rgb, t }) => {
    const cx = W / 2;
    const cy = H / 2;
    const swell = Math.sin(t * Math.PI);
    ctx.lineWidth = 1;
    ctx.strokeStyle = rgba(rgb, swell * 0.4);
    for (let i = 1; i <= 3; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, i * 100 * t, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.strokeStyle = rgba(rgb, swell);
    ctx.lineWidth = 2;
    for (let a = 0; a <= 200; a++) {
      const angle = (a / 200) * Math.PI * 2;
      const radius = 150 + Math.sin(angle * 8 + t * 20) * 20 * swell;
      const x = cx + Math.cos(angle) * radius;
      const y = cy + Math.sin(angle) * radius;
      if (a === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
    if (t > 0.7) {
      ctx.fillStyle = rgba(rgb, (t - 0.7) * 3);
      ctx.font = "11px 'DM Mono', monospace";
      ctx.fillText('SIGNAL_LOCKED', cx + 186, cy - 8);
      ctx.fillRect(cx - 200, cy, 400 * t, 1);
    }
  });
}

const INTROS = [ridgeline, vector, raster, geometry, signal];
const ROTATION_KEY = 'avatar_boot_intro';

/** Next intro in rotation: the ridgeline first, then every other one before it repeats. */
export function nextIntro(storage) {
  let index = 0;
  try {
    const last = Number.parseInt(storage.getItem(ROTATION_KEY), 10);
    if (Number.isInteger(last) && last >= 0) index = (last + 1) % INTROS.length;
    storage.setItem(ROTATION_KEY, String(index));
  } catch { /* storage unavailable: always the signature intro */ }
  return INTROS[index];
}

/* ── Splash logo ─────────────────────────────────────────────── */
const LOGO = [
  '▄▄▄·  ▌ ▐· ▄▄▄· ▄▄▄▄▄ ▄▄▄· ▄▄▄  ',
  '▐█ ▀█ ▪█·█▌▐█ ▀█  ██  ▐█ ▀█ ▀▄ █·',
  '▄█▀▀█ ▐█▐█·▄█▀▀█  ▐█.▪▄█▀▀█ ▐▀▀▄ ',
  '▐█ ▪▐▌ ███ ▐█ ▪▐▌ ▐█▌·▐█ ▪▐▌▐█•█▌',
  ' ▀  ▀ . ▀   ▀  ▀  ▀▀▀  ▀  ▀ ·▀  ▀',
];

// Glyphs as fractions of a character cell: [x, y, w, h]. Drawn rather than
// typed because fallback fonts disagree about how wide these characters are.
const GLYPHS = {
  '█': [0, 0, 1, 1],
  '▀': [0, 0, 1, 0.5],
  '▄': [0, 0.5, 1, 0.5],
  '▌': [0, 0, 0.5, 1],
  '▐': [0.5, 0, 0.5, 1],
  '▪': [0.25, 0.4, 0.5, 0.25],
  '•': [0.25, 0.4, 0.5, 0.25],
  '·': [0.35, 0.42, 0.3, 0.15],
  '.': [0.35, 0.85, 0.3, 0.15],
};

const COLS = 36;
const CELL_W = 12;
const CELL_H = 20;
const LOGO_H = LOGO.length * CELL_H;
const BASE_LEVELS = [...'▁▂▂▃▄▅▆▇██▇▇▆▅▄▃▂▁▁▂▃▄▅▆▇███▇▆▅▄▃▂▁▁'].map((c) => c.charCodeAt(0) - 0x2580);
const SEGMENT = 4;

/** Block-letter AVATAR over a moving spectrum. Runs until the canvas is removed. */
export function createLogo(host, { still = false } = {}) {
  const W = COLS * CELL_W;
  const H = LOGO_H + 98;
  const canvas = document.createElement('canvas');
  canvas.className = 'boot-logo-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'AVATAR');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const hue = syntaxGradient(host, accentRgb(host));
  const start = performance.now();

  const sine = (y, time, direction) => {
    ctx.beginPath();
    for (let x = 0; x <= W; x += 2) {
      const py = y + Math.sin(x * 0.13 + time * 5 * direction) * 4;
      if (x === 0) ctx.moveTo(x, py); else ctx.lineTo(x, py);
    }
    ctx.stroke();
  };

  function draw(time) {
    ctx.clearRect(0, 0, W, H);

    // A diagonal scan prints the letters, then keeps passing over as a sheen.
    const scan = time * 90;
    const sheen = (time * 26) % 90;
    LOGO.forEach((line, row) => {
      [...line].forEach((char, col) => {
        const glyph = GLYPHS[char];
        const position = col + row * 2;
        if (!glyph || position > scan) return;
        const heat = Math.max(1 - (scan - position) / 14, 1 - Math.abs(sheen - position) / 5, 0);
        ctx.fillStyle = rgba(hue(col / COLS).map((c) => Math.round(c + (255 - c) * heat * 0.8)), 0.8 + heat * 0.2);
        // The extra half pixel closes hairline seams between neighbouring cells.
        ctx.fillRect(
          (col + 1.5 + glyph[0]) * CELL_W, (row + glyph[1]) * CELL_H,
          glyph[2] * CELL_W + (glyph[2] === 1 ? 0.5 : 0), glyph[3] * CELL_H + (glyph[3] === 1 ? 0.5 : 0),
        );
      });
    });

    const middle = LOGO_H + 55;
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = rgba(hue(0.2), 0.6);
    sine(LOGO_H + 16, time, 1);
    ctx.strokeStyle = rgba(hue(0.6), 0.6);
    sine(H - 6, time, -1);

    const open = easeOut((time - 0.25) / 0.5);
    for (let i = 0; i < COLS; i++) {
      const pulse = 0.66 + 0.34 * Math.sin(time * 7 + i * 0.9) * Math.sin(time * 3.1 + i * 0.37);
      const colour = hue(i / (COLS - 1));
      const segments = Math.max(1, Math.round(BASE_LEVELS[i] * pulse * open * 0.9));
      for (let s = 0; s < segments; s++) {
        ctx.fillStyle = rgba(colour, 0.8 - s * 0.06);
        ctx.fillRect(i * CELL_W + 1.5, middle - (s + 1) * SEGMENT, CELL_W - 3, SEGMENT - 1);
        ctx.fillStyle = rgba(colour, 0.34 - s * 0.034);
        ctx.fillRect(i * CELL_W + 1.5, middle + 1 + s * SEGMENT, CELL_W - 3, SEGMENT - 1);
      }
    }
  }

  if (still) {
    draw(2.2);
  } else {
    const frame = () => {
      draw((performance.now() - start) / 1000);
      if (canvas.isConnected) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
  return canvas;
}
