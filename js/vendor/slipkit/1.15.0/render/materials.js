// Materials and colour, three.js side.
//
// Colours arrive as sRGB hex (what a picker shows) and are converted to
// three's linear working space exactly once, here. shadeColor() does its HSL
// arithmetic in sRGB -- doing it on the linear channels is the Skate Park bug
// that turned "10% darker" into 45% darker.

import * as THREE from './three.js';
import { resolveMaterial } from '../core/materials.js';
import { texturesFor } from './texture.js';
import { applyShader, SHADER_PRESETS } from './shaders.js';

/** sRGB hex -> THREE.Color in the linear working space. */
export function srgb(hex) {
  return new THREE.Color().setStyle(hex, THREE.SRGBColorSpace);
}

/** Lighten/darken a THREE.Color by an absolute amount of sRGB lightness. */
export function shadeColor(color, dl, ds = 0) {
  const hsl = { h: 0, s: 0, l: 0 };
  color.getHSL(hsl, THREE.SRGBColorSpace);
  return color.clone().setHSL(hsl.h, Math.max(0, Math.min(1, hsl.s + ds)), Math.max(0, Math.min(1, hsl.l + dl)), THREE.SRGBColorSpace);
}

let toonRamp = null;
/** A 4-step ramp for MeshToonMaterial. NearestFilter or the steps blur away. */
function toonGradient() {
  if (toonRamp) return toonRamp;
  const data = new Uint8Array([70, 140, 210, 255]);
  toonRamp = new THREE.DataTexture(data, data.length, 1, THREE.RedFormat);
  toonRamp.minFilter = toonRamp.magFilter = THREE.NearestFilter;
  toonRamp.generateMipmaps = false;
  toonRamp.needsUpdate = true;
  return toonRamp;
}

/** A three material from a spec ({ preset, ...overrides }) or an already-resolved one. */
export function makeMaterial(spec, { vertexColors = false, shaders = null } = {}) {
  const m = spec && spec.kind && spec.color && spec.preset ? spec : resolveMaterial(spec);
  const common = { color: srgb(m.color), vertexColors };
  if (m.opacity < 1) Object.assign(common, { transparent: true, opacity: m.opacity, depthWrite: m.opacity > 0.6 });
  let mat;
  if (m.kind === 'basic') {
    mat = new THREE.MeshBasicMaterial(common);
  } else if (m.kind === 'toon') {
    mat = new THREE.MeshToonMaterial({ ...common, gradientMap: toonGradient() });
    if (m.emissiveIntensity > 0) { mat.emissive = srgb(m.emissive); mat.emissiveIntensity = m.emissiveIntensity; }
  } else {
    mat = new THREE.MeshStandardMaterial({
      ...common,
      roughness: m.roughness,
      metalness: m.metalness,
      flatShading: !!m.flat,
      emissive: srgb(m.emissive || '#000000'),
      emissiveIntensity: m.emissiveIntensity || 0,
    });
  }
  if (m.texture && mat.isMeshStandardMaterial) {
    const t = texturesFor(m.texture);
    mat.map = t.map; mat.normalMap = t.normalMap; mat.roughnessMap = t.roughnessMap;
    mat.normalScale.set(t.bump, t.bump);
    mat.color.set(0xffffff);      // the albedo map carries the colour
  }
  if (m.shader && mat.isMeshStandardMaterial) {
    const custom = shaders && shaders[m.shader];
    applyShader(mat, custom || (SHADER_PRESETS[m.shader] ? m.shader : null));
  }
  mat.userData.spec = m;
  return mat;
}

/** Cache materials by their resolved spec, so identical looks share one program and one draw state. */
export function materialCache() {
  const map = new Map();
  return {
    get(spec, opts = {}) {
      const m = resolveMaterial(spec);
      const custom = m.shader && opts.shaders?.[m.shader];
      const key = JSON.stringify(m) + (opts.vertexColors ? '|vc' : '') + (custom ? JSON.stringify(custom) : '');
      let mat = map.get(key);
      if (!mat) { mat = makeMaterial(m, opts); map.set(key, mat); }
      return mat;
    },
    dispose() { for (const m of map.values()) m.dispose(); map.clear(); },
  };
}
