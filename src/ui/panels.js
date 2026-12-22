/** panels.js: one small panel per word in the bar. Each edits the scene on screen. */
import { h, fill, chooseFiles } from './dom.js';
import { button, colour, more, routeEditor, slider, tiles, toggle, words } from './controls.js';
import { FIELD_STYLES, FIELDS, FINISHES, LOOKS, MOTIONS, OBJECTS, SCENE, SHOTS, SIGNAL, WORLDS } from '../core/schema.js';
import { OBJECT_INFO } from '../stage/objects/info.js';
import { PALETTES, PRESETS, presetScene, shuffleScene } from '../core/presets.js';

const IMAGES = 'image/*';
const MODELS = '.glb,.gltf,.bin,.obj,.mtl,.stl,.dae,.png,.jpg,.jpeg,.tga';
export const slug = (name) => name.replace(/[^a-z0-9]+/g, '-');
const SHOT_WORDS = { auto: 'best' };

/** Rebuild only when `key` changes: a button replaced mid-press never gets its click. */
const onlyWhen = (key, build) => {
  let last;
  return () => {
    const now = key();
    if (now === last) return;
    last = now;
    build();
  };
};

/** Everything a panel needs, bound to the scene being edited. */
function binder(studio) {
  // The scene being worked on, when that has to outlast the shot: a drag, a word
  // half typed, a colour picker left open.
  const held = { id: null };
  const scene = () => studio.project.scenes.find((s) => s.id === held.id) ?? studio.scene;
  return {
    held, scene,
    get: (key) => () => scene()[key],
    set: (key) => (value) => {
      // Touching any part of a look makes it your own.
      const own = SCENE[key].group === 'look' && key !== 'look' ? { look: 'custom' } : {};
      studio.editScene({ [key]: value, ...own }, key, scene().id);
    },
  };
}

