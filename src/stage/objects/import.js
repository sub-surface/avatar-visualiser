/**
 * import.js: somebody's own model, made to fit the stage. Reads GLB, glTF, OBJ,
 * STL and DAE along with their loose textures, and refits them with kit materials.
 */
import * as THREE from 'three';

const RADIUS = 2.3;
const FLAT = 0.4;
const DENSE = 60000;
const HUGE = 250000;
const PLAIN = 0xd2d5dc;
const BLANK = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==';
const KIT_KEYS = ['native', 'wire', 'isWire', 'keep', 'edges', 'edgeAngle', 'fluid'];
const KEPT = [
  'name', 'side', 'transparent', 'alphaTest', 'vertexColors', 'flatShading', 'map', 'alphaMap', 'normalMap', 'normalScale',
  'bumpMap', 'bumpScale', 'emissive', 'emissiveMap', 'emissiveIntensity',
];
const READERS = { glb: readGltf, gltf: readGltf, dae: readDae, obj: readObj, stl: readStl };

/**
 * @param {File[]} files the model and any loose textures, .bin or .mtl it needs
 * @param {import('./kit.js').Kit} kit
 * @returns {Promise<{group: THREE.Group, update: (at: {time: number}) => void, dispose: () => void, name: string}>}
 */
export async function importModel(files, kit) {
  const list = [...(files ?? [])].filter(Boolean);
  if (!list.length) throw friendly('Choose a model file to import.');
  const type = Object.keys(READERS).find((ending) => list.some((file) => extension(file.name) === ending));
  if (!type) throw friendly('That file type is not supported. Use GLB, glTF, OBJ, STL or DAE.');
  const main = list.find((file) => extension(file.name) === type);
  const label = basename(main.name);
  const loose = looseFiles(list);
  try {
    const source = await READERS[type](main, loose);
    await loose.settle();
    return { ...refit(source, kit, loose), name: label.replace(/\.[^.]+$/, '') };
  } catch (error) {
    throw error?.friendly ? error : friendly(`${label} could not be read. The file may be damaged.`, error);
  } finally {
    await loose.close();
  }
}

function friendly(message, cause) {
  return Object.assign(new Error(message, { cause }), { friendly: true });
}

function basename(path = '') {
  return path.split(/[\\/]/).pop().trim();
}

function extension(name = '') {
  return /\.([^.]+)$/.exec(name.trim())?.[1].toLowerCase();
}

function decode(url) {
  try {
    return decodeURIComponent(url);
  } catch {
    return url;
  }
}

/** Wait for a loader's code, which is only downloaded when a file needs it. */
async function fetched(module) {
  try {
    return await module;
  } catch (error) {
    throw friendly('The model reader could not be downloaded. Check your connection and try again.', error);
  }
}

