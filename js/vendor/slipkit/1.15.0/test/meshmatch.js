// Mesh-versus-collider agreement, by raycasting both.
//
// Casts a grid of vertical rays down through the scene, once against the
// three.js meshes and once against the Rapier colliders, and reports how far
// apart the first hits are. The kit builds both from one compiled source, so
// they should agree to within the tessellation of curved surfaces; this is the
// check that says so, and the one that fails the day somebody adds a shape to
// one side only.
//
// Needs three (for the Raycaster) and a physics world; no DOM.

import * as THREE from '../render/three.js';

// keepMesh(id) -> false leaves a mesh out: one with no collider by design
// (water, a glow) is not a mismatch, it is a ghost.
export function meshVsCollider(group, phys, bounds, { step = 0.25, top = null, keep = null, keepMesh = null } = {}) {
  const ray = new THREE.Raycaster();
  const down = new THREE.Vector3(0, -1, 0);
  const y0 = top ?? bounds.max[1] + 5;
  group.updateMatrixWorld(true);
  const targets = [];
  group.traverse((o) => { if (o.isMesh && o.visible && !o.userData.decor && (!keepMesh || keepMesh(o.userData.id))) targets.push(o); });
  const rows = [];
  let worst = 0, n = 0, missMesh = 0, missCollider = 0;
  // The grid is offset by an irrational fraction of a step. Authored scenes
  // put edges on round numbers, and a ray landing EXACTLY on an edge is a hit
  // for Rapier and a miss for three -- 51 false alarms along one planter.
  const off = step * 0.3819660113;
  for (let x = bounds.min[0] + off; x < bounds.max[0]; x += step) {
    for (let z = bounds.min[2] + off; z < bounds.max[2]; z += step) {
      ray.set(new THREE.Vector3(x, y0, z), down);
      ray.far = y0 - bounds.min[1] + 10;
      const hm = ray.intersectObjects(targets, false)[0];
      const hc = phys.castRay([x, y0, z], [0, -1, 0], ray.far, null, keep);
      if (!hm && !hc) continue;
      n++;
      if (!hm) { missMesh++; rows.push({ x, z, mesh: null, collider: hc.point[1] }); continue; }
      if (!hc) { missCollider++; rows.push({ x, z, mesh: hm.point.y, collider: null }); continue; }
      const d = Math.abs(hm.point.y - hc.point[1]);
      if (d > worst) worst = d;
      // World-space normal of the mesh face hit, so a caller can tell a gentle
      // surface from a silhouette, where the vertical gap is meaningless.
      const mn = hm.face ? hm.face.normal.clone().transformDirection(hm.object.matrixWorld) : null;
      rows.push({ x, z, mesh: hm.point.y, collider: hc.point[1], d, meshId: hm.object.userData.id, colliderId: hc.id, meshNy: mn ? mn.y : null, colliderNy: hc.normal[1] });
    }
  }
  return { samples: n, worst, missMesh, missCollider, rows };
}
