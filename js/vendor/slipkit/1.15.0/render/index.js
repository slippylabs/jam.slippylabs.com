// SlipKit render: the three.js half.
//
// The quickest start for a game:
//
//   import { mountScene } from './vendor/slipkit/1.0.0/render/index.js';
//   const view = await mountScene(canvas, sceneJson, lookdevJson);
//   function frame() { view.render(); requestAnimationFrame(frame); }
//
// or use the pieces (createRenderer, createLookdevRig, createPost, buildScene)
// directly when a game wants its own camera or render loop.

import * as THREE from './three.js';
import { compileScene } from '../core/compile.js';
import { createRenderer } from './renderer.js';
import { createLookdevRig } from './lookdev.js';
import { createPost } from './post.js';
import { buildScene } from './build.js';

export { THREE };
export * from './renderer.js';
export * from './materials.js';
export * from './build.js';
export * from './sky.js';
export * from './lookdev.js';
export * from './post.js';
export * from './vfx.js';
export * from './texture.js';
export * from './shaders.js';
export * from './skinned.js';

export async function mountScene(canvas, sceneDoc, lookdev, { post = true, hdriBase = 'hdri/', fov = 55 } = {}) {
  const renderer = createRenderer(canvas);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(fov, 16 / 9, 0.1, 2000);
  const compiled = compileScene(sceneDoc);
  const built = buildScene(compiled);
  scene.add(built.group);
  const rig = createLookdevRig(renderer, scene, { hdriBase });
  await rig.apply(lookdev, { bounds: compiled.bounds });
  const fx = post ? createPost(renderer, scene, camera) : null;
  if (fx) fx.apply(lookdev);

  const c = compiled.bounds;
  const mid = [(c.min[0] + c.max[0]) / 2, (c.min[1] + c.max[1]) / 2, (c.min[2] + c.max[2]) / 2];
  const r = Math.max(4, Math.hypot(c.max[0] - c.min[0], c.max[2] - c.min[2]) * 0.7);
  camera.position.set(mid[0] + r * 0.8, mid[1] + r * 0.55, mid[2] + r * 0.8);
  camera.lookAt(mid[0], mid[1], mid[2]);

  function resize() {
    const w = canvas.clientWidth || canvas.width, h = canvas.clientHeight || canvas.height;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
    if (fx) fx.setSize(w, h);
  }
  resize();

  return {
    renderer, scene, camera, compiled, meshes: built.meshes, rig, post: fx,
    resize,
    render(dt = 1 / 60) {
      built.update(dt);         // skinned characters
      rig.follow(camera);
      if (fx) fx.render(dt); else renderer.render(scene, camera);
    },
  };
}
