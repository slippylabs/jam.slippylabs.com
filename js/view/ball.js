// The Jam Ball: a gold ball with a bean face and a little crown on top, a
// blob shadow under it, and a sparkle trail while a shot is in the air (gold
// when it is a perfect one). Pure presentation.
//
//   const v = makeBallView(scene);  v.update({ x, y, z, st, sh, vx, vz }, dt, groundY)

import { THREE, PERF_LITE, disposeTree } from './stage.js';
import { BST, SH } from '../shared/ball.js';

// The trail's puffs share two materials (gold for a perfect release) and fade by shrinking.
const TRAIL_MATS = [new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7, depthWrite: false }), new THREE.MeshBasicMaterial({ color: '#ffe066', transparent: true, opacity: 0.8, depthWrite: false })];

export function makeBallView(scene) {
  const root = new THREE.Group();
  const R = 0.32;
  const ball = new THREE.Mesh(new THREE.SphereGeometry(R, 24, 16), new THREE.MeshStandardMaterial({ color: '#ffcf33', roughness: 0.35, metalness: 0.15, emissive: new THREE.Color('#ffb000').multiplyScalar(0.18) }));
  ball.castShadow = !PERF_LITE;
  root.add(ball);
  const face = new THREE.Group();
  const white = new THREE.MeshBasicMaterial({ color: '#ffffff' }), dark = new THREE.MeshBasicMaterial({ color: '#1b1030' });
  for (const x of [-0.1, 0.1]) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), white); e.position.set(x, 0.05, R - 0.02); e.scale.set(1, 1.25, 0.5); face.add(e);
    const p = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), dark); p.position.set(x, 0.04, R + 0.02); face.add(p);
  }
  ball.add(face);
  // The crown: a gold ring with five points.
  const crownMat = new THREE.MeshStandardMaterial({ color: '#ffe680', roughness: 0.2, metalness: 0.6, emissive: new THREE.Color('#ffd23f').multiplyScalar(0.2) });
  const crown = new THREE.Group();
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.08, 14, 1, true), crownMat);
  crown.add(band);
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2;
    const pt = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.11, 6), crownMat);
    pt.position.set(Math.cos(a) * 0.155, 0.09, Math.sin(a) * 0.155);
    crown.add(pt);
  }
  crown.position.y = R + 0.02;
  ball.add(crown);
  const glow = new THREE.Mesh(new THREE.SphereGeometry(R * 1.6, 16, 10), new THREE.MeshBasicMaterial({ color: '#fff3a0', transparent: true, opacity: 0.0, depthWrite: false, blending: THREE.AdditiveBlending }));
  root.add(glow);
  const blob = new THREE.Mesh(new THREE.CircleGeometry(0.42, 18), new THREE.MeshBasicMaterial({ color: '#2a1030', transparent: true, opacity: 0.3, depthWrite: false }));
  blob.rotation.x = -Math.PI / 2;
  scene.add(blob);
  scene.add(root);
  const trail = [];
  const trailGeo = new THREE.SphereGeometry(0.12, 8, 6);
  let spin = 0, tT = 0;
  return {
    root,
    update(s, dt, groundY) {
      root.visible = !!s;
      blob.visible = !!s && groundY !== null;
      if (s) {
        root.position.set(s.x, s.y, s.z);
        const hs = Math.hypot(s.vx || 0, s.vz || 0);
        // Held: it faces where its carrier faces; free: it tumbles along.
        if (s.st === BST.HELD) { ball.rotation.set(0, s.f ?? 0, 0); spin = 0; }
        else { spin += hs * dt / R; ball.rotation.set(spin, Math.atan2(s.vx || 0, s.vz || 0), 0); }
        glow.material.opacity = s.st === BST.SHOT ? ((s.sh & SH.PERFECT) ? 0.45 : 0.18) : s.st === BST.LOOSE ? 0.1 + Math.sin(performance.now() / 200) * 0.06 : 0;
        if (groundY !== null) { blob.position.set(s.x, groundY + 0.02, s.z); blob.scale.setScalar(Math.max(0.4, 1 - (s.y - groundY) * 0.06)); }
        tT -= dt;
        if ((s.st === BST.SHOT || s.st === BST.PASS) && tT <= 0 && trail.length < 40) {
          tT = PERF_LITE ? 0.06 : 0.03;
          const m = new THREE.Mesh(trailGeo, TRAIL_MATS[(s.sh & SH.PERFECT) ? 1 : 0]);
          m.position.set(s.x, s.y, s.z);
          scene.add(m);
          trail.push({ m, t: 0 });
        }
      }
      for (let i = trail.length - 1; i >= 0; i--) {
        const p = trail[i];
        p.t += dt;
        p.m.scale.setScalar(1 - p.t);
        if (p.t >= 0.5) { scene.remove(p.m); trail.splice(i, 1); }
      }
    },
    dispose() { scene.remove(root); scene.remove(blob); disposeTree(root); disposeTree(blob); trailGeo.dispose(); for (const p of trail) scene.remove(p.m); },
  };
}
