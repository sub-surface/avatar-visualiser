/** analyse.js: run track analysis off the main thread, falling back to this one. */
import { analyseTrack } from '../core/analysis.js';

/** Mono at about 22 kHz is plenty for tempo and structure, and quick to copy. */
function reduce(buffer) {
  const step = Math.max(1, Math.round(buffer.sampleRate / 22050));
  const length = Math.floor(buffer.length / step);
  const mono = new Float32Array(length);
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i));
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (const data of channels) for (let k = 0; k < step; k++) sum += data[i * step + k];
    mono[i] = sum / (channels.length * step);
  }
  return { mono, sampleRate: buffer.sampleRate / step };
}

export async function analyse(buffer) {
  const { mono, sampleRate } = reduce(buffer);
  let worker;
  try {
    worker = new Worker(new URL('../core/analysis-worker.js', import.meta.url), { type: 'module' });
    return await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => (data.error ? reject(new Error(data.error)) : resolve(data.result));
      worker.onerror = (event) => reject(new Error(event.message || 'worker failed'));
      worker.postMessage({ mono, sampleRate });
    });
  } catch (error) {
    console.warn('analysing on the main thread:', error.message);
    return analyseTrack(mono, sampleRate);
  } finally {
    worker?.terminate();
  }
}
