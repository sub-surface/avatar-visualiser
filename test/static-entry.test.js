import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PRESETS } from '../src/core/presets.js';
import { FIELDS, OBJECTS, WORLDS } from '../src/core/schema.js';
import { BUILDERS } from '../src/stage/objects/index.js';

// The site is served from this folder as it is, so a mistake that a bundler would
// forgive is a broken page.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'index.html'), 'utf8');
const PACKAGES = {
  three: 'https://unpkg.com/three@0.169.0/build/three.module.min.js',
  'three/addons/': 'https://unpkg.com/three@0.169.0/examples/jsm/',
  'mp4-muxer': 'https://unpkg.com/mp4-muxer@5.1.3/build/mp4-muxer.mjs',
};

const files = (dir) => readdirSync(dir).flatMap((name) => {
  const full = join(dir, name);
  return statSync(full).isDirectory() ? files(full) : full.endsWith('.js') ? [full] : [];
});
const modules = files(join(root, 'src'));
const imports = (text) => [...text.matchAll(/(?:^|[\s;])(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|^import\s*['"]([^'"]+)['"]/gm)].map((m) => m[1] ?? m[2] ?? m[3]);

describe('running without a build', () => {
  it('pins every package the browser has to find', () => {
    const map = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
    expect(map.imports).toEqual(PACKAGES);
    const { dependencies } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    for (const [name, version] of Object.entries(dependencies)) expect(PACKAGES[name]).toContain(`@${version}/`);
  });

  it('imports only files that exist, by one exact name', () => {
    const problems = [];
    for (const file of modules) {
      for (const specifier of imports(readFileSync(file, 'utf8'))) {
        const from = relative(root, file);
        if (!specifier.startsWith('.')) {
          if (!Object.keys(PACKAGES).some((p) => specifier === p || (p.endsWith('/') && specifier.startsWith(p) && specifier.endsWith('.js')))) problems.push(`${from}: ${specifier} is not in the import map`);
        } else if (!specifier.endsWith('.js') || !existsSync(resolve(dirname(file), specifier))) problems.push(`${from}: ${specifier}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('links only to files that exist', () => {
    for (const [, path] of html.matchAll(/(?:href|src)="(\.\/[^"]+)"/g)) expect(existsSync(join(root, path)), path).toBe(true);
    expect(existsSync(join(root, html.match(/og:image" content="https:\/\/[^/]+\/([^"]+)"/)[1]))).toBe(true);
  });

  it('can build every object it offers, and has a picture of everything', () => {
    for (const id of OBJECTS) if (id !== 'none' && id !== 'custom') expect(BUILDERS, id).toHaveProperty(id);
    const has = (folder, name) => existsSync(join(root, 'assets', folder, `${name}.jpg`));
    const missing = [
      ...OBJECTS.filter((id) => !['none', 'custom'].includes(id) && !has('objects', id)),
      ...FIELDS.filter((id) => id !== 'none' && !has('fields', id)),
      ...WORLDS.filter((id) => id !== 'image' && !has('worlds', id)),
      ...PRESETS.filter((p) => !has('scenes', p.name.replace(/[^a-z0-9]+/g, '-'))).map((p) => p.name),
    ];
    expect(missing).toEqual([]);
  });
});