/** Serves the files that came with the model to the loaders, by name alone. */
function looseFiles(files) {
  const key = (path) => basename(path).toLowerCase().normalize();
  const byName = new Map(files.map((file) => [key(file.name), file]));
  const urls = new Map();
  const manager = new THREE.LoadingManager();
  const idle = new Promise((resolve) => { manager.onLoad = resolve; });
  let open = true;
  let missing = false;

  const find = (url) => {
    for (const form of [url, url.replace(/[?#].*$/, '')]) {
      const file = byName.get(key(decode(form))) ?? byName.get(key(form));
      if (file) return file;
    }
    // MTL lines can put options in front of the file name.
    if (!url.startsWith('-')) return undefined;
    return files.find((file) => url.trim().toLowerCase().endsWith(` ${key(file.name)}`));
  };

  // Held open until parsing ends, so onLoad always comes and only comes once everything is in.
  manager.itemStart('model');
  manager.setURLModifier((url) => {
    if (/^data:/i.test(url)) return url;
    if (/^blob:/i.test(url)) {
      // The glTF loader's own, which it forgets to revoke when a picture is broken.
      if (open) urls.set(url, url);
      else URL.revokeObjectURL(url);
      return open ? url : BLANK;
    }
    const file = find(url);
    if (!file) missing = true;
    if (!file || !open) return BLANK;
    if (!urls.has(file)) urls.set(file, URL.createObjectURL(file));
    return urls.get(file);
  });

  const settle = () => {
    if (open) manager.itemEnd('model');
    open = false;
    return idle;
  };
  return {
    manager,
    find,
    settle,
    ofType: (ending) => files.filter((file) => extension(file.name) === ending),
    /** False for a texture that never arrived, or is only the blank stand-in. */
    usable({ image }) {
      if (!image || image.data === null) return false;
      return !(missing && image.width === 1 && image.height === 1);
    },
    async close() {
      await settle();
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    },
  };
}

// Each reader returns { root, clips, given }, where given(material) says whether
// the material came from the file or is only the loader's default.

async function readGltf(file, loose) {
  const data = await file.arrayBuffer();
  const binary = data.byteLength > 20 && new DataView(data).getUint32(0, true) === 0x46546c67;
  const json = JSON.parse(new TextDecoder().decode(binary ? new Uint8Array(data, 20, new DataView(data).getUint32(12, true)) : data));
  if (parseFloat(json.asset.version) < 2) throw friendly('This is an old glTF 1 file. Export it again as glTF 2.');
  const squeezed = [
    ['Draco', json.extensionsUsed, 'KHR_draco_mesh_compression'],
    ['Meshopt', json.extensionsRequired, 'EXT_meshopt_compression'],
    ['KTX2', json.extensionsRequired, 'KHR_texture_basisu'],
  ].find(([, list, name]) => list?.includes(name));
  if (squeezed) throw friendly(`This model uses ${squeezed[0]} compression, which is not supported. Export it again without compression.`);
  const lost = json.buffers?.find(({ uri }) => uri && !/^data:/i.test(uri) && !loose.find(uri));
  if (lost) throw friendly(`${basename(decode(lost.uri))} is missing. Choose it together with ${basename(file.name)}.`);

  const { GLTFLoader } = await fetched(import('three/addons/loaders/GLTFLoader.js'));
  const { scene, scenes, animations, parser } = await new GLTFLoader(loose.manager).parseAsync(binary ? data : json, '');
  return {
    root: scene ?? scenes[0] ?? new THREE.Group(),
    clips: animations,
    given: (material) => parser.associations.get(material)?.materials !== undefined,
  };
}

async function readObj(file, loose) {
  const { OBJLoader } = await fetched(import('three/addons/loaders/OBJLoader.js'));
  const loader = new OBJLoader(loose.manager);
  const text = (await file.text()).replace(/^[ \t]*[lp][ \t].*$/gm, ''); // one loose line would turn its whole object into lines
  const named = [...text.matchAll(/^\s*mtllib\s+(.+)$/gm)].map((line) => loose.find(line[1])).filter(Boolean);
  const sheets = named.length ? named : loose.ofType('mtl');
  let known = {};
  if (sheets.length) {
    const { MTLLoader } = await fetched(import('three/addons/loaders/MTLLoader.js'));
    if (loose.ofType('tga').length) {
      const { TGALoader } = await fetched(import('three/addons/loaders/TGALoader.js'));
      loose.manager.addHandler(/\.tga$/i, new TGALoader(loose.manager));
    }
    const lines = await Promise.all(sheets.map((sheet) => sheet.text()));
    const materials = new MTLLoader(loose.manager).parse(lines.join('\n'), '');
    known = materials.materialsInfo;
    loader.setMaterials(materials);
  }
  return { root: loader.parse(text), clips: [], given: (material) => Object.hasOwn(known, material.name) };
}

async function readStl(file) {
  const { STLLoader } = await fetched(import('three/addons/loaders/STLLoader.js'));
  const geometry = new STLLoader().parse(await file.arrayBuffer());
  geometry.deleteAttribute('normal'); // often blank or wrong, so work them out again
  const root = new THREE.Group();
  root.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: Boolean(geometry.hasColors) })));
  return { root, clips: [], given: () => false };
}

async function readDae(file, loose) {
  const { ColladaLoader } = await fetched(import('three/addons/loaders/ColladaLoader.js'));
  const { scene, library } = new ColladaLoader(loose.manager).parse(await file.text(), '');
  const built = new Set(Object.values(library.materials).map((entry) => entry.build));
  return { root: scene, clips: scene.animations, given: (material) => built.has(material) };
}

function triangles({ index, attributes }) {
  return Math.floor((index ?? attributes.position)?.count / 3) || 0;
}

/** Numbers of the vertices that triangles use. Files often carry spare ones. */
function drawnVertices({ index, attributes }) {
  const all = Uint32Array.from({ length: attributes.position.count }, (_, i) => i);
  if (!index) return all;
  const used = new Uint8Array(all.length);
  for (const i of index.array) used[i] = 1;
  return all.filter((i) => used[i]);
}

