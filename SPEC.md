# avatar: how it works

## Rules

1. **One path to the picture.** Playing, scrubbing, stills and export all go through `Session.step()` and `Stage.draw()`. There is no second renderer to drift.
2. **The same moment is the same picture.** Nothing in `src/stage` reads the page, the clock or `Math.random`. Noise comes from a seed and a frame index. Anything that remembers (signal history, feedback) can be rebuilt by running a few seconds of lead-in.
3. **What you see is what you edit.** Panels edit the scene under the playhead. There is no other selection.
4. **Every parameter is declared once**, in `core/schema.js`. Validation, sliders, modulation, shuffling and migration all read it from there.
5. **The interface is type.** Words, hairlines and one slim panel. It leaves when the music plays and the pointer rests.
6. **It runs without a build.** See the README.

## The path

```text
file, microphone or tab
        ↓
SignalAnalyzer ── spectrum, waveform, envelopes, beat          core/signal.js
        ↓
resolveScene ──── clips, transitions, looks, modulation        core/timeline.js
        ↓
Session.step ──── signal history, camera                       stage/session.js
        ↓
Stage.draw ────── world, object, field → look → titles         stage/stage.js
        ↓
screen, still or encoder
```

`resolveScene` turns a time into one flat state object. Everything after it draws that state and knows nothing about clips or projects.

## Folders

```text
src/core/     pure logic, no browser needed: signal, analysis, schema, project, timeline, presets
src/stage/    three.js: fields, worlds, objects, camera, look, titles
src/audio/    playing, live input, storage, tags, SoundCloud, the demo track
src/boot/     the start-up sequence; screen.js decides when it runs, the studio gets ready behind it
src/export/   encoder settings and the renderer that writes the file
src/app/      Studio (what the app can do) and Store (the project, undo, saving)
src/ui/       the interface, which only calls Studio
assets/       pictures for the object, field, world and scene pickers
```

## A project

```text
project
├─ scenes[]    a flat set of parameters, plus mods [{ src, dst, amt }]
├─ tracks[]    names, tempo, first beat, analysis, clips [{ t, scene, shot, transition }]
├─ output      frame, size, rate, quality, titles
└─ sceneId, trackId
```

`sanitizeProject` accepts anything and returns something valid: numbers clamped, options checked, unknown keys dropped, cuts to missing scenes removed. It also opens projects from version 2 and the saved settings before that. Audio, artwork and models live in IndexedDB, apart from the project. A file opened while a track is missing its sound is matched to it by length or title.

Undo rewinds edits, not discoveries: lengths, tempos and first cuts found since are carried over, and the track that is up stays up.

## Listening

- Frequencies are mapped in Hz, so sample rate doesn't matter. Smoothing is by time, so frame rate doesn't either.
- When a file opens, a worker works out tempo, first beat and sections. Tempo comes from low-frequency onsets, scored against a comb; sections come from changes in band energy, snapped to bars.
- *Direct it* cuts on every section, then on bars within it. Louder sections get shorter shots. The same seed gives the same cut.

## Fields

One grid of `(row, column)` and one texture of recent spectra. A field is a function from that grid to a position, written in GLSL in `field-shapes.js`. Because every field shares the grid, any two can morph. Lines are drawn as screen-space quads. A skin under them hides what's behind: depth first, then colour, so a see-through skin never shows its own far side.

To add one: write its function, add its id to `FIELDS` and its facts to `FIELD_INFO`.

## Worlds

Each is a shader on a dome, compiled when first needed. The same shader renders the reflections, so a chrome object always reflects the place it's in. `isLight` tells titles and interface when to turn dark.

## Objects

Built in code from `kit.js`, which holds the shared materials, finishes, label artwork and the tear. A builder returns a group, and optionally an `update`. `info.js` holds what the camera needs to know about each.

To add one: write the builder, register it in `objects/index.js`, add its id to `OBJECTS` and its facts to `info.js`.

## Looks

The scene is drawn at the look's own resolution and rate, then passed through colour (depth, dither, bloom, feedback) and signal (chroma, noise, tracking, scan lines, tube). A look is a set of values for those, so *custom* is just a look you've changed.

## Export

Encodes with WebCodecs and writes an MP4 as it goes, to disk where the browser allows it. Before a clip starts, the seconds leading up to it are run without being encoded, so a part of a track matches the same part of the whole. The project is fixed for the length of a render.

## Pictures

The pickers show JPEGs from `assets/`. After adding an object, field, world or preset, run `npm run dev`, open `/scripts/pictures.html` and choose the `assets` folder; it draws them all again with the real renderer.

## Tests

`npm test` covers what can go wrong quietly: signal behaviour at different frame rates, tempo and sections on synthetic tracks, cuts and transitions, undo, damaged and old projects, presets, the camera, tags and links, encoder settings, and everything the unbuilt site needs to load.
