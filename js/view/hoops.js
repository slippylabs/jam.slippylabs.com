// The hoops: an orange rim, a net that swishes, and -- for the team you play
// for -- a tall beam of light over the hoop you shoot at with a tick, and a
// cross over your own (Crown Jam's HUD marks them the same way). The rim's
// collider is arena prims (sixteen small balls); this is only its look.
//
//   const h = buildHoops(scene, arena)
//   h.setTeam(t)     t = the viewer's team (-1: spectating, no marks)
//   h.swish(k)       hoop k's net jumps (a goal)
//   h.update(now)

import { THREE, PERF_LITE, textTexture } from './stage.js';

export function buildHoops(scene, arena) {
  const rimMat = new THREE.MeshStandardMaterial({ color: '#ff7a1a', roughness: 0.35, metalness: 0.3, emissive: new THREE.Color('#ff7a1a').multiplyScalar(0.15) });
  const netMat = new THREE.MeshBasicMaterial({ color: '#ffffff', wireframe: true, transparent: true, opacity: 0.85 });
  const hoops = arena.hoops.map((H) => {
    const g = new THREE.Group();
    g.position.set(H.x, H.y, H.z);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(H.r, 0.07, 10, 36), rimMat);
    rim.rotation.x = Math.PI / 2;
    rim.castShadow = !PERF_LITE;
    g.add(rim);
    const net = new THREE.Mesh(new THREE.CylinderGeometry(H.r, H.r * 0.55, 0.9, 16, 3, true), netMat);
    net.position.y = -0.45;
    g.add(net);
    // The target beam (hidden until setTeam) and the tick / cross over the rim.
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 30, 20, 1, true),
      new THREE.MeshBasicMaterial({ color: '#fff3a0', transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    beam.position.y = 15;
    beam.visible = false;
    g.add(beam);
    const mk = (txt, fg) => {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: textTexture(txt, { w: 128, h: 128, fg, font: '900 104px system-ui, sans-serif' }), transparent: true, depthTest: false }));
      s.scale.set(1.3, 1.3, 1); s.position.y = 2.6; s.renderOrder = 9; s.visible = false;
      g.add(s);
      return s;
    };
    const tick = mk('✓', '#7dff8a'), cross = mk('✗', '#ff5a6a');
    scene.add(g);
    return { H, g, net, beam, tick, cross, sw: 0 };
  });
  return {
    setTeam(t) {
      for (const h of hoops) {
        const target = t >= 0 && h.H.team !== t, own = t >= 0 && h.H.team === t;
        h.beam.visible = target; h.tick.visible = target; h.cross.visible = own;
      }
    },
    swish(k) { if (hoops[k]) hoops[k].sw = 1; },
    update(now) {
      for (const h of hoops) {
        h.sw = Math.max(0, h.sw - 1 / 50);
        const s = 1 + Math.sin(h.sw * 18) * 0.25 * h.sw;
        h.net.scale.set(1 / s, s, 1 / s);
        h.net.position.y = -0.45 * s;
        h.beam.material.opacity = 0.16 + Math.sin(now * 3) * 0.05;
        h.tick.position.y = 2.6 + Math.sin(now * 2.5) * 0.15;
      }
    },
  };
}
