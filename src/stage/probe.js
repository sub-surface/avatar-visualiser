/**
 * probe.js: how bright the picture is along its top and bottom edges, so the
 * interface can switch between light and dark lettering. Reads back a few rows
 * without waiting for the GPU.
 */
const ROWS = [[0.95, 'top'], [0.9, 'top'], [0.05, 'bottom'], [0.13, 'bottom'], [0.2, 'bottom']];

export class EdgeProbe {
  constructor(renderer) {
    this.gl = renderer.getContext();
    this.pending = null;
  }

  /** Call straight after drawing, in the same task. */
  request(width, height) {
    const { gl } = this;
    if (this.pending) return;
    const bytes = width * 4 * ROWS.length;
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ);
    ROWS.forEach(([at], i) => gl.readPixels(0, Math.floor(at * (height - 1)), width, 1, gl.RGBA, gl.UNSIGNED_BYTE, i * width * 4));
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.pending = { buffer, bytes, width, fence: gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) };
    gl.flush();
  }

  /** @returns {{top:number, bottom:number}|null} mean brightness 0..1 once it has arrived */
  poll() {
    const { gl, pending } = this;
    if (!pending) return null;
    const status = gl.clientWaitSync(pending.fence, 0, 0);
    if (status === gl.TIMEOUT_EXPIRED) return null;
    gl.deleteSync(pending.fence);
    this.pending = null;
    const data = new Uint8Array(pending.bytes);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pending.buffer);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, data);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.deleteBuffer(pending.buffer);
    const sums = { top: 0, bottom: 0 };
    const counts = { top: 0, bottom: 0 };
    ROWS.forEach(([, edge], row) => {
      for (let x = 0; x < pending.width; x += 8) {
        const i = (row * pending.width + x) * 4;
        sums[edge] += (data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11) / 255;
        counts[edge]++;
      }
    });
    return { top: sums.top / counts.top, bottom: sums.bottom / counts.bottom };
  }
}