export function buildPanel(name, studio) {
  const bind = binder(studio);
  const parts = [];
  const live = new Map();
  let openRoute = null;

  const add = (node) => { if (node.sync) parts.push(node); return node; };
  const closeRoute = () => { openRoute?.editor.remove(); openRoute = null; };
  const number = (key) => {
    const node = add(slider({
      rule: SCENE[key], get: bind.get(key), set: bind.set(key),
      onroute: SCENE[key].mod ? (row) => {
        const again = openRoute?.key === key;
        closeRoute();
        if (again) return;
        const editor = routeEditor({
          key,
          getMods: () => bind.scene().mods,
          setMods: (mods, tag) => studio.editScene({ mods }, tag, bind.scene().id),
          onclose: closeRoute,
        });
        openRoute = { key, editor, scene: bind.scene().id };
        row.after(editor);
      } : null,
    }));
    live.set(key, node);
    return node;
  };
  const choice = (key, options, titles) => add(words({ options, label: SCENE[key].label, get: bind.get(key), set: bind.set(key), titles }));
  const flag = (key) => add(toggle({ label: SCENE[key].label, get: bind.get(key), set: bind.set(key) }));
  const rest = (...keys) => more(keys.map((key) => (SCENE[key].type === 'number' ? number(key) : SCENE[key].type === 'boolean' ? flag(key) : choice(key, SCENE[key].options))));

  const build = {
    object: () => {
      const mine = h('div.options');
      mine.sync = onlyWhen(() => [bind.scene().object === 'custom', studio.modelName, Boolean(studio.art)].join(), () => {
        const custom = bind.scene().object === 'custom';
        fill(mine,
          button(studio.modelName ? 'change model' : 'your own model', async () => { const f = await chooseFiles(MODELS, true); if (f.length) studio.openModel(f); }),
          button('label art', async () => { const [f] = await chooseFiles(IMAGES); if (f) studio.setArt(f); }),
          studio.art && button('remove art', () => studio.clearArt()),
          custom && studio.modelName && h('span.hint', {}, studio.modelName),
        );
      });
      mine.sync();
      return [
        add(tiles({ options: OBJECTS.filter((o) => o !== 'custom' || studio.modelName), folder: 'objects', label: 'object', get: bind.get('object'), set: bind.set('object'), titles: Object.fromEntries(OBJECTS.map((o) => [o, OBJECT_INFO[o].label])) })),
        add(mine),
        choice('finish', FINISHES, { native: 'as made' }),
        number('objectScale'), number('objectSpin'), number('objectReact'), number('objectGlitch'),
        rest('spinSync', 'objectX', 'objectY', 'objectZ', 'objectLift'),
      ];
    },
    field: () => [
      add(tiles({ options: FIELDS, folder: 'fields', label: 'field', get: bind.get('field'), set: bind.set('field') })),
      choice('source', SCENE.source.options),
      choice('style', FIELD_STYLES),
      number('displace'), number('fieldScale'), number('shape'), number('twist'), number('flow'), number('solid'),
      rest('rows', 'detail', 'weight', 'contrast', 'stereo', 'curl', 'symmetry', 'history', 'range', 'opacity', 'fieldLift'),
    ],
    colour: () => {
      const swatches = PALETTES.map(([ink, peak, base]) => h('button.swatch', {
        type: 'button', 'aria-label': `palette ${ink} ${peak} ${base}`, style: { '--ink': ink, '--peak': peak, '--base': base },
        onclick: () => studio.editScene({ ink, peak, base }, '', bind.scene().id),
      }));
      const row = h('div.swatches', {}, swatches);
      row.sync = () => swatches.forEach((node, i) => node.toggleAttribute('data-on', ['ink', 'peak', 'base'].every((k, j) => bind.scene()[k] === PALETTES[i][j])));
      row.sync();
      return [
        add(row),
        h('div.colours', {}, ['ink', 'peak', 'base'].map((key) => add(colour({ label: key, get: bind.get(key), set: bind.set(key) })))),
        h('div.options', {},
          button('swap', () => { const s = bind.scene(); studio.editScene({ ink: s.peak, peak: s.ink }, '', s.id); }),
          button('from the artwork', async () => {
            if (!studio.art) {
              const [f] = await chooseFiles(IMAGES);
              if (!f) return;
              await studio.setArt(f);
            }
            const [ink, peak, base] = studio.artPalette();
            studio.editScene({ ink, peak, base }, '', bind.scene().id);
          }),
          button('use in every scene', () => {
            const { ink, peak, base } = bind.scene();
            studio.store.edit((project) => { for (const s of project.scenes) Object.assign(s, { ink, peak, base }); });
          })),
        number('glow'), number('cycle'),
      ];
    },
    world: () => {
      const mine = h('div.options', {}, button('your own picture', async () => { const [f] = await chooseFiles(IMAGES); if (f) studio.setBackdrop(f); }));
      return [
        add(tiles({ options: WORLDS.filter((w) => w !== 'image' || studio.backdrop), folder: 'worlds', label: 'world', get: bind.get('world'), set: bind.set('world'), titles: { art: 'the artwork', image: 'your picture', aqua: 'pool', memory: 'system menu' } })),
        mine,
        number('worldAmount'), number('worldMotion'), number('worldReact'), number('fog'), number('light'),
        rest('lightAngle'),
      ];
    },
    look: () => [
      add(words({ options: [...Object.keys(LOOKS)], label: 'look', get: bind.get('look'), set: (v) => studio.setLook(v) })),
      choice('resolution', SCENE.resolution.options),
      choice('cadence', SCENE.cadence.options),
      number('bloom'), number('trails'), number('chroma'), number('noise'), number('scanlines'),
      rest('trailZoom', 'trailTurn', 'wobble', 'bits', 'dither', 'interlace', 'tracking', 'jitter', 'curve', 'vignette'),
    ],
    camera: () => [
      choice('shot', SHOTS, SHOT_WORDS),
      choice('motion', MOTIONS),
      h('p.hint', {}, 'Drag the picture to frame it yourself. Double-click it to go back.'),
      number('cameraAmount'), number('cameraSpeed'), number('cameraAudio'), number('distance'), number('fov'),
      rest('roll'),
    ],
    signal: () => signalPanel(studio, add, bind),
    scenes: () => scenesPanel(studio, add, bind),
  }[name];

  let pressed = false;
  let picking = false;
  const typing = () => node.contains(document.activeElement) && document.activeElement.type === 'text';
  const hold = () => { bind.held.id ??= studio.scene.id; };
  const release = () => {
    if (!bind.held.id || picking || typing()) return;
    // Pressed straight from a field onto something else: that starts on the current scene.
    const next = pressed ? studio.scene.id : null;
    if (next === bind.held.id) return;
    bind.held.id = next;
    node.sync();
  };
  const picker = (event) => event.target.type === 'color';
  const node = h('div.panel-body', {
    onpointerdown: () => { if (!typing()) bind.held.id = null; pressed = true; hold(); },
    onclick: (event) => { if (picker(event)) { picking = true; hold(); } },
    onfocusin: () => { if (typing()) hold(); },
    // Leaving a field saves it first, then lets go.
    onfocusout: (event) => { if (picker(event)) picking = false; setTimeout(release); },
    onchange: (event) => { if (picker(event)) { picking = false; release(); } },
  }, build());
  const lift = () => { pressed = false; release(); };
  // A colour picker closed without choosing says nothing, but the next press does.
  const dismiss = (event) => { if (picking && !picker(event)) { picking = false; release(); } };
  window.addEventListener('pointerdown', dismiss, true);
  window.addEventListener('pointerup', lift);
  window.addEventListener('pointercancel', lift);

  let routed = [];
  node.sync = () => {
    for (const part of parts) part.sync();
    routed = [];
    const mods = bind.scene().mods;
    for (const [key, row] of live) {
      const on = mods.some((m) => m.dst === key && m.amt);
      row.toggleAttribute('data-routed', on);
      if (on) { row.measure(); routed.push([key, row]); }
    }
    if (openRoute && openRoute.scene !== bind.scene().id) closeRoute();
    openRoute?.editor.sync();
  };
  node.live = () => {
    if (!pressed) release();
    const { state } = studio.session;
    for (const [key, row] of routed) row.live(state[key]);
  };
  node.dispose = () => {
    window.removeEventListener('pointerdown', dismiss, true);
    window.removeEventListener('pointerup', lift);
    window.removeEventListener('pointercancel', lift);
  };
  node.sync();
  return node;
}

