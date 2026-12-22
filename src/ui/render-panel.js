/** render-panel.js: the frame, the file, and the button that makes it. */
import { h, fill, chooseFiles, clock, fileName, saveBlob } from './dom.js';
import { button, slider, toggle, words } from './controls.js';
import { OUTPUT } from '../core/schema.js';
import { describe, formatBytes } from '../export/spec.js';

const canPick = () => 'showSaveFilePicker' in window;

export function renderPanel(studio) {
  const parts = [];
  const add = (node) => { parts.push(node); return node; };
  const out = (key) => ({
    get: () => studio.project.output[key],
    set: (value) => studio.store.edit((p) => { p.output[key] = value; }, { tag: key }),
  });
  const choice = (key, titles, label = OUTPUT[key].label) => add(words({ options: OUTPUT[key].options, label, titles, ...out(key) }));

  let scope = 'all';
  let seconds = 15;
  const several = () => studio.project.tracks.length > 1;
  const range = () => {
    const end = studio.player.duration;
    if (scope !== 'part') return { start: 0, end };
    const start = Math.min(studio.time, Math.max(0, end - 1));
    return { start, end: Math.min(end, start + seconds) };
  };
  const length = () => {
    if (scope === 'set') return studio.project.tracks.reduce((sum, t) => sum + t.duration, 0);
    const r = range();
    return r.end - r.start;
  };

  const what = h('div.words');
  const lengthRow = add(slider({ rule: { min: 3, max: 90, value: 15, integer: true, unit: ' s' }, label: 'from here, for', get: () => seconds, set: (v) => { seconds = v; lengthRow.sync(); draw(); } }));
  const facts = h('p.facts');
  const trouble = h('p.hint');
  const go = h('button.word.go', { type: 'button', onclick: () => start() }, 'render video');

  const scopes = [['all', 'whole track'], ['part', 'a part'], ['set', 'whole set']].map(([id, label]) => [id, h('button.word', { type: 'button', role: 'radio', onclick: () => { scope = id; draw(); } }, label)]);
  fill(what, h('span.name', {}, 'length'), h('div.options', {}, scopes.map(([, word]) => word)));

  const draw = () => {
    if (scope === 'set' && !several()) scope = 'all';
    for (const [id, word] of scopes) {
      word.setAttribute('aria-checked', String(scope === id));
      word.hidden = id === 'set' && !several();
    }
    lengthRow.hidden = scope !== 'part';
    tell();
  };

  const tell = () => {
    const ready = studio.mode === 'track' || Boolean(studio.job);
    go.disabled = !ready || Boolean(studio.busy);
    const d = describe(studio.project.output, Math.max(0, length() || 0));
    facts.textContent = ready
      ? `${d.width} × ${d.height}, ${clock(length())}, about ${formatBytes(d.estimatedBytes)}`
      : studio.busy ? 'Listening to the track.' : studio.silent ? 'This track’s sound isn’t here. Open its file to render.' : 'Open a track first. A render needs the audio file.';
    if (ready) check(studio.project.output);
  };

  // Ask the encoder about each new setting, so a size it can't do is known up front.
  let asked = '';
  const check = async ({ aspect, size, fps, quality }) => {
    const key = [aspect, size, fps, quality].join();
    if (key !== asked) {
      asked = key;
      trouble.textContent = '';
      const { probe } = await import('../export/exporter.js');
      const answer = await probe({ aspect, size, fps, quality }).catch((error) => ({ reason: error.message }));
      if (key === asked) trouble.textContent = answer.supported ? '' : answer.reason;
    }
    go.disabled = Boolean(trouble.textContent || studio.busy) || !(studio.mode === 'track' || studio.job);
  };

  const start = async () => {
    const { track } = studio;
    const name = `${fileName(scope === 'set' ? 'set' : track.artist, scope === 'set' ? '' : track.title)}.mp4`;
    // Hold still while the save dialog is up: "from here" means where it was pressed.
    const { playing } = studio.player;
    studio.player.pause();
    const part = range();
    let destination = null;
    if (canPick()) {
      try {
        destination = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }] });
      } catch (error) {
        if (error.name === 'AbortError') {
          if (playing) studio.player.play();
          return;
        }
        // Blocked by the browser: collect it in memory and download it instead.
      }
    }
    const result = await studio.render({ scope, range: part, destination });
    if (result?.blob) saveBlob(result.blob, name);
  };

  const node = h('div.panel-body', {},
    choice('aspect'), choice('size'), choice('fps', {}, 'frames'), choice('quality'),
    choice('titles', { osd: 'on-screen display' }), choice('titlesFor', { intro: 'at each end' }, 'shown'),
    add(toggle({ label: OUTPUT.titlesInSignal.label, ...out('titlesInSignal') })),
    several() && add(toggle({ label: OUTPUT.tracklist.label, ...out('tracklist') })),
    what, lengthRow, facts, trouble,
    h('div.options', {}, go, button('save a still', async () => {
      const blob = await studio.still();
      if (blob) saveBlob(blob, `${fileName(studio.track?.artist, studio.track?.title || 'avatar')} ${clock(studio.time).replace(/:/g, '.')}.png`);
    })),
    h('p.caption', {}, 'project'),
    h('div.options', {},
      button('save', () => saveBlob(studio.projectFile(), `${fileName(studio.track?.title || 'avatar')}.json`)),
      button('open', async () => { const [f] = await chooseFiles('.json,application/json'); if (f) studio.openProject(f); }),
      button('start over', () => studio.startOver())),
  );
  node.sync = () => { for (const part of parts) part.sync(); draw(); };
  node.live = () => { if (scope === 'part') tell(); };
  node.sync();
  return node;
}
