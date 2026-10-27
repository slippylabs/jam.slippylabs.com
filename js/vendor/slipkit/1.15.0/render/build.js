// buildScene: meshes from COMPILED primitives -- never from the document.
//
// Geometry comes from kit/core/geom.js, the same module the physics colliders
// and the audit read, so what you see is what you collide with. Rails, stairs
// and ramps included: nothing here computes a shape of its own.

import * as THREE from './three.js';
import { geometryFor, scatterParts } from '../core/geom.js';
import { materialCache, makeMaterial } from './materials.js';
import { boxUVs } from './texture.js';
import { buildSkinned } from './skinned.js';

/** A BufferGeometry from kit/core/geom.js output. */
export function toBufferGeometry(g) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(g.positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(g.normals, 3));
  if (g.colors) geo.setAttribute('color', new THREE.BufferAttribute(g.colors, 3));
  // Box-projected UVs (metres), so procedural textures map on every primitive.
  geo.setAttribute('uv', new THREE.BufferAttribute(boxUVs(g.positions, g.normals), 2));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export function geometryCache() {
  const map = new Map();
  return {
    get(prim) {
      // Terrain params include the painted height data; the compiled heights are
      // cached by it already, but a key this long is still cheap next to the mesh.
      // A mesh's params name an asset; the asset's SPEC is what shapes it, so it
      // must be in the key or an edited asset keeps serving its old mesh.
      // A road's shape also depends on the ground under it (its drape), and a
      // terrain's on the roads graded across it.
      const key = prim.type + JSON.stringify(prim.params) + (prim.asset ? JSON.stringify(prim.asset) : '') + (prim.drape ? JSON.stringify(prim.drape) : '') + (prim.gradeKey !== undefined ? `#${prim.gradeKey}` : '');
      let geo = map.get(key);
      if (!geo) {
        const g = geometryFor(prim);
        if (!g) return null;
        geo = toBufferGeometry(g);
        map.set(key, geo);
      }
      return geo;
    },
    dispose() { for (const g of map.values()) g.dispose(); map.clear(); },
  };
}

/**
 * Build a THREE.Group holding one mesh per primitive. Each mesh carries
 * userData.id (the scene object id) so picking and physics sync can find it.
 *
 * Pass `caches` to share geometry/material caches across rebuilds.
 */
export function buildScene(compiled, { caches, shadows = true } = {}) {
  const geos = caches?.geometry || geometryCache();
  const mats = caches?.material || materialCache();
  const group = new THREE.Group();
  group.name = compiled.name || 'scene';
  const meshes = new Map();
  const animated = [];          // skinned characters: call update(dt) each frame
  for (const prim of compiled.prims) {
    if (prim.render === false) continue;
    if (prim.type === 'mesh' && (prim.asset?.gen === 'character' || prim.asset?.gen === 'animal')) {
      const g = geometryFor(prim);
      const ch = buildSkinned(g, mats.get(prim.material, { vertexColors: true }));
      ch.root.position.set(...prim.p); ch.root.quaternion.set(...prim.q);
      ch.root.visible = prim.visible;
      ch.root.userData.id = prim.id; ch.root.userData.type = 'mesh'; ch.root.userData.baseVisible = prim.visible;
      ch.play(prim.params.clip || 'idle', 0);
      group.add(ch.root); meshes.set(prim.id, ch.root); animated.push(ch);
      continue;
    }
    if (prim.type === 'scatter') {
      const inst = buildScatter(prim, shadows);
      if (inst) { group.add(inst); meshes.set(prim.id, inst); }
      continue;
    }
    const geo = geos.get(prim);
    if (!geo) continue;
    const mat = mats.get(prim.material, { vertexColors: !!geo.attributes.color, shaders: compiled.shaders });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = prim.name;
    mesh.position.set(prim.p[0], prim.p[1], prim.p[2]);
    mesh.quaternion.set(prim.q[0], prim.q[1], prim.q[2], prim.q[3]);
    mesh.visible = prim.visible;
    mesh.castShadow = shadows && prim.castShadow;
    mesh.receiveShadow = shadows && prim.receiveShadow;
    mesh.userData.id = prim.id;
    mesh.userData.type = prim.type;
    mesh.userData.baseVisible = prim.visible;
    group.add(mesh);
    meshes.set(prim.id, mesh);
  }
  return {
    group, meshes, animated,
    update(dt) { for (const a of animated) a.update(dt); },
    dispose() {
      for (const a of animated) a.dispose();
      if (!caches) { geos.dispose(); mats.dispose(); }
      group.removeFromParent();
    },
  };
}

/**
 * A scatter object: one InstancedMesh per part of its kind (trunk, foliage...),
 * every instance's matrix from the compiled placement. Tagged decor so
 * mesh/collider checks and picking-by-part leave it alone; the group carries
 * the scatter's id so the studio can still select it.
 */
export function buildScatter(prim, shadows = true) {
  const list = prim.instances || [];
  if (!list.length) return null;
  const g = new THREE.Group();
  g.name = prim.name;
  g.userData.id = prim.id;
  g.userData.decor = true;
  g.visible = prim.visible;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3();
  for (const part of scatterParts(prim.params.kind, prim.params.seed, prim.assetSpec)) {
    const color = part.role === 'a' ? prim.params.colorA : part.role === 'b' ? prim.params.colorB : '#ffffff';
    const mat = makeMaterial({ preset: 'clay', color, roughness: 0.9, flat: prim.params.kind === 'rock' || prim.params.kind === 'pine' }, { vertexColors: part.role === 'asset' });
    const im = new THREE.InstancedMesh(toBufferGeometry(part.geom), mat, list.length);
    list.forEach((it, k) => {
      p.set(...it.p); q.set(...it.q); sc.setScalar(it.s);
      im.setMatrixAt(k, m.compose(p, q, sc));
    });
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    im.castShadow = shadows && prim.castShadow;
    im.receiveShadow = shadows && prim.receiveShadow;
    im.userData.id = prim.id;
    im.userData.decor = true;
    g.add(im);
  }
  return g;
}

/** Copy physics transforms onto meshes (a Map from phys.transforms()). */
export function syncMeshes(meshes, transforms) {
  for (const [id, t] of transforms) {
    const m = meshes.get(id);
    if (!m) continue;
    m.position.set(t.p[0], t.p[1], t.p[2]);
    m.quaternion.set(t.q[0], t.q[1], t.q[2], t.q[3]);
    // A body disabled by a scrubbed recording (spawned later) is hidden, and
    // comes back when it exists again.
    m.visible = t.enabled !== false && m.userData.baseVisible !== false;
  }
}
