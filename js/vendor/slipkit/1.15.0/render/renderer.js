// createRenderer: a WebGLRenderer with the settings every game here wants,
// set once, so nobody has to remember them.
//
//   - outputColorSpace sRGB (colours match the picker)
//   - shadow maps on, PCF (r186 removed PCFSoft; the radius does the softening)
//   - pixel ratio capped: a 3x phone pays 9x the fill for no visible gain
//   - preserveDrawingBuffer available for capture: a correct GL state has been
//     seen producing an entirely blank PNG headlessly on this box without it

import * as THREE from './three.js';

export function createRenderer(canvas, {
  antialias = true, preserveDrawingBuffer = false, maxPixelRatio = 2, powerPreference = 'high-performance', alpha = false,
} = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias, preserveDrawingBuffer, powerPreference, alpha });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const dpr = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1;
  renderer.setPixelRatio(Math.min(dpr, maxPixelRatio));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  return renderer;
}

/**
 * Pixel statistics of the current frame, straight off the GL canvas, for the
 * "is this capture actually a picture" check. See kit/test/flat.js.
 */
export function readFrame(renderer, step = 4) {
  const gl = renderer.getContext();
  const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
  const px = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
  if (step <= 1) return { width: w, height: h, data: px };
  const sw = Math.floor(w / step), sh = Math.floor(h / step);
  const out = new Uint8Array(sw * sh * 4);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const i = ((y * step) * w + x * step) * 4, o = (y * sw + x) * 4;
    out[o] = px[i]; out[o + 1] = px[i + 1]; out[o + 2] = px[i + 2]; out[o + 3] = px[i + 3];
  }
  return { width: sw, height: sh, data: out };
}
