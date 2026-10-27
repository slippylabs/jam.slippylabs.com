// The renderer and what every scene shares: the canvas, adaptive resolution,
// a gradient sky dome, sunlight with a shadow box that follows the camera's
// target, and the jelly sea. (Star Scramble's stage, recoloured.)
//
// perf-lite (few cores, or a phone) draws at a lower pixel ratio with no
// shadow map; js/adaptive.js steps the ratio down further if frames run late.

import * as THREE from '../vendor/slipkit/1.15.0/render/three.js';
import { createRenderer } from '../vendor/slipkit/1.15.0/render/renderer.js';
import { createAdaptiveRes } from '../adaptive.js';

export { THREE };

const Q = new URLSearchParams(location.search).get('q');
export const PERF_LITE = Q === 'low' || (Q !== 'high' && ((navigator.hardwareConcurrency || 4) <= 4 || matchMedia('(pointer: coarse)').matches));

export function createStage(canvas) {
  // preserveDrawingBuffer only for automation: a headless capture of a correct frame has come back blank
  // without it on this box, and it costs a real player a buffer copy every frame.
  const renderer = createRenderer(canvas, { preserveDrawingBuffer: !!navigator.webdriver, maxPixelRatio: PERF_LITE ? 1 : 1.5 });
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = !PERF_LITE;
  const adapt = createAdaptiveRes(renderer, { cap: PERF_LITE ? 1 : 1.5 });
  const stage = { renderer, adapt, scene: null, camera: null, w: 1, h: 1 };
  const resize = () => {
    const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight;
    stage.w = w; stage.h = h;
    renderer.setSize(w, h, false);
    if (stage.camera) { stage.camera.aspect = w / h; stage.camera.updateProjectionMatrix(); }
  };
  addEventListener('resize', resize);
  resize();
  stage.show = (scene, camera) => { stage.scene = scene; stage.camera = camera; resize(); };
  stage.render = (now) => { adapt.tick(now); if (stage.scene && stage.camera) renderer.render(stage.scene, stage.camera); };
  return stage;
}

/** A gradient sky dome; the fog matches its horizon, or the far plane shows as a hard circle. */
export function skyDome(top, horizon, radius = 700) {
  const geo = new THREE.SphereGeometry(radius, 32, 20);
  const col = [];
  const pos = geo.attributes.position;
  const c = new THREE.Color(), T = new THREE.Color(top), H = new THREE.Color(horizon);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / radius;
    const t = Math.max(0, Math.min(1, y * 1.8));
    const s = t * t * (3 - 2 * t);
    c.copy(H).lerp(T, s);
    col.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  return mesh;
}

/** Hemisphere fill + a warm sun with a shadow box of `extent` metres that can be re-centred. */
export function sunlight(scene, { extent = 26, mapSize = 2048 } = {}) {
  scene.add(new THREE.HemisphereLight('#f4f8ff', '#ffc6e2', 1.5));
  const sun = new THREE.DirectionalLight('#fff4e0', 2.2);
  sun.position.set(-20, 40, -14);
  sun.castShadow = !PERF_LITE;
  sun.shadow.mapSize.set(mapSize, mapSize);
  const sc = sun.shadow.camera;
  sc.left = -extent; sc.right = extent; sc.top = extent; sc.bottom = -extent; sc.near = 1; sc.far = 140;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.04;
  scene.add(sun);
  scene.add(sun.target);
  const offset = sun.position.clone();
  return {
    sun,
    follow(x, y, z) { sun.target.position.set(x, y, z); sun.position.set(x + offset.x, y + offset.y, z + offset.z); },
  };
}

/** The sea: a big plane whose vertices wobble in the vertex shader (no per-frame JS). */
export function sea(color, y, cz, glow = 0) {
  const geo = new THREE.PlaneGeometry(1400, 1400, 120, 120);
  geo.rotateX(-Math.PI / 2);
  // `glow`: a sea that gives off its own light (lava), 0..1.
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.05, emissive: new THREE.Color(color).multiplyScalar(glow) });
  const uniforms = { uTime: { value: 0 } };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = uniforms.uTime;
    sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      float w = sin(position.x * 0.09 + uTime * 0.9) * 0.45 + sin(position.z * 0.12 + uTime * 0.7) * 0.35;
      transformed.y += w;`);
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, y, cz);
  mesh.receiveShadow = !PERF_LITE;
  return { mesh, tick(t) { uniforms.uTime.value = t; } };
}

/** A canvas texture with centred text. */
export function textTexture(text, { w = 256, h = 64, fg = '#ffffff', font = '900 40px system-ui, sans-serif', stroke = '#2a1640', bg = null } = {}) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
  g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
  if (stroke) { g.lineWidth = 8; g.lineJoin = 'round'; g.strokeStyle = stroke; g.strokeText(text, w / 2, h / 2 + 2); }
  g.fillStyle = fg; g.fillText(text, w / 2, h / 2 + 2);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Dispose every geometry, material and texture under a root. */
export function disposeTree(root) {
  root.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of ms) { for (const v of Object.values(m)) if (v && v.isTexture) v.dispose(); m.dispose(); }
  });
}
