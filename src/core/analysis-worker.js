import { analyseTrack } from './analysis.js';

self.onmessage = ({ data }) => {
  try {
    const result = analyseTrack(data.mono, data.sampleRate);
    self.postMessage({ result }, [result.peaks.buffer, result.tone.buffer]);
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