/** Swap a node for an empty one, so its children and any animation keep working. */
function hollow(node) {
  const empty = new THREE.Object3D();
  THREE.Object3D.prototype.copy.call(empty, node, false);
  empty.uuid = node.uuid;
  if (node.children.length) empty.add(...node.children);
  node.parent.add(empty);
  node.removeFromParent();
  return empty;
}

/** The kit's shaders do not know about instancing, so each copy becomes a mesh. */
function expand(instanced) {
  const holder = hollow(instanced);
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < instanced.count; i++) {
    const mesh = new THREE.Mesh(instanced.geometry, instanced.material);
    instanced.getMatrixAt(i, matrix);
    matrix.decompose(mesh.position, mesh.quaternion, mesh.scale);
    holder.add(mesh);
  }
}

/** Strip the file down to meshes the kit can dress, and return them. */
function strip(root) {
  const nodes = [];
  root.traverse((node) => nodes.push(node));
  for (const node of nodes) {
    for (const key of KIT_KEYS) delete node.userData[key];
    if (node.isLine || node.isPoints || node.isLight || node.isCamera || (node.isMesh && !triangles(node.geometry))) hollow(node);
    else if (node.isInstancedMesh) expand(node);
  }
  const meshes = [];
  root.traverse((node) => { if (node.isMesh) meshes.push(node); });
  return meshes;
}

/** A kit-ready version of a material from the file. Patches it exactly once. */
function refinish(material, given, kit) {
  if (!given) {
    const { vertexColors, flatShading = false } = material;
    return kit.plastic(vertexColors ? 0xffffff : PLAIN, { vertexColors, flatShading, side: THREE.DoubleSide });
  }
  if (!material.isMeshPhongMaterial && !material.isMeshLambertMaterial) return kit.patch(material);
  const options = Object.fromEntries(KEPT.map((key) => [key, material[key]]));
  // Fully invisible is nearly always an exporter's mistake.
  options.opacity = material.opacity || 1;
  options.depthWrite = options.opacity === 1;
  options.roughness = THREE.MathUtils.clamp(1 - Math.sqrt((material.shininess ?? 30) / 1000), 0.2, 0.65);
  return kit.plastic(material.color, options);
}

/** The first clip that moves, as a function that poses the model for any time. */
function poser(root, clips) {
  const clip = clips[0]?.duration > 0 ? clips[0] : [...clips].sort((a, b) => b.duration - a.duration)[0];
  if (!clip) return { mixer: null, duration: 0, pose() {} };
  const mixer = new THREE.AnimationMixer(root);
  const { duration } = clip;
  mixer.clipAction(clip).play();
  return {
    mixer,
    duration,
    // Looped here because the mixer remembers how often it has looped.
    pose(time) { mixer.setTime(duration > 0 ? ((time % duration) + duration) % duration : 0); },
  };
}

/** Centre and scale `model` by the vertices it really draws, over the whole animation. */
function fit(model, meshes, { duration, pose }) {
  const drawn = new Map(meshes.map(({ geometry }) => [geometry, null]));
  for (const geometry of drawn.keys()) drawn.set(geometry, drawnVertices(geometry));
  const point = new THREE.Vector3();
  const sweep = (visit) => {
    for (let step = 0; step < (duration > 0 ? 9 : 1); step++) {
      pose(Math.min(step / 8, 0.999) * duration);
      model.updateMatrixWorld(true);
      for (const mesh of meshes) {
        for (const i of drawn.get(mesh.geometry)) {
          mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
          if (Number.isFinite(point.x + point.y + point.z)) visit(point);
        }
      }
    }
    pose(0);
  };

  const box = new THREE.Box3();
  sweep((at) => box.expandByPoint(at));
  const centre = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  let far = 0;
  sweep((at) => { far = Math.max(far, at.distanceToSquared(centre)); });
  const scale = RADIUS / Math.sqrt(far);
  if (!Number.isFinite(scale)) throw friendly('This model has no visible shape.');

  if (size.y < FLAT * Math.min(size.x, size.z)) model.rotation.x = Math.PI / 2; // lying down: stand it up to face the camera
  model.scale.setScalar(scale);
  model.position.copy(centre).multiplyScalar(-scale).applyQuaternion(model.quaternion);
  model.updateMatrixWorld(true);
}

