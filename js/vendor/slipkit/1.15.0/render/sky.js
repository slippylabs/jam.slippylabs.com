// Skies.
//
// gradient  -- a vertex-coloured dome. 32x20, not 16x10: the gradient is drawn
//              by the vertices, so a coarse sphere shows as a faceted polygon
//              (Skate's first sky read as a giant black dome parked in the park).
// physical  -- three's Sky (Preetham scattering, with clouds since r18x).
// hdri      -- an equirectangular .hdr photograph.
//
// All of them live in their own THREE.Scene (`skyScene`) that follows the
// camera, so it can be rendered on its own: into a PMREM for reflections, and
// into a tiny target to SAMPLE the horizon colour for the fog.

import * as THREE from './three.js';
import { Sky, HDRLoader } from './addons.js';
import { smoothstep } from '../core/vec.js';
import { sunDirection } from '../core/lookdev.js';
import { srgb } from './materials.js';

export const SKY_RADIUS = 800;

export function gradientSkyMesh(ld, radius = SKY_RADIUS) {
  const geo = new THREE.SphereGeometry(radius, 32, 20);
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const top = srgb(ld.sky.zenith), hor = srgb(ld.sky.horizon), bot = srgb(ld.sky.ground);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const h = pos.getY(i) / radius;
    if (h >= 0) c.copy(hor).lerp(top, smoothstep(0, 0.78, h));
    else c.copy(hor).lerp(bot, smoothstep(0, -0.12, h));
    col.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false,
  }));
  // Writes no depth, so draw order alone decides what paints over it.
  mesh.renderOrder = -10;
  mesh.name = 'sky';
  return mesh;
}

export function physicalSkyMesh(ld, radius = SKY_RADIUS) {
  const sky = new Sky();
  sky.scale.setScalar(radius);
  const u = sky.material.uniforms;
  u.turbidity.value = ld.sky.turbidity;
  u.rayleigh.value = ld.sky.rayleigh;
  u.mieCoefficient.value = ld.sky.mieCoefficient;
  u.mieDirectionalG.value = ld.sky.mieDirectionalG;
  if (u.cloudCoverage) u.cloudCoverage.value = ld.sky.cloudCoverage;
  if (u.cloudDensity) u.cloudDensity.value = ld.sky.cloudDensity;
  u.sunPosition.value.set(...sunDirection(ld.sun.azimuth, ld.sun.elevation));
  sky.material.depthWrite = false;
  sky.renderOrder = -10;
  sky.name = 'sky';
  return sky;
}

const hdrCache = new Map();
/** Load (once) an equirectangular HDR by name from `base`. */
export function loadHdri(name, base = 'hdri/') {
  const url = `${base}${name}.hdr`;
  if (!hdrCache.has(url)) {
    hdrCache.set(url, new Promise((resolve, reject) => {
      new HDRLoader().load(url, (tex) => {
        tex.mapping = THREE.EquirectangularReflectionMapping;
        resolve(tex);
      }, undefined, reject);
    }));
  }
  return hdrCache.get(url);
}

/**
 * The average LINEAR colour just above the horizon, all the way round.
 * Renders skyScene four times into a 32x16 float target and reads back the
 * row 3 degrees above level. Linear is what THREE.Fog wants: fog blends before
 * tone mapping, and so does the sky, so they match on screen.
 */
export function sampleHorizon(renderer, skyScene) {
  const W = 32, H = 16;
  const rt = new THREE.WebGLRenderTarget(W, H, { type: THREE.FloatType });
  const cam = new THREE.PerspectiveCamera(30, W / H, 0.1, SKY_RADIUS * 4);
  cam.position.copy(skyScene.position);
  const buf = new Float32Array(W * H * 4);
  const prevTarget = renderer.getRenderTarget();
  const prevTone = renderer.toneMapping;
  renderer.toneMapping = THREE.NoToneMapping;   // a render target skips it anyway; be explicit
  let r = 0, g = 0, b = 0, n = 0;
  for (let k = 0; k < 4; k++) {
    const a = (k * Math.PI) / 2 + Math.PI / 4;
    cam.lookAt(cam.position.x + Math.sin(a), cam.position.y, cam.position.z + Math.cos(a));
    cam.updateMatrixWorld();
    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(skyScene, cam);
    renderer.readRenderTargetPixels(rt, 0, 0, W, H, buf);
    // Row for +3 degrees: the vertical fov is 30, so the centre row is level.
    const row = Math.min(H - 1, Math.round(H / 2 + (3 / 30) * H));
    for (let x = 0; x < W; x++) {
      const i = (row * W + x) * 4;
      r += buf[i]; g += buf[i + 1]; b += buf[i + 2]; n++;
    }
  }
  renderer.setRenderTarget(prevTarget);
  renderer.toneMapping = prevTone;
  rt.dispose();
  return new THREE.Color(r / n, g / n, b / n);   // already linear
}
