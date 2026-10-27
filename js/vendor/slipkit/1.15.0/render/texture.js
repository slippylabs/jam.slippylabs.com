// Procedural textures as three.js maps, cached by spec. The pixels come from
// kit/core/texgen.js (pure, deterministic), so every game regenerates the same
// maps from the few bytes a material stores.
//
// Geometry from geom.js has no authored UVs; build.js adds BOX-PROJECTED UVs
// (each triangle uses the two axes its normal is least aligned with, in
// metres), so a texture's `repeat` is "repeats per metre" on every face.
// Normal maps need no tangent attribute: three builds the tangent frame from
// screen-space derivatives when none is supplied.

import * as THREE from './three.js';
import { generateTexture } from '../core/texgen.js';

const cache = new Map();

export function texturesFor(ref, size = 256) {
  const key = JSON.stringify(ref) + size;
  if (cache.has(key)) return cache.get(key);
  const t = generateTexture(ref, size);
  const mk = (data, srgb) => {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    tex.repeat.set(ref.repeat || 1, ref.repeat || 1);
    return tex;
  };
  const maps = { map: mk(t.albedo, true), normalMap: mk(t.normal, false), roughnessMap: mk(t.roughness, false), bump: ref.bump ?? 1 };
  if (cache.size > 64) cache.delete(cache.keys().next().value);
  cache.set(key, maps);
  return maps;
}

/** Box-projected UVs for non-indexed triangles, in metres. */
export function boxUVs(positions, normals) {
  const uv = new Float32Array((positions.length / 3) * 2);
  for (let i = 0; i < positions.length; i += 9) {
    // One projection per triangle, from its averaged normal, so a face never tears.
    const nx = Math.abs(normals[i] + normals[i + 3] + normals[i + 6]);
    const ny = Math.abs(normals[i + 1] + normals[i + 4] + normals[i + 7]);
    const nz = Math.abs(normals[i + 2] + normals[i + 5] + normals[i + 8]);
    for (let k = 0; k < 3; k++) {
      const x = positions[i + k * 3], y = positions[i + k * 3 + 1], z = positions[i + k * 3 + 2];
      const o = (i / 3 + k) * 2;
      if (ny >= nx && ny >= nz) { uv[o] = x; uv[o + 1] = z; }
      else if (nx >= nz) { uv[o] = z; uv[o + 1] = y; }
      else { uv[o] = x; uv[o + 1] = y; }
    }
  }
  return uv;
}
