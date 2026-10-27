// Around the pitch: the stands packed with a bean crowd in both teams'
// colours (instanced, a few draw calls), the inflatable bean statues on the
// corner slopes, and the DJ speaker gantry behind each goal. Scenery only:
// none of it is in the physics (the stands are behind the walls).
//
//   const c = buildCrowd(scene, arena);  c.update(now);  c.cheer(team)

import { THREE, PERF_LITE } from './stage.js';

const PINK = ['#ff5fa2', '#ff86bb', '#ffc2dc', '#e8478d'];
const BLUE = ['#3fb7ff', '#73cbff', '#bfe6ff', '#279de6'];
const MIX = ['#ffe066', '#6ff0c4', '#c6a0ff', '#ff9f5a', '#ffffff'];

export function buildCrowd(scene, arena) {
  let PAL = [PINK, BLUE];
  const W = arena.bounds;
  const standMat = new THREE.MeshLambertMaterial({ color: '#cdb8f0' });
  const stands = new THREE.Group();
  // Tiered stands on all four sides, stepping up and back from the wall tops.
  const tiers = PERF_LITE ? 4 : 6;
  const spots = [];
  for (let k = 0; k < tiers; k++) {
    const y = 4 + k * 1.5, out = 1 + k * 1.6;
    for (const s of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.5, W.z * 2 + out * 2), standMat);
      side.position.set(s * (W.x + out + 0.8), y, 0);
      stands.add(side);
      const end = new THREE.Mesh(new THREE.BoxGeometry(W.x * 2 + out * 2 + 3.2, 1.5, 1.6), standMat);
      end.position.set(0, y, s * (W.z + out + 0.8));
      stands.add(end);
      const step = PERF_LITE ? 2.2 : 1.4;
      for (let z = -W.z - out + 1; z <= W.z + out - 1; z += step) spots.push([s * (W.x + out + 0.8), y + 0.75, z, s * -Math.PI / 2, z < 0 ? 0 : 1]);
      for (let x = -W.x - out + 1; x <= W.x + out - 1; x += step) spots.push([x, y + 0.75, s * (W.z + out + 0.8), s > 0 ? Math.PI : 0, s < 0 ? 0 : 1]);
    }
  }
  scene.add(stands);
  const N = spots.length;
  const body = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.32, 0.4, 4, 8), new THREE.MeshLambertMaterial({ color: '#ffffff' }), N);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3(), c = new THREE.Color();
  const UP = new THREE.Vector3(0, 1, 0);
  const phase = new Float32Array(N);
  spots.forEach(([x, y, z, yaw, half], i) => {
    phase[i] = (i * 0.618) % 1 * Math.PI * 2;
    q.setFromAxisAngle(UP, yaw); p.set(x, y + 0.35, z);
    body.setMatrixAt(i, m.compose(p, q, s));
    const pal = (i * 7) % 5 === 0 ? MIX : PAL[half];
    body.setColorAt(i, c.set(pal[(i * 13) % pal.length]));
  });
  body.instanceMatrix.needsUpdate = true; body.instanceColor.needsUpdate = true;
  scene.add(body);

  // Inflatable beans on the corner slopes (their colliders are the arena's 'statue' prims).
  const statues = [];
  for (const pr of arena.prims) {
    if (pr.tag !== 'statue') continue;
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: pr.color, roughness: 0.25, metalness: 0.05 });
    const b = new THREE.Mesh(new THREE.CapsuleGeometry(1.15, 2.2, 8, 20), mat);
    b.position.y = 0.4;
    g.add(b);
    const eye = new THREE.MeshBasicMaterial({ color: '#ffffff' }), pup = new THREE.MeshBasicMaterial({ color: '#1b1030' });
    for (const x of [-0.38, 0.38]) {
      const e = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8), eye); e.position.set(x, 1.4, 0.98); e.scale.set(1, 1.2, 0.5); g.add(e);
      const pp = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 6), pup); pp.position.set(x, 1.38, 1.12); g.add(pp);
    }
    g.position.set(pr.rest.x, pr.rest.y - 0.2, pr.rest.z);
    g.rotation.y = Math.atan2(-pr.rest.x, -pr.rest.z);     // facing the pitch
    scene.add(g);
    statues.push({ g, ph: pr.rest.x * 0.3, mat, half: pr.rest.z < 0 ? 0 : 1 });
  }

  // A DJ gantry behind each goal: two speaker stacks either side, a light bar between.
  for (const H of arena.hoops) {
    const zz = H.z + Math.sign(H.z) * 1.6;
    for (const x of [-4.2, 4.2]) {
      const sp = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.4, 1.2), new THREE.MeshLambertMaterial({ color: '#2b2340' }));
      sp.position.set(x, 8.5, zz + Math.sign(H.z) * 0.8);
      scene.add(sp);
      const cone = new THREE.Mesh(new THREE.CircleGeometry(0.45, 18), new THREE.MeshBasicMaterial({ color: H.team === 0 ? '#ff86bb' : '#73cbff' }));
      cone.position.set(x, 8.5, zz + Math.sign(H.z) * 0.8 - Math.sign(H.z) * 0.61);
      if (H.z > 0) cone.rotation.y = Math.PI;
      scene.add(cone);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.4, 0.5), new THREE.MeshBasicMaterial({ color: '#fff3a0' }));
    bar.position.set(0, 10, zz + Math.sign(H.z) * 0.8);
    scene.add(bar);
  }

  let cheer = -1, cheerT = 0;
  /** Repaint for a match's two clubs (null: Pink and Blue): the crowd's colours and the statues. */
  function setClubs(clubs) {
    PAL = clubs ? clubs.map((k) => [k.color, k.light, k.walk || k.light, k.dark]) : [PINK, BLUE];
    spots.forEach(([, , , , half], i) => { const pal = (i * 7) % 5 === 0 ? MIX : PAL[half]; body.setColorAt(i, c.set(pal[(i * 13) % pal.length])); });
    body.instanceColor.needsUpdate = true;
    for (const st of statues) st.mat.color.set(clubs ? clubs[st.half].color : PAL[st.half][0]);
  }
  return {
    setClubs,
    cheer(team) { cheer = team; cheerT = 2.5; },
    update(now) {
      for (const st of statues) st.g.scale.set(1 + Math.sin(now * 1.3 + st.ph) * 0.02, 1 - Math.sin(now * 1.3 + st.ph) * 0.02, 1);
      if (PERF_LITE && cheerT <= 0) return;
      cheerT = Math.max(0, cheerT - 1 / 60);
      // The crowd bobs; the cheering half jumps.
      for (let i = 0; i < N; i++) {
        const [x, y, z, yaw, half] = spots[i];
        const jump = cheerT > 0 && half === cheer ? Math.abs(Math.sin(now * 9 + phase[i])) * 0.6 : Math.abs(Math.sin(now * 2 + phase[i])) * 0.06;
        q.setFromAxisAngle(UP, yaw); p.set(x, y + 0.35 + jump, z);
        body.setMatrixAt(i, m.compose(p, q, s));
      }
      body.instanceMatrix.needsUpdate = true;
    },
  };
}
