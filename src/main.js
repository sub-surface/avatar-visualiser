/** main.js: open the studio and put the interface around it. */
import { Studio } from './app/studio.js';
import { Shell } from './ui/shell.js';
import { bootWanted, openBoot } from './boot/screen.js';

const canvas = document.getElementById('stage');
const root = document.getElementById('app');

// The boot sequence goes up first; the studio gets ready behind it.
const intro = bootWanted() ? openBoot(root) : null;

async function open() {
  // Titles and sleeves are drawn to canvas, which won't wait for a font by itself.
  const fonts = Promise.all(['italic 20px "DM Serif Display"', '400 20px "DM Mono"', '500 20px "DM Mono"'].map((f) => document.fonts.load(f)));
  await Promise.race([fonts, new Promise((resolve) => setTimeout(resolve, 1500))]).catch(() => {});

  const studio = new Studio(canvas);
  studio.covered = Boolean(intro);
  const shell = new Shell(studio, root);
  if (!studio.project.tracks.length && studio.firstVisit) studio.setAttract(true);
  shell.layout();
  intro?.attach(studio);
  await studio.start();
  requestAnimationFrame(() => document.body.classList.add('ready'));
  await studio.restore();
  document.fonts.ready.then(() => { studio.stage.artwork.key = ''; studio.dirty = 10; });
  if (import.meta.env?.DEV || new URLSearchParams(location.search).has('debug')) window.avatar = { studio, shell };
}

open().catch((error) => {
  console.error(error);
  intro?.abort();
  const webgl = Boolean(document.createElement('canvas').getContext('webgl2'));
  root.replaceChildren(Object.assign(document.createElement('p'), {
    className: 'failure',
    textContent: webgl ? 'Something went wrong while starting. Reloading may help.' : 'avatar needs WebGL 2, which this browser or graphics card doesn’t offer.',
  }));
  document.body.classList.add('ready');
});
