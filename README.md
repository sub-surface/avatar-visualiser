# avatar

![A cassette turning in front of a striped sunset](./preview.jpg)

A music visualiser that makes videos. Drop in a track; it finds the tempo and the sections, cuts between your scenes on the beat, and renders an MP4. Rotating hardware, wireframe signal sculpture, and a console that never quite existed.

Live at [avatar.subsurfaces.net](https://avatar.subsurfaces.net). How it works inside: [SPEC.md](./SPEC.md).

## Use it

1. **Give it music.** Drop audio anywhere, or press *play the demo*. Several files make a set.
2. **Direct it.** A first cut is made for you. Press *direct* for a *calm*, *steady* or *busy* one instead; `c` cuts by hand; drag a cut to move it.
3. **Change what you see.** The panels edit the scene under the playhead. There is nothing to select first.
4. **Render.** The video is the preview, frame for frame.

| | |
|---|---|
| `space` | play or pause |
| `←` `→` | five seconds; with shift, one bar |
| `c` | cut here, on the nearest beat |
| `backspace` | remove this cut |
| `1` to `9` | show that scene |
| `r` | shuffle the scene |
| `s` | save a still |
| `h` | hide everything |
| `f` | full screen |
| `ctrl z` | undo; with shift, redo |

Drag the picture to frame it, scroll to move closer, double-click to go back. Scroll over the waveform to zoom, double-click it to cut.

## Start-up

A boot sequence plays first: an intro, a self test that reads your graphics card and times the app's own code, and the old chord. Press a key to start it, click to jump ahead a section, or press `s` to skip. *don't show again* turns it off; the *boot sequence* switch under `?` turns it back on.

## What a scene is made of

- **object**: compact disc, vinyl, cassette, minidisc, cartridge, memory card, floppy, flip phone, television, speaker, star, mercury, avatar, or a model of your own (`glb`, `gltf`, `obj`, `stl`, `dae`). Each comes as made, or in chrome, glass, wire or scan lines, and wears your artwork.
- **field**: the signal as a surface. Twelve shapes, drawn from the spectrum or the waveform, as lines, mesh, ribs or points.
- **world**: where it happens. The sky also lights the object and shows in its reflections.
- **colour**: ink, peak and base. *From the artwork* takes them from the sleeve.
- **look**: what it was recorded on. Clean, PS2, PS1, dream, tape, ghost, VHS, CRT, or your own mixture.
- **camera**: a shot and a movement.

Press `~` beside any slider to let the music move it.

## SoundCloud

Paste a link and avatar fetches the name, artist and sleeve. SoundCloud doesn't offer the audio itself to other sites, so to render a video you add the file. Without it, in Chrome or Edge, you can play the track in SoundCloud's own player and let the picture listen to the tab.

## Browsers

Anything with WebGL 2 can play. Rendering needs WebCodecs: current Chrome or Edge is the safe choice. Files you open are kept in this browser and are never uploaded. A saved project holds everything except the sound: open the file again and it goes back to its track, cuts and all.

## Work on it

```powershell
npm install
npm run dev
```

`npm test` runs the tests, `npm run verify` adds a production build, and `npm run serve` serves the folder unbuilt.

**The live site is this folder, unbuilt.** GitHub Pages serves `main` as it is and the browser finds three.js and mp4-muxer through the import map in `index.html`. So imports need their `.js`, nothing can import CSS or images from a script, and package versions have to match in `package.json` and the import map. The tests check all of that. Merging to `main` publishes.

`Startup.wav` is the original boot chord. It plays as the boot ends, or when you look around with the boot skipped or off.
