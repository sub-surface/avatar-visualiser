import { readFileSync, readdirSync } from 'node:fs';
import { defineConfig } from 'vite';

/** Files the app asks for by name, which the bundler can't see it asking for. */
const named = {
  name: 'named-files',
  apply: 'build',
  generateBundle() {
    const emit = (fileName) => this.emitFile({ type: 'asset', fileName, source: readFileSync(new URL(fileName, import.meta.url)) });
    for (const folder of ['objects', 'fields', 'worlds', 'scenes']) {
      for (const file of readdirSync(new URL(`assets/${folder}/`, import.meta.url))) emit(`assets/${folder}/${file}`);
    }
    emit('Startup.wav');
  },
};

export default defineConfig({
  base: './',
  plugins: [named],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    reportCompressedSize: false,
    // three.js alone is about 575 kB and can't be split further.
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        // three.js core changes far less often than app code: keep it in its own
        // chunk so a redeploy doesn't invalidate the cached vendor bytes. Addons
        // (examples/jsm) stay with their importers, so the
        // model loaders are only fetched when someone opens a model.
        manualChunks(id) {
          if (id.replace(/\\/g, '/').includes('node_modules/three/build/')) return 'three';
          return undefined;
        },
      },
    },
  },
  optimizeDeps: {
    // mp4-muxer is only reached through the lazily imported export pipeline.
    // Pre-bundle it so the first export in dev doesn't trigger Vite's
    // "optimized dependencies changed" full reload (losing the loaded track).
    include: ['mp4-muxer'],
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.js'],
    fileParallelism: false,
    maxWorkers: 1,
  },
});
