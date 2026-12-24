/**
 * screen.js: the boot sequence in front of the studio: the prompt, the keys that
 * skip it, and whether to show it at all. boot.js draws the sequence itself.
 *
 * The prompt is more than decoration: browsers keep audio muted until the first
 * key or click, so without it the boot sounds and chord are silent.
 */
import { REVISION } from 'three';
import { h } from '../ui/dom.js';
import { BootScreen } from './boot.js';

const KEY = 'avatar_boot';
export const BOOT_CHANGED = 'avatar:boot';

/** A device preference, not part of a project, so it lives by itself. */
export function bootWanted(storage) {
  try { return (storage ?? localStorage).getItem(KEY) !== 'off'; } catch { return true; }
}

export function setBootWanted(on, storage) {
  try {
    const store = storage ?? localStorage;
    if (on) store.removeItem(KEY);
    else store.setItem(KEY, 'off');
  } catch { /* storage blocked: it just shows again */ }
  globalThis.dispatchEvent?.(new Event(BOOT_CHANGED));
}

const safeStorage = () => { try { return window.localStorage; } catch { return null; } };

/**
 * Put the prompt up over the page. Call `attach(studio)` once there is one, or
 * `abort()` if there never will be.
 */
export function openBoot(app) {
  let studio = null;
  let settle;
  const studioReady = new Promise((resolve) => { settle = resolve; });

  const terminal = h('div', { id: 'bootTerminal' });
  const never = h('input', { type: 'checkbox', onchange: () => setBootWanted(!never.checked) });
  const touch = window.matchMedia('(hover: none)').matches;
  const prompt = h('div', { id: 'bootStartPrompt' },
    h('div.dos-input', {},
      h('span.syn-key', {}, 'SUB-SURFACE'), ' ', h('span.syn-type', {}, 'AVATAR'), h('br'),
      h('span.syn-comment', {}, 'Real-time Audio Visualiser'), h('br'),
      h('span.syn-keyword', {}, '────────────────────────')),
    h('div.dos-input.dos-ask', {}, touch ? 'Tap ' : 'Press ', h('span.syn-string', {}, touch ? 'anywhere' : 'any key'), ' to continue', h('span.syn-punct', {}, '...'), h('span.dos-caret', {}, '_')));
  const controls = h('div', { id: 'bootSkip' },
    h('span.syn-key', {}, touch ? '[tap]' : '[click]'), ' next   ',
    h('button', { type: 'button', id: 'bootSkipNow' }, h('span.syn-number', {}, touch ? '[x]' : '[s]'), ' skip'),
    h('label', { id: 'bootNever' }, never, h('span', {}, 'don’t show again')));
  const screen = h('div', { id: 'bootScreen' }, terminal, prompt, controls);

  document.body.append(screen);
  document.body.classList.add('ready');
  app.inert = true;

  const boot = new BootScreen(terminal, {
    gl: () => studio?.stage.renderer.getContext() ?? null,
    still: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  });
  let started = false;
  let skipped = false;

  const finish = async () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('dragenter', onDrag);
    setTimeout(() => boot.audio.close(), 500); // let the last beep ring out
    const ready = await studioReady;
    if (ready) {
      ready.covered = false;
      if (!skipped) ready.greet({ sweep: true });
    }
    app.inert = false;
    screen.classList.add('done');
    setTimeout(() => screen.remove(), 900);
  };
  const start = () => {
    if (started) return;
    started = true;
    prompt.hidden = true;
    screen.classList.add('on');
    boot.run(screen, { three: REVISION, storage: safeStorage() })
      .catch((error) => console.warn('Boot sequence error:', error))
      .finally(finish);
  };
  const skip = () => {
    skipped = true;
    boot.skip();
    start();
  };
  // Someone dragging a file in wants the app, now.
  function onDrag(event) {
    if (event.dataTransfer?.types.includes('Files')) skip();
  }
  function onKey(event) {
    // Leave reload, devtools and other browser shortcuts working.
    if (event.ctrlKey || event.metaKey || event.altKey || /^F\d+$/.test(event.key)) return;
    event.stopImmediatePropagation(); // the app's own shortcuts wait their turn
    if (event.key === 'Tab') return;
    if ((event.key === ' ' || event.key === 'Enter') && controls.contains(event.target)) return; // press what's focused
    event.preventDefault();
    if (event.code === 'KeyS' || event.key === 's' || event.key === 'S' || event.key === 'Escape') skip();
    else start();
  }

  screen.addEventListener('click', (event) => {
    if (event.target.closest('#bootNever')) return;
    if (event.target.closest('#bootSkipNow')) skip();
    else if (started) boot.advance();
    else start();
  });
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('dragenter', onDrag);

  return {
    attach(value) {
      studio = value;
      settle(value);
    },
    abort() {
      settle(null);
      skip();
      screen.remove();
    },
  };
}
