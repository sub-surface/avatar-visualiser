/** shortcuts.js: the keyboard, and the page that explains it. */
import { h, clock, fileName, saveBlob } from './dom.js';
import { button, toggle } from './controls.js';
import { BOOT_CHANGED, bootWanted, setBootWanted } from '../boot/screen.js';

const KEYS = [
  ['space', 'play or pause'],
  ['← →', 'five seconds; with shift, one bar'],
  ['c', 'cut here, on the nearest beat'],
  ['backspace', 'remove this cut'],
  ['1 to 9', 'show that scene'],
  ['r', 'shuffle the scene'],
  ['s', 'save a still'],
  ['h', 'hide everything'],
  ['f', 'full screen'],
  ['ctrl z', 'undo; with shift, redo'],
  ['esc', 'close what’s open'],
];

export function helpDialog() {
  const boot = toggle({ label: 'boot sequence', get: bootWanted, set: setBootWanted });
  window.addEventListener(BOOT_CHANGED, () => boot.sync());
  const dialog = h('dialog', { 'aria-label': 'about', onclick: (event) => { if (event.target === dialog) dialog.close(); } },
    h('div', {},
      h('h2', {}, 'avatar'),
      h('p', {}, 'Give it a track. It listens for the tempo and the sections, then cuts between your scenes on the beat. Change anything while it plays: what you see is what you edit, and what you render.'),
      h('dl', {}, KEYS.map(([key, what]) => [h('dt', {}, key), h('dd', {}, what)])),
      h('p.hint', {}, 'Drag the picture to turn it, scroll to move closer. Drop in artwork, a glb model, or a saved project. Scroll over the waveform to zoom; double-click it to cut. Nothing you open leaves this computer.'),
      boot,
      button('close', () => dialog.close())));
  return dialog;
}

const typing = (target) => target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || (target.tagName === 'INPUT' && !['range', 'checkbox', 'color', 'button'].includes(target.type));

export function installShortcuts(shell) {
  const { studio } = shell;
  const { player } = studio;
  const step = (event, direction) => {
    const bar = studio.track ? 240 / studio.track.bpm : 2;
    player.seek(player.time + direction * (event.shiftKey ? bar : 5));
  };

  // Space presses the focused button for someone working by keyboard. After a
  // click it should just play, not press whatever was clicked last again.
  let pointed = true;
  window.addEventListener('pointerdown', () => { pointed = true; }, true);

  window.addEventListener('keydown', async (event) => {
    if (event.key === 'Tab') pointed = false;
    if (shell.help.open || event.defaultPrevented) return;
    const { target } = event;
    if (typing(target)) return;
    if (event.key === 'Escape') {
      if (studio.job) return;
      if (shell.open) shell.close();
      else if (shell.hidden) shell.hide(false);
      else shell.directing(false);
      return;
    }
    const command = event.ctrlKey || event.metaKey;
    if (command && !event.altKey && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) studio.store.redo(); else studio.store.undo();
      return;
    }
    if (command && !event.altKey && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      studio.store.redo();
      return;
    }
    // Leave the browser's own shortcuts alone.
    if (command || event.altKey || studio.job) return;
    const range = target.tagName === 'INPUT';
    switch (event.key) {
      case ' ':
        if (!pointed && target.closest('button, summary')) return;
        event.preventDefault();
        player.toggle();
        return;
      case 'ArrowLeft': case 'ArrowRight':
        if (range || target.closest('[role=radiogroup]')) return;
        event.preventDefault();
        step(event, event.key === 'ArrowLeft' ? -1 : 1);
        return;
      case 'Backspace': case 'Delete':
        if (studio.mode === 'track' && studio.track.clips.length) { event.preventDefault(); shell.removeCut(); }
        return;
      default:
    }
    if (event.repeat) return;
    const key = event.key.toLowerCase();
    if (/^[1-9]$/.test(key)) {
      const scene = studio.project.scenes[Number(key) - 1];
      if (scene) studio.showScene(scene.id);
    } else if (key === 'c') shell.cut(studio.time);
    else if (key === 'r') studio.reshuffle();
    else if (key === 'h') shell.hide();
    else if (key === '?') shell.help.showModal();
    else if (key === 'f') {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen().catch(() => {});
    } else if (key === 's') {
      const blob = await studio.still();
      if (blob) saveBlob(blob, `${fileName(studio.track?.artist, studio.track?.title || 'avatar')} ${clock(studio.time).replace(/:/g, '.')}.png`);
    }
  });
}
