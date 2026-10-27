// The geometry of a compiled prim, and how to put it where pose() says.
// Imports three.js and nothing else -- no DOM -- so tools/course_check.mjs can
// build the very meshes the game draws and raycast them against the physics.

import * as THREE from '../vendor/slipkit/1.15.0/render/three.js';

/** Box UVs in WORLD metres (one texture tile per 2 m), so a 26 m slab and a 3 m pad have the same size checks. */
function worldUVs(geo, tile = 2) {
  const pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i));
    if (ny > 0.5) uv.setXY(i, x / tile, z / tile); else if (nx > 0.5) uv.setXY(i, z / tile, y / tile); else uv.setXY(i, x / tile, y / tile);
  }
  uv.needsUpdate = true;
}

/** The mesh geometry for prim p (a box gets world-metre UVs when it is patterned). */
export function primGeometry(p, patterned = false) {
  if (p.shape === 'box') {
    const geo = new THREE.BoxGeometry(p.hx * 2, p.hy * 2, p.hz * 2);
    if (patterned) worldUVs(geo, p.mat === 'hazard' ? 1 : 2);
    return geo;
  }
  if (p.shape === 'cyl') {
    // A cylinder lying on its side (a log, a drum) is seen and stood on along its curve: more facets.
    const lying = p.rest.pitch || p.rest.roll;
    const geo = new THREE.CylinderGeometry(p.r, p.r, p.hh * 2, Math.max(lying ? 48 : 16, Math.round(p.r * (lying ? 16 : 10))), 1);
    if (patterned && p.pattern !== 'rings') { const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (Math.PI * p.r), uv.getY(i) * p.hh); uv.needsUpdate = true; }
    return geo;
  }
  return new THREE.SphereGeometry(p.r, 28, 18);
}

const M4 = new THREE.Matrix4(), Qr = new THREE.Quaternion(), AX = new THREE.Vector3(1, 0, 0);
export function place(mesh, P, roll = 0) {
  const m = P.m;
  M4.set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
  mesh.quaternion.setFromRotationMatrix(M4);
  if (roll) mesh.quaternion.multiply(Qr.setFromAxisAngle(AX, roll));
  mesh.position.set(P.c[0], P.c[1], P.c[2]);
}

