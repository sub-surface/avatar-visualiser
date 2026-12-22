/** music-panel.js: where sound comes from: files, a SoundCloud link, or live. */
import { h, fill, chooseFiles, clock } from './dom.js';
import { button } from './controls.js';
import { LiveInput } from '../audio/live.js';
import { lookUp, mountPlayer } from '../audio/soundcloud.js';

const AUDIO = 'audio/*,.mp3,.wav,.flac,.ogg,.opus,.m4a,.aac,.aiff';

export const openAudio = async (studio, options) => {
  studio.player.ensureContext(); // now, while the click still counts as permission
  const files = await chooseFiles(AUDIO, true);
  if (!files.length) return;
  studio.wantPlay = true;
  await studio.addTracks(files, options);
};

export function musicPanel(studio) {
  const list = h('ol.tracks');
  const details = h('div.fields');
  const found = h('div.found');
  const live = h('div.options');
  let detailsFor = null;
  let remote = null;
  let listened = false;

  const field = (key, label, max) => {
    const input = h('input', { type: 'text', maxLength: max, placeholder: label, 'aria-label': label, spellcheck: false, oninput: () => studio.track && studio.editTrack(studio.track.id, { [key]: input.value }, key) });
    input.key = key;
    return input;
  };
  const fields = [field('title', 'title', 80), field('artist', 'artist', 80), field('genre', 'genre', 40)];

  const link = h('input', { type: 'url', placeholder: 'paste a soundcloud link', 'aria-label': 'soundcloud link', spellcheck: false, inputMode: 'url' });
  const form = h('form.link', {
    noValidate: true,
    onsubmit: async (event) => {
      event.preventDefault();
      if (!link.value.trim()) return;
      fill(found, h('p.hint', {}, 'looking it up'));
      try {
        showFound(await lookUp(link.value));
      } catch (error) {
        fill(found, h('p.hint', {}, error.message));
      }
    },
  }, link, h('button.word', { type: 'submit' }, 'fetch'));

  /** Use the names, link and sleeve on a track. */
  const dress = async (track, info) => {
    studio.editTrack(track.id, { title: info.title.slice(0, 80), artist: info.artist.slice(0, 80), link: info.link });
    if (info.art) await studio.setArt(info.art, track.id);
  };

  function showFound(info) {
    const cover = info.art && h('img', { alt: '', src: URL.createObjectURL(info.art), onload: (e) => URL.revokeObjectURL(e.target.src) });
    const player = h('div.player');
    fill(found, 
      h('div.sleeve', {}, cover, h('div', {}, h('strong', {}, info.title), h('span', {}, info.artist))),
      h('p.hint', {}, `SoundCloud shares the name and the sleeve, not the audio. Add the file to render a video${LiveInput.tabSupported ? ', or play it here and let the picture listen' : ''}.`),
      h('div.options', {},
        button('add the file', async () => {
          studio.player.ensureContext();
          const files = await chooseFiles(AUDIO);
          if (!files.length) return;
          studio.wantPlay = true;
          const id = await studio.addTracks(files);
          const track = studio.project.tracks.find((t) => t.id === id);
          if (track) await dress(track, info);
          fill(found);
        }),
        studio.track && button('use on this track', async () => { await dress(studio.track, info); fill(found); }),
        LiveInput.tabSupported && button('play it here', async () => {
          try {
            studio.player.pause();
            unplug();
            remote = await mountPlayer(player, info.link);
            if (info.art) await studio.setArt(info.art);
            listened = await listen('tab');
            remote?.play();
          } catch (error) {
            studio.notice(error.message);
          }
        })),
      player,
    );
  }

  /** Take SoundCloud's player away again. */
  const unplug = () => {
    remote?.remove();
    remote = null;
    listened = false;
  };

  const listen = async (kind) => {
    studio.player.pause();
    let on = false;
    try {
      on = await studio.live.start(kind);
      if (on) {
        studio.setAttractOff();
        studio.session.reset();
        studio.emit('mode');
      }
    } catch (error) {
      studio.notice(error.message);
    }
    drawLive();
    return on;
  };

  let liveKey = null;
  const drawLive = () => {
    const key = studio.live.kind ?? 'off';
    if (key === liveKey) return;
    liveKey = key;
    fill(live, ...(studio.live.active
      ? [h('span.hint', {}, studio.live.kind === 'tab' ? 'listening to a tab' : 'listening to the input'), button('stop', () => { studio.live.stop(); studio.emit('mode'); drawLive(); })]
      : [
        button('microphone or line in', () => listen('mic')),
        LiveInput.tabSupported && button('another tab', () => listen('tab')),
      ].filter(Boolean)));
  };

  let listKey = '';
  const drawTracks = () => {
    const { tracks, trackId } = studio.project;
    const key = JSON.stringify([trackId, tracks.map((t) => [t.id, t.title, t.duration])]);
    if (key === listKey) return;
    listKey = key;
    list.hidden = tracks.length < 2;
    const { act } = document.activeElement?.dataset ?? {};
    fill(list, ...tracks.map((track, i) => h('li', { 'aria-current': track.id === trackId ? 'true' : null },
      h('button.word', { type: 'button', 'data-act': `go ${track.id}`, onclick: () => { studio.wantPlay = studio.player.playing; studio.selectTrack(track.id); } }, track.title || 'untitled'),
      h('span.value', {}, track.duration ? clock(track.duration) : ''),
      i > 0 && h('button.route', { type: 'button', 'data-act': `up ${track.id}`, 'aria-label': `move ${track.title} up`, title: 'move up', onclick: () => studio.store.edit((p) => { const [t] = p.tracks.splice(i, 1); p.tracks.splice(i - 1, 0, t); }) }, '↑'),
      h('button.route.off', { type: 'button', 'aria-label': `remove ${track.title}`, title: 'remove', onclick: () => studio.removeTrack(track.id) }, '×'))));
    // Someone on the keyboard keeps their place.
    if (act) ([...list.querySelectorAll('button')].find((b) => b.dataset.act === act) ?? list.querySelector('button'))?.focus();
  };

  const node = h('div.panel-body', {},
    list,
    details,
    h('div.options', {},
      button('open files', () => openAudio(studio)),
      button('add to the set', () => openAudio(studio, { append: true })),
      button('sleeve', async () => { const [f] = await chooseFiles('image/*'); if (f) studio.setArt(f); })),
    h('p.caption', {}, 'soundcloud'), form, found,
    h('p.caption', {}, 'listen live'), live,
  );
  /** Playing something from SoundCloud, so closing the panel mustn't take it away. */
  node.busy = () => Boolean(remote);
  node.sync = () => {
    if (remote && (studio.player.playing || (listened && !studio.live.active))) unplug();
    drawTracks();
    const { track } = studio;
    if ((track?.id ?? null) !== detailsFor || !details.childElementCount) {
      detailsFor = track?.id ?? null;
      fill(details, ...(track ? fields : []));
    }
    for (const input of fields) if (document.activeElement !== input) input.value = track?.[input.key] ?? '';
    drawLive();
  };
  node.dispose = unplug;
  node.sync();
  return node;
}