/* ── signal ──────────────────────────────────────────────────────────────── */

function signalPanel(studio, add, bind) {
  const project = (key) => ({
    get: () => studio.project.signal[key],
    set: (value) => studio.store.edit((p) => { p.signal[key] = value; }, { tag: key }),
  });
  const number = (key) => add(slider({ rule: SIGNAL[key], ...project(key) }));
  const choice = (key) => add(words({ options: SIGNAL[key].options, label: SIGNAL[key].label, ...project(key) }));

  const taps = [];
  const track = () => studio.track;
  const tempo = track() ? [
    add(slider({
      rule: { min: 40, max: 220, value: 120, label: 'tempo', unit: ' bpm' },
      get: () => track()?.bpm ?? 120, set: (v) => studio.editTrack(track().id, { bpm: +v.toFixed(2) }, 'bpm'),
    })),
    add(slider({
      rule: { min: 0, max: 4, value: 0, label: 'first beat', unit: ' s' },
      get: () => track()?.offset ?? 0, set: (v) => studio.editTrack(track().id, { offset: +v.toFixed(3) }, 'offset'),
    })),
    h('div.options', {},
      button('tap', () => {
        const now = performance.now();
        if (taps.length && now - taps.at(-1) > 2000) taps.length = 0;
        taps.push(now);
        if (taps.length > 3) studio.editTrack(track().id, { bpm: Math.round((60000 * (taps.length - 1)) / (now - taps[0]) * 10) / 10 }, 'bpm');
      }),
      button('half', () => studio.editTrack(track().id, { bpm: Math.max(20, track().bpm / 2) })),
      button('double', () => studio.editTrack(track().id, { bpm: Math.min(400, track().bpm * 2) })),
      studio.analysis && button('as measured', () => studio.editTrack(track().id, { bpm: studio.analysis.bpm, offset: studio.analysis.offset }))),
  ] : [];

  const routes = h('div.routes-list');
  routes.sync = onlyWhen(() => JSON.stringify(bind.scene().mods), () => {
    const { mods } = bind.scene();
    fill(routes, ...mods.map((m) => h('p', {},
      h('span', {}, `${m.src} → ${SCENE[m.dst].label}`),
      h('span.value', {}, `${m.amt > 0 ? '+' : ''}${m.amt.toFixed(2)}`),
      h('button.route.off', { type: 'button', 'aria-label': `remove ${m.src} to ${SCENE[m.dst].label}`, onclick: () => studio.editScene({ mods: bind.scene().mods.filter((r) => r.src !== m.src || r.dst !== m.dst) }, '', bind.scene().id) }, '×'))));
    if (!mods.length) routes.append(h('p.hint', {}, 'Nothing is routed.'));
  });
  routes.sync();
  return [
    number('gain'), number('smoothing'), ...tempo,
    h('p.caption', {}, 'what moves what'), add(routes),
    h('p.hint', {}, 'Press ~ beside any slider to let the music move it.'),
    more([number('lfo1Rate'), choice('lfo1Shape'), number('lfo2Rate'), choice('lfo2Shape')]),
  ];
}

