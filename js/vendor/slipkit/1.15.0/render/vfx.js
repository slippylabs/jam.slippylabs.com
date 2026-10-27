// Particle effects on screen: kit/core/vfx.js evaluated at time t, drawn as
// one THREE.Points per effect with per-particle colour, alpha, size and spin.
//
//   const fx = createVfx(config);   scene.add(fx.object);
//   each frame: fx.update(t);       // t in seconds; any t, any order
//
// Nothing is carried between frames -- update(t) rebuilds the buffers from
// systemAt(config, t) -- so scrubbing, pausing and reversing are free and the
// effect is identical at every frame rate.

import * as THREE from './three.js';
import { systemAt, normalizeVfx } from '../core/vfx.js';

const SHAPES = { soft: 0, spark: 1, ring: 2, square: 3 };

const vertexShader = /* glsl */`
  attribute float aSize; attribute float aAlpha; attribute float aRot; attribute vec3 aColor;
  varying float vAlpha; varying float vRot; varying vec3 vColor;
  uniform float uScale;
  void main() {
    vAlpha = aAlpha; vRot = aRot; vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = aSize * uScale / max(0.001, -mv.z);
  }`;
const fragmentShader = /* glsl */`
  varying float vAlpha; varying float vRot; varying vec3 vColor;
  uniform int uShape;
  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float c = cos(vRot), s = sin(vRot);
    p = mat2(c, -s, s, c) * p;
    float r = length(p) * 2.0, a;
    if (uShape == 0) a = smoothstep(1.0, 0.0, r);
    else if (uShape == 1) a = smoothstep(0.18, 0.0, abs(p.y)) * smoothstep(0.5, 0.2, abs(p.x));
    else if (uShape == 2) a = smoothstep(0.25, 0.0, abs(r - 0.7));
    else a = step(max(abs(p.x), abs(p.y)), 0.42);
    a *= vAlpha;
    if (a < 0.003) discard;
    gl_FragColor = vec4(vColor, a);
    #include <colorspace_fragment>
  }`;

export function createVfx(configIn) {
  let config = normalizeVfx(configIn);
  const geo = new THREE.BufferGeometry();
  let cap = 0;
  const alloc = (n) => {
    cap = Math.max(64, n);
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(cap), 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(cap), 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aRot', new THREE.BufferAttribute(new Float32Array(cap), 1).setUsage(THREE.DynamicDrawUsage));
  };
  alloc(config.maxParticles);
  const mat = new THREE.ShaderMaterial({
    vertexShader, fragmentShader, transparent: true, depthWrite: false,
    uniforms: { uScale: { value: 600 }, uShape: { value: SHAPES[config.shape] ?? 0 } },
    blending: config.blend === 'additive' ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.userData.helper = true;          // not an outline or pick target
  let last = [];
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));   // colours are sRGB bytes

  return {
    object: points,
    get config() { return config; },
    get count() { return last.length; },
    setConfig(c) {
      config = normalizeVfx(c);
      if (config.maxParticles > cap) alloc(config.maxParticles);
      mat.uniforms.uShape.value = SHAPES[config.shape] ?? 0;
      mat.blending = config.blend === 'additive' ? THREE.AdditiveBlending : THREE.NormalBlending;
      mat.needsUpdate = true;
    },
    /** Draw the effect as it is at time t. */
    update(t, viewportHeight = 800) {
      last = systemAt(config, t);
      const P = geo.attributes.position.array, C = geo.attributes.aColor.array, S = geo.attributes.aSize.array, A = geo.attributes.aAlpha.array, Rr = geo.attributes.aRot.array;
      const n = Math.min(last.length, cap);
      for (let i = 0; i < n; i++) {
        const p = last[i];
        P[i * 3] = p.p[0]; P[i * 3 + 1] = p.p[1]; P[i * 3 + 2] = p.p[2];
        C[i * 3] = lin(p.r / 255); C[i * 3 + 1] = lin(p.g / 255); C[i * 3 + 2] = lin(p.b / 255);
        S[i] = p.size; A[i] = p.alpha; Rr[i] = p.rotation;
      }
      geo.setDrawRange(0, n);
      for (const k of ['position', 'aColor', 'aSize', 'aAlpha', 'aRot']) geo.attributes[k].needsUpdate = true;
      mat.uniforms.uScale.value = viewportHeight * 0.9;
      return n;
    },
    dispose() { geo.dispose(); mat.dispose(); },
  };
}
