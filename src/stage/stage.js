/**
 * stage.js: owns the renderer and everything on it. `step()` poses the scene for
 * one moment; `draw()` turns it into a picture. Nothing here reads the DOM, the
 * clock or Math.random, so the same inputs always give the same frame.
 */
import * as THREE from 'three';
import { SignalHistory } from './history.js';
import { SignalField } from './field.js';
import { World } from './worlds.js';
import { LookPipeline, internalSize, luminance } from './look.js';
import { cameraPose } from './camera.js';
import { smoothstep } from '../core/dsp.js';
import { Kit } from './objects/kit.js';
import { BUILDERS } from './objects/index.js';
import { OBJECT_INFO } from './objects/info.js';
import { Artwork, LiveScreen } from './pictures.js';

const RAD = Math.PI / 180;

export class Stage {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setPixelRatio(1);
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.info.autoReset = false;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 200);

    this.artwork = new Artwork();
    this.screen = new LiveScreen();
    this.blank = new THREE.DataTexture(new Uint8Array([20, 20, 24, 255]), 1, 1);
    this.blank.needsUpdate = true;
    this.kit = new Kit({ art: this.artwork.texture, screen: this.screen.texture });
    this.world = new World(this.renderer, { art: this.artwork.texture, image: this.blank });
    this.history = new SignalHistory();
    this.field = new SignalField(this.history);
    this.look = new LookPipeline(this.renderer);

    this.objects = {};
    this.holder = new THREE.Group();
    this.holder.name = 'object';
    this.key = new THREE.DirectionalLight(0xffffff, 1);
    this.rim = new THREE.DirectionalLight(0xffffff, 1);
    this.scene.add(this.world.group, this.holder, this.field.group, this.key, this.rim, this.key.target, this.rim.target);

    this.forward = new THREE.Vector3(0, 0, -1);
    this.state = null;
    this.frame = null;
    this.width = 0;
    this.height = 0;
    this.meta = {};
    this.analysis = null;
    this.setSize(canvas.width || 1280, canvas.height || 720);
  }

  /** Output size in real pixels. The page decides how big that looks. */
  setSize(width, height) {
    const w = Math.max(2, Math.round(width));
    const h = Math.max(2, Math.round(height));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.renderer.setSize(w, h, false);
  }

  setTrack(meta, analysis) {
    this.meta = meta ?? {};
    this.analysis = analysis ?? null;
  }

  setBackdrop(image) {
    const u = this.world.uniforms;
    if (this.backdrop) this.backdrop.dispose();
    this.backdrop = null;
    if (image) {
      this.backdrop = new THREE.Texture(image);
      this.backdrop.colorSpace = THREE.SRGBColorSpace;
      this.backdrop.flipY = false; // ignored for bitmaps, so never rely on it
      this.backdrop.needsUpdate = true;
      u.uImageAspect.value = (image.naturalWidth || image.width) / (image.naturalHeight || image.height);
    }
    u.tImage.value = this.backdrop ?? this.blank;
    this.world.envKey = '';
  }

  /** Install an imported model (already centred and scaled) as the "custom" object. */
  setCustomObject(object) {
    const last = this.objects.custom;
    if (last && last !== object) {
      this.holder.remove(last.group);
      last.dispose?.();
    }
    this.objects.custom = object;
    if (object) {
      object.group.visible = false;
      this.holder.add(object.group);
    }
  }

  objectFor(id) {
    if (id === 'none') return null;
    if (!this.objects[id]) {
      if (!BUILDERS[id]) return null;
      const object = BUILDERS[id](this.kit);
      object.group.visible = false;
      this.holder.add(object.group);
      this.objects[id] = object;
    }
    return this.objects[id];
  }

  /** Compile what the current moment needs before drawing it. Call `step` first. */
  async prime() {
    const { renderer, look } = this;
    const passes = look.prime(this.state, this.width, this.height);
    renderer.setRenderTarget(look.targets.scene);
    const scene = renderer.compileAsync(this.scene, this.camera);
    renderer.setRenderTarget(null);
    await Promise.all([passes, scene]);
  }

  /**
   * Build and compile what these scenes need, in the background, so the first cut to
   * each doesn't stutter. Call after the first frame has been drawn.
   */
  async warm(scenes) {
    const { renderer } = this;
    const token = this.warming = {};
    const breathe = () => new Promise((resolve) => setTimeout(resolve, 30));
    for (const { object: id, finish, world, field } of scenes) {
      await breathe();
      if (token !== this.warming || !this.state || !this.look.targets) return;
      this.field.prepare(field);
      this.scene.environment ??= this.world.updateEnvironment(this.state, this.frame, this.artwork.version);
      const batch = new THREE.Group();
      for (const role of ['sky', 'over']) batch.add(new THREE.Mesh(this.world.sky.geometry, this.world.materialFor(world, role)));
      const object = this.objectFor(id);
      if (object && !object.group.visible && object.finishName !== finish) {
        this.kit.finish(object.group, finish);
        object.finishName = finish;
      }
      // Programs differ by target, so compile against the one the scene is drawn to.
      const before = renderer.getRenderTarget();
      renderer.setRenderTarget(this.look.targets.scene);
      const waits = [renderer.compileAsync(batch, this.camera, this.scene)];
      if (object) waits.push(renderer.compileAsync(object.group, this.camera, this.scene));
      renderer.setRenderTarget(before);
      await Promise.all(waits);
    }
  }

  /** Forget the past: signal history, trails, held frames. */
  reset() {
    this.history.reset();
    this.look.reset();
  }

  step(state, frame) {
    this.state = state;
    this.frame = frame;
    this.history.push(frame);

    const aspect = this.width / this.height;
    const view = cameraPose(state, frame.time, frame, aspect);
    this.view = view;
    const { camera } = this;
    camera.fov = view.fov;
    camera.aspect = aspect;
    camera.near = Math.min(0.1, view.distance * 0.05);
    camera.updateProjectionMatrix();
    camera.position.fromArray(view.position);
    camera.up.set(0, 1, 0);
    camera.lookAt(...view.target);
    if (view.roll) camera.rotateZ(view.roll * RAD);
    camera.updateMatrixWorld();
    camera.getWorldDirection(this.forward);

    const internal = internalSize(state.resolution, this.width, this.height);
    this.artwork.update({ ink: state.ink, peak: state.peak, base: state.base, ...this.meta }, this.analysis);
    this.world.update(state, frame, camera, this.forward);
    this.field.update(state, frame, { ...internal, distance: view.distance });
    this.stepObject(state, frame, internal);
    this.stepLights(state, frame);
  }

  stepObject(state, frame, internal) {
    const from = state.previous?.object ?? state.object;
    // On a morph the old object tears away and the new one tears in.
    const swapping = from !== state.object;
    const showNew = !swapping || state.mix >= 0.5;
    const id = showNew ? state.object : from;
    const entry = swapping ? Math.abs(state.mix - 0.5) * 2 : 1;
    const finish = state.previous && !showNew ? state.previous.finish : state.finish;
    const object = this.objectFor(id);
    for (const [name, other] of Object.entries(this.objects)) if (other) other.group.visible = other === object && name === id;
    if (!object) return;

    const { env } = frame;
    const react = state.objectReact;
    const u = this.kit.uniforms;
    u.uTear.value = Math.min(1, state.objectGlitch * smoothstep(0.3, 0.85, env.hit) + (1 - entry) * 0.9);
    // Tears hold for a few frames, like a dropped field.
    u.uClock.value = Math.floor(frame.time * 15) / 15;
    u.uWobble.value = state.wobble;
    u.uGrid.value.set(internal.width, internal.height);
    u.uResolution.value.set(internal.width, internal.height);
    u.uWeight.value = state.weight * 1.15;
    u.uInk.value.set(state.inkNow ?? state.ink);
    u.uPeak.value.set(state.peakNow ?? state.peak);
    u.uBase.value.set(state.base).multiplyScalar(0.8);
    u.uHit.value = env.hit * react;
    u.uKick.value = env.kick;
    u.uSub.value = env.sub;
    u.uMid.value = env.mid;
    u.uHigh.value = env.high;
    u.uLevel.value = env.level;
    u.uTime.value = frame.time;
    u.uReact.value = react;
    u.uSweep.value = ((frame.time * 0.6) % 2) * 3.2 - 3.2;

    if (object.finishName !== finish) {
      this.kit.finish(object.group, finish);
      object.finishName = finish;
    }
    if (object.usesScreen) this.screen.update({ ink: state.ink, peak: state.peak, base: state.base, title: this.meta.title }, frame);
    object.update?.({ time: frame.time, frame, state, react });

    let turn = state.spinSync ? (frame.beat * Math.PI * state.objectSpin) / 8 : frame.time * state.objectSpin * 0.7;
    // Thin things linger face-on and hurry through edge-on.
    if (OBJECT_INFO[id]?.flat) turn -= Math.sin(turn * 2) * 0.42;
    if (OBJECT_INFO[id]?.front) turn -= Math.sin(turn) * 0.75;
    const { holder } = this;
    holder.rotation.set(
      state.objectX * RAD + Math.sin(frame.time * 0.53) * 0.05,
      state.objectY * RAD + turn,
      state.objectZ * RAD + Math.sin(frame.time * 0.71) * 0.035 + frame.lfo2 * env.sub * 0.05 * react,
      'YXZ',
    );
    holder.position.set(0, state.objectLift + Math.sin(frame.time * 0.9) * 0.05, 0);
    holder.scale.setScalar(state.objectScale * (1 + env.kick * 0.045 * react) * (0.25 + 0.75 * entry));
  }

  stepLights(state) {
    const a = state.lightAngle * RAD;
    const bright = luminance(state.base);
    this.key.position.set(Math.sin(a) * 6, 6, Math.cos(a) * 6);
    this.key.color.set('#ffffff').lerp(SCRATCH.set(state.ink), 0.25);
    this.key.intensity = 1.5 * state.light;
    this.rim.position.set(-Math.sin(a) * 6, 2.5, -Math.cos(a) * 6);
    this.rim.color.set(state.peak);
    this.rim.intensity = 2.2 * state.light * (1 - bright * 0.6);
    this.scene.environmentIntensity = 0.62 + bright * 0.3;
  }

  /** @param {{frameIndex:number, titles?:THREE.Texture|null, titlesInSignal?:boolean}} options */
  draw({ frameIndex, titles = null, titlesInSignal = true, still = false }) {
    const { renderer, state, frame } = this;
    if (!state) return;
    renderer.info.reset();
    if (this.holder.children.some((o) => o.visible)) {
      this.scene.environment = this.world.updateEnvironment(state, frame, this.artwork.version);
    }
    this.look.render(
      (target) => { renderer.setRenderTarget(target); renderer.render(this.scene, this.camera); },
      state,
      { time: frame.time, dt: frame.dt, frameIndex, titles, titlesInSignal, still, width: this.width, height: this.height },
    );
  }

  recover() {
    this.world.recover(this.renderer);
    this.scene.environment = null;
  }

  dispose() {
    this.field.dispose();
    this.history.dispose();
    this.world.dispose();
    this.look.dispose();
    this.kit.dispose();
    this.artwork.dispose();
    this.screen.dispose();
    this.backdrop?.dispose();
    this.blank.dispose();
    this.renderer.dispose();
  }
}

const SCRATCH = new THREE.Color();
