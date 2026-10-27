// Post-processing: ambient occlusion, bloom, outlines, vignette, SMAA.
//
//   const post = createPost(renderer, scene, camera);
//   post.apply(lookdev);           // turn passes on/off from the lookdev
//   post.render();                 // instead of renderer.render(scene, camera)
//
// OutputPass does the tone mapping and the sRGB conversion at the end of the
// chain, so everything before it works in linear HDR -- which is what lets
// bloom pick out an emissive at intensity 3 rather than clipping it at 1.
//
// Two outline passes on purpose: `outline` is the toon ink line from the
// lookdev (every mesh), `selection` is the studio's highlight (only what is
// selected), and they need different colours and thicknesses at once.

import * as THREE from './three.js';
import { EffectComposer, RenderPass, UnrealBloomPass, GTAOPass, OutlinePass, OutputPass, SMAAPass, ShaderPass } from './addons.js';
import { normalizeLookdev } from '../core/lookdev.js';
import { srgb } from './materials.js';

const VignetteShader = {
  name: 'VignetteShader',
  uniforms: { tDiffuse: { value: null }, amount: { value: 0.35 } },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float amount; varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 d = vUv - 0.5;
      float v = smoothstep(0.85, 0.2, length(d) * (0.9 + amount));
      gl_FragColor = vec4(c.rgb * mix(1.0 - amount, 1.0, v), c.a);
    }`,
};

export function createPost(renderer, scene, camera) {
  const size = renderer.getSize(new THREE.Vector2());
  const w = Math.max(1, size.x), h = Math.max(1, size.y);
  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  const ao = new GTAOPass(scene, camera, w, h);
  const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.6, 0.4, 0.85);
  const ink = new OutlinePass(new THREE.Vector2(w, h), scene, camera, []);
  const selection = new OutlinePass(new THREE.Vector2(w, h), scene, camera, []);
  const vignette = new ShaderPass(VignetteShader);
  const output = new OutputPass();
  const smaa = new SMAAPass();

  ink.edgeStrength = 6; ink.edgeGlow = 0; ink.pulsePeriod = 0;
  selection.edgeStrength = 4; selection.edgeGlow = 0.4; selection.edgeThickness = 1.5;
  selection.visibleEdgeColor.set(0x64d2ff); selection.hiddenEdgeColor.set(0x1f5f80);

  for (const p of [renderPass, ao, ink, selection, bloom, vignette, output, smaa]) composer.addPass(p);
  // Everything optional starts OFF: an OutlinePass with nothing selected still
  // costs its full-screen passes every frame.
  ao.enabled = bloom.enabled = ink.enabled = selection.enabled = vignette.enabled = false;

  let inkAll = false;

  function collectMeshes() {
    const out = [];
    scene.traverse((o) => { if (o.isMesh && o.name !== 'sky' && o.visible && !o.userData.helper) out.push(o); });
    return out;
  }

  return {
    composer, passes: { renderPass, ao, bloom, ink, selection, vignette, output, smaa },
    apply(input) {
      const p = normalizeLookdev(input).post;
      ao.enabled = p.ao.enabled;
      ao.updateGtaoMaterial({ radius: p.ao.radius });
      ao.blendIntensity = p.ao.intensity;
      bloom.enabled = p.bloom.enabled;
      bloom.strength = p.bloom.strength; bloom.radius = p.bloom.radius; bloom.threshold = p.bloom.threshold;
      inkAll = p.outline.enabled;
      ink.enabled = p.outline.enabled;
      ink.visibleEdgeColor.copy(srgb(p.outline.color));
      ink.hiddenEdgeColor.copy(srgb(p.outline.color));
      ink.edgeThickness = p.outline.thickness;
      vignette.enabled = p.vignette.enabled;
      vignette.uniforms.amount.value = p.vignette.amount;
      smaa.enabled = p.smaa;
    },
    /**
     * True when no effect needs the composer. Then render() draws straight to
     * the canvas -- the renderer's own tone mapping and MSAA do the rest -- and
     * skips three full-screen passes. That is the difference between 3 ms and
     * 300 ms a frame in software GL, and it matters on a weak laptop GPU too.
     */
    get direct() {
      return !ao.enabled && !bloom.enabled && !ink.enabled && !selection.enabled && !vignette.enabled;
    },
    setSelection(objects) {
      selection.selectedObjects = objects;
      selection.enabled = objects.length > 0;
    },
    setSize(width, height) {
      composer.setSize(width, height);
    },
    setPixelRatio(r) { composer.setPixelRatio(r); },
    render(dt) {
      if (this.direct) { renderer.setRenderTarget(null); renderer.render(scene, camera); return; }
      if (inkAll) ink.selectedObjects = collectMeshes();
      composer.render(dt);
    },
    dispose() { composer.dispose(); },
  };
}
