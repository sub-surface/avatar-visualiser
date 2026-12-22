/**
 * controls.js: the handful of controls every panel is made of. Each returns an
 * element with `sync(scene)`, so a panel can follow the playhead without rebuilding.
 */
import { h } from './dom.js';
import { MOD_SOURCES, SCENE } from '../core/schema.js';
import { MAX_MODS } from '../core/project.js';

const places = (rule) => (rule.integer ? 0 : rule.max - rule.min > 40 ? 0 : 2);
const show = (rule, value) => `${Number(value).toFixed(places(rule)).replace(/^-0(\.0+)?$/, '0$1')}${rule.unit ?? ''}`;

/**
 * One line: name, value, hairline track. Drag, arrow keys, type a number, or
 * double-click to reset.
 */
export function slider({ rule, label = rule.label, get, set, onroute = null }) {
  const input = h('input', {
    type: 'range', min: rule.min, max: rule.max, step: rule.integer ? 1 : 'any', 'aria-label': label,
    oninput: () => set(+Number(input.value).toFixed(rule.max - rule.min > 40 ? 1 : 3)),
    ondblclick: () => { set(rule.value); node.sync(); },
  });
  const value = h('button.value', { type: 'button', title: 'type a number', onclick: () => edit() });
  const tick = h('i.tick', { 'aria-hidden': 'true' });
  const route = onroute && h('button.route', { type: 'button', title: `move ${label} with the music`, 'aria-label': `modulate ${label}`, onclick: () => onroute(node) }, '~');
  const node = h('div.row', {}, h('span.name', {}, label), route, value, h('div.track', {}, input, tick));

  const edit = () => {
    const box = h('input.type', { type: 'text', inputMode: 'decimal', value: String(+Number(get()).toFixed(3)), 'aria-label': label });
    let closed = false; // taking the box away blurs it, which would land here again
    const done = (keep) => {
      if (closed) return;
      closed = true;
      const n = Number(box.value);
      if (keep && box.value.trim() && Number.isFinite(n)) set(Math.min(rule.max, Math.max(rule.min, rule.integer ? Math.round(n) : n)));
      box.replaceWith(value);
      node.sync();
    };
    box.addEventListener('blur', () => done(true));
    box.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') done(true);
      if (event.key === 'Escape') { event.stopPropagation(); done(false); }
    });
    value.replaceWith(box);
    box.focus();
    box.select();
  };
  node.sync = () => {
    const v = get();
    if (document.activeElement !== input || Number(input.value) !== v) input.value = v;
    value.textContent = show(rule, v);
    node.style.setProperty('--at', (v - rule.min) / (rule.max - rule.min));
    node.style.setProperty('--zero', rule.min < 0 ? -rule.min / (rule.max - rule.min) : 0);
  };
  /** Live position of a modulated value. */
  node.live = (v) => {
    tick.style.transform = `translateX(${(((v - rule.min) / (rule.max - rule.min)) * node.trackWidth).toFixed(1)}px)`;
  };
  node.measure = () => { node.trackWidth = node.querySelector('.track').clientWidth; };
  node.sync();
  return node;
}

/** Words in a line, one of them lit. */
export function words({ options, get, set, label = '', titles = {} }) {
  const buttons = options.map((option) => h('button.word', {
    type: 'button', role: 'radio', onclick: () => { set(option); node.sync(); },
  }, titles[option] ?? option));
  const node = h('div.words', { role: 'radiogroup', 'aria-label': label }, label && h('span.name', {}, label), h('div.options', {}, buttons));
  node.sync = () => {
    const now = String(get());
    buttons.forEach((b, i) => b.setAttribute('aria-checked', String(options[i]) === now));
  };
  node.sync();
  return node;
}

export function toggle({ label, get, set }) {
  const node = h('button.toggle', { type: 'button', role: 'switch', onclick: () => { set(!get()); node.sync(); } }, h('span.name', {}, label), h('i', { 'aria-hidden': 'true' }));
  node.sync = () => node.setAttribute('aria-checked', String(Boolean(get())));
  node.sync();
  return node;
}