/* ── scenes ──────────────────────────────────────────────────────────────── */

const PRESET_NAMES = new Set(PRESETS.map((p) => p.name));

function picture(studio, scene) {
  const shot = studio.thumbs?.get(scene.id);
  if (shot) return h('img', { src: shot, alt: '', draggable: false });
  if (PRESET_NAMES.has(scene.name)) return h('img', { src: `./assets/scenes/${slug(scene.name)}.jpg`, alt: '', draggable: false });
  return h('span.blank', { style: { '--ink': scene.ink, '--peak': scene.peak, '--base': scene.base } });
}

function scenesPanel(studio, add, bind) {
  const grid = h('div.scenes', { role: 'radiogroup', 'aria-label': 'scenes' });
  const name = h('input.name-field', {
    type: 'text', maxLength: 40, 'aria-label': 'scene name', spellcheck: false,
    oninput: () => studio.editScene({ name: name.value || 'untitled' }, 'name', bind.scene().id),
  });
  let key = '';
  let dragging = null;
  grid.sync = () => {
    const { scenes } = studio.project;
    const now = studio.scene.id;
    const next = JSON.stringify([scenes.map((s) => [s.id, s.name, s.ink, s.peak, s.base]), studio.thumbStamp]);
    if (next !== key) {
      key = next;
      fill(grid, ...scenes.map((scene, i) => h('button.scene', {
        type: 'button', role: 'radio', draggable: true, 'data-id': scene.id, title: i < 9 ? `press ${i + 1}` : '',
        onclick: () => studio.showScene(scene.id),
        ondragstart: (e) => { dragging = scene.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', scene.name); },
        ondragover: (e) => { if (dragging) { e.preventDefault(); e.stopPropagation(); } },
        ondrop: (e) => {
          if (!dragging) return;
          e.preventDefault();
          e.stopPropagation();
          const moved = dragging;
          dragging = null;
          studio.store.edit((p) => {
            const [item] = p.scenes.splice(p.scenes.findIndex((s) => s.id === moved), 1);
            p.scenes.splice(i, 0, item);
          });
        },
        ondragend: () => { dragging = null; },
      }, picture(studio, scene), h('span', {}, scene.name))));
    }
    for (const node of grid.children) node.setAttribute('aria-checked', String(node.dataset.id === now));
    if (document.activeElement !== name) name.value = bind.scene().name;
  };
  grid.sync();

  const shelf = h('details.more', {}, h('summary', {}, 'add from the shelf'), h('div.scenes.small', {}, PRESETS.map((p) => h('button.scene', {
    type: 'button', onclick: () => studio.addScene(presetScene(p.name)),
  }, h('img', { src: `./assets/scenes/${slug(p.name)}.jpg`, alt: '', loading: 'lazy' }), h('span', {}, p.name)))));
  return [
    add(grid),
    h('div.scene-name', {}, name),
    h('div.options', {},
      button('new', () => studio.addScene(shuffleScene()), { title: 'deal a new scene' }),
      button('reshuffle', () => studio.reshuffle(), { title: 'r' }),
      button('duplicate', () => studio.duplicateScene()),
      button('remove', () => studio.removeScene())),
    shelf,
  ];
}
