/**
 * syntax.js — editor-style highlighting for the boot terminal.
 * Colours live in main.css as --syn-* so the text and canvases share them.
 */

// First match wins, so specific tokens come before general ones.
const RULES = [
  ['comment', /\/\/.*$/],
  ['string', /"[^"]*"|\|[^|]{16}\|/],
  ['number', /\b0x[0-9A-Fa-f]+/],
  ['ok', /\[PASSED\]|\b(?:OK|ACK|ESTABLISHED)\b/],
  ['type', /\[[A-Z_]+\]/],
  ['func', /\b[a-z]\w*(?=\()/],
  ['keyword', /\b(?:running|Detecting|Loading)\b/],
  ['type', /\b[A-Z]{2,}[A-Z0-9]*(?:[-_][A-Z0-9]+)*\b/],
  ['number', /(?<![\w-])[vr]?-?\d+(?:[.,]\d+)*(?:\s?(?:kHz|Hz|dB|ms|µs|fps|Mbps|px|K\+?|%|x)(?!\w))?/],
  ['punct', /[^\w\s"]+/], // not quotes: they may open a string
];
const TOKEN = new RegExp(RULES.map(([, rule]) => `(${rule.source})`).join('|'), 'g');
const HEX_ROW = /^([0-9a-f]{4})(: )((?:[0-9A-F]{2} ?)+)(\s+)(\|.*\|)$/;

/** Split plain text into segments: strings, or { text, tone }. Never alters the text. */
export function highlight(text) {
  const hex = text.match(HEX_ROW);
  if (hex) {
    return [
      { text: hex[1], tone: 'key' }, { text: hex[2], tone: 'punct' },
      { text: hex[3], tone: 'number' }, hex[4], { text: hex[5], tone: 'string' },
    ];
  }
  const segments = [];
  let end = 0;
  for (const match of text.matchAll(TOKEN)) {
    if (match.index > end) segments.push(text.slice(end, match.index));
    const rule = match.slice(1).findIndex((group) => group !== undefined);
    segments.push({ text: match[0], tone: RULES[rule][0] });
    end = match.index + match[0].length;
  }
  if (end < text.length) segments.push(text.slice(end));
  return segments;
}

const SPECTRUM = ['string', 'key', 'func', 'keyword', 'number', 'type'];

function parseHex(value) {
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i)?.[1];
  return hex ? [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) : null;
}

/** Returns u (0..1) → [r, g, b] across the syntax colours, for the canvases. */
export function syntaxGradient(element, fallback) {
  const style = getComputedStyle(element);
  const stops = SPECTRUM.map((name) => parseHex(style.getPropertyValue(`--syn-${name}`)) ?? fallback);
  return (u) => {
    const position = Math.max(0, Math.min(1, u)) * (stops.length - 1);
    const index = Math.min(stops.length - 2, Math.floor(position));
    const mix = position - index;
    return stops[index].map((c, i) => Math.round(c + (stops[index + 1][i] - c) * mix));
  };
}