/** Pictures to choose from, with the chosen one named above them. */
export function tiles({ options, folder, get, set, titles = {}, label }) {
  const caption = h('p.caption', { 'aria-live': 'polite' });
  const buttons = options.map((option) => h('button.tile', {
    type: 'button', role: 'radio', title: titles[option] ?? option, 'aria-label': titles[option] ?? option,
    onclick: () => { set(option); node.sync(); },
    onpointerenter: () => { caption.textContent = titles[option] ?? option; },
    onpointerleave: () => node.sync(),
  }, ['none', 'custom'].includes(option) || !folder ? h('span', {}, titles[option] ?? option) : h('img', {
    src: `./assets/${folder}/${option}.jpg`, alt: '', loading: 'lazy', draggable: false,
    onerror: (event) => event.target.replaceWith(h('span', {}, titles[option] ?? option)),
  })));
  const node = h('div.tiles', { role: 'radiogroup', 'aria-label': label }, caption, h('div.grid', {}, buttons));
  node.sync = () => {
    const now = get();
    caption.textContent = titles[now] ?? now;
    buttons.forEach((b, i) => b.setAttribute('aria-checked', options[i] === now));
  };
  node.sync();
  return node;
}

export function colour({ label, get, set }) {
  const input = h('input', { type: 'color', 'aria-label': label, oninput: () => { set(input.value); node.sync(); } });
  const code = h('span.value');
  const node = h('label.colour', {}, input, h('span.name', {}, label), code);
  node.sync = () => {
    input.value = get();
    code.textContent = get().slice(1);
    node.style.setProperty('--c', get());
  };
  node.sync();
  return node;
}

export const button = (label, onclick, props = {}) => h('button.word', { type: 'button', onclick, ...props }, label);

export function more(children, open = false) {
  const node = h('details.more', { open }, h('summary', {}, 'more'), children);
  return node;
}

/**
 * The little routing editor under a slider: which part of the music moves it, and
 * how far.
 */
export function routeEditor({ key, getMods, setMods, onclose }) {
  const body = h('div.routes');
  const change = (fn, tag) => { setMods(fn(getMods().map((m) => ({ ...m }))), tag); };
  // Routes are found by what they join, never by position: undo can reorder them.
  const find = (list, src) => list.find((m) => m.src === src && m.dst === key);
  let shown = '';
  let rows = [];
  const draw = () => {
    const mods = getMods();
    const mine = mods.filter((m) => m.dst === key);
    const used = new Set(mine.map((m) => m.src));
    shown = [...used, mods.length >= MAX_MODS].join();
    rows = [];
    body.replaceChildren(
      ...mine.map((m) => {
        const row = slider({
          rule: { min: -1, max: 1, value: 0.2, label: m.src }, label: m.src,
          get: () => find(getMods(), m.src)?.amt ?? 0,
          set: (v) => { change((list) => { const route = find(list, m.src); if (route) route.amt = +v.toFixed(3); return list; }, `route-${key}-${m.src}`); row.sync(); },
        });
        rows.push(row);
        row.querySelector('.name').after(h('button.route.off', { type: 'button', title: 'remove', 'aria-label': `stop ${m.src} moving this`, onclick: () => { change((list) => list.filter((r) => r.src !== m.src || r.dst !== key)); draw(); } }, '×'));
        return row;
      }),
      h('div.options', {}, mods.length >= MAX_MODS && !mine.length
        ? h('span.hint', {}, `all ${MAX_MODS} routes are in use`)
        : MOD_SOURCES.filter((s) => !used.has(s)).map((src) => button(src, () => { if (getMods().length < MAX_MODS) change((list) => [...list, { src, dst: key, amt: 0.2 }]); draw(); }))),
      h('button.word.close', { type: 'button', onclick: onclose }, 'done'),
    );
  };
  body.sync = () => {
    const mods = getMods();
    const now = [...new Set(mods.filter((m) => m.dst === key).map((m) => m.src)), mods.length >= MAX_MODS].join();
    if (now !== shown) draw(); else for (const row of rows) row.sync();
  };
  draw();
  return body;
}

export const ruleFor = (key) => SCENE[key];