/** Where level planes cut a mesh, as lines in its own space. `axis` is 0, 1 or 2 for x, y or z once `matrix` is applied. */
function slices({ index, attributes: { position } }, { elements: m }, axis, step) {
  const lines = [];
  const count = index?.count ?? position.count;
  const corner = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const level = [0, 0, 0];
  const cut = new THREE.Vector3();
  for (let i = 0; i + 2 < count; i += 3) {
    for (let j = 0; j < 3; j++) {
      const { x, y, z } = corner[j].fromBufferAttribute(position, index ? index.getX(i + j) : i + j);
      level[j] = (m[axis] * x + m[axis + 4] * y + m[axis + 8] * z + m[axis + 12]) / step;
    }
    const top = Math.max(...level);
    for (let at = Math.ceil(Math.min(...level)); at <= top; at++) {
      for (let j = 0; j < 3; j++) {
        const k = (j + 1) % 3;
        if ((level[j] < at) === (level[k] < at)) continue;
        cut.lerpVectors(corner[j], corner[k], (at - level[j]) / (level[k] - level[j]));
        lines.push(cut.x, cut.y, cut.z);
      }
    }
  }
  return lines;
}

/**
 * Lines for the wire finish. Smooth shapes have few creases to draw, and would be left as
 * black silhouettes, so they are sliced into contours like the avatar.
 */
function wireLines(mesh, placed) {
  const { geometry } = mesh;
  const count = triangles(geometry);
  let creases = [];
  if (count <= HUGE) {
    const edges = new THREE.EdgesGeometry(geometry, mesh.userData.edgeAngle ?? 24);
    creases = edges.attributes.position.array;
    edges.dispose();
  }
  if (creases.length / 6 > count * 0.2) return creases;
  return new Float32Array([...slices(geometry, placed, 1, 0.13), ...slices(geometry, placed, 0, 0.65), ...creases]);
}

function refit({ root, clips = [], given }, kit, loose) {
  const meshes = strip(root);
  if (!meshes.length) throw friendly('There are no meshes in this file.');
  const { mixer, duration, pose } = poser(root, clips);
  const group = new THREE.Group();
  const model = new THREE.Group();
  group.add(model.add(root));

  const mine = new Set();
  const keep = (resource) => mine.add(kit.keep(resource));
  const release = (resource) => {
    resource.dispose();
    kit.owned.delete(resource);
    resource.image?.close?.();
  };
  const dispose = () => {
    mixer?.stopAllAction();
    for (const mesh of meshes) {
      mesh.skeleton?.dispose();
      const { wire } = mesh.userData;
      if (!wire) continue;
      release(wire.geometry);
      wire.removeFromParent();
      delete mesh.userData.wire;
    }
    for (const resource of mine) release(resource);
    mine.clear();
  };

  const finished = new Map();
  const finish = (material) => {
    if (finished.has(material)) return finished.get(material);
    for (const [key, texture] of Object.entries(material)) {
      if (!texture?.isTexture) continue;
      if (loose.usable(texture)) {
        // TGA textures arrive clamped, whatever the file asked for.
        if (texture.isDataTexture) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
        keep(texture);
      } else {
        material[key] = null;
        // Without their maps these would make the whole surface glow, or turn it to metal.
        if (key === 'emissiveMap') material.emissive.set(0);
        if (key === 'metalnessMap') material.metalness = 0;
      }
    }
    const result = refinish(material, given(material), kit);
    mine.add(result);
    finished.set(material, result);
    return result;
  };

  try {
    fit(model, meshes, { duration, pose });
    for (const mesh of meshes) {
      const { geometry } = mesh;
      if (!geometry.attributes.normal) geometry.computeVertexNormals();
      keep(geometry);
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(finish) : finish(mesh.material);
      if (triangles(geometry) > DENSE) mesh.userData.edgeAngle = 45;
      if (mesh.isSkinnedMesh || Object.keys(geometry.morphAttributes).length) {
        mesh.userData.fluid = true;
        mesh.frustumCulled = false;
      } else {
        // Asked for only when the wire finish is first used, but always cut as the model stands at the start.
        const placed = mesh.matrixWorld.clone();
        Object.defineProperty(mesh.userData, 'edges', { configurable: true, get: () => wireLines(mesh, placed) });
      }
    }
  } catch (error) {
    dispose();
    throw error;
  }
  return { group, update({ time }) { pose(time); }, dispose };
}
