// The beans: a jelly-bean body, a face, stubby arms and feet, a name tag,
// and all the wobble -- squash on landing, lean into a turn, flail in the air,
// a forward flip on the double jump, a lunge on a tackle (or a dodge), a
// cartwheel when knocked flat, the ball held up overhead in both hands and a
// wind-up while a shot charges, a wave when calling for a pass. Pure
// presentation: the physics state comes from the snapshot (or the
// prediction), and nothing here feeds back into it.
//
//   const b = makeBean(color, name);  scene.add(b.root)
//   b.update(state, dt, now)          state: { x, y, z, vx, vy, vz, f, st, tt, g, sg, hb, ch, tk, dj }

import { THREE, PERF_LITE, textTexture } from './stage.js';
import { skinMaterial, dress } from './looks.js';
import { ST, BIG, PHYS, SHOT } from '../shared/rules.js';

const bodyGeo = new THREE.CapsuleGeometry(0.43, 0.5, 6, 16);
const eyeGeo = new THREE.SphereGeometry(0.12, 12, 8);
const pupilGeo = new THREE.SphereGeometry(0.06, 10, 6);
const armGeo = new THREE.CapsuleGeometry(0.09, 0.22, 4, 8);
const footGeo = new THREE.SphereGeometry(0.15, 10, 6);
const eyeMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
const pupilMat = new THREE.MeshBasicMaterial({ color: '#1b1030' });
const blobMat = new THREE.MeshBasicMaterial({ color: '#2a1030', transparent: true, opacity: 0.28, depthWrite: false });
const blobGeo = new THREE.CircleGeometry(0.5, 20);

export function makeBean(color, name, { me = false, look = null, team = -1, number = 0, accent = '#ffffff' } = {}) {
  const c = new THREE.Color(color);
  const mat = skinMaterial(color, look?.skin || null);
  const dark = new THREE.MeshStandardMaterial({ color: c.clone().multiplyScalar(0.55), roughness: 0.5 });
  const root = new THREE.Group();
  const tilt = new THREE.Group();      // lean, dive, tumble: rotates about the bean's middle
  tilt.position.y = 0.67;
  root.add(tilt);
  const squash = new THREE.Group();
  tilt.add(squash);
  const body = new THREE.Mesh(bodyGeo, mat);
  body.castShadow = !PERF_LITE;
  squash.add(body);
  const face = new THREE.Group();
  face.position.set(0, 0.24, 0.36);
  const eyes = new THREE.Group();
  face.add(eyes);
  for (const x of [-0.14, 0.14]) {
    const e = new THREE.Mesh(eyeGeo, eyeMat); e.position.set(x, 0, 0); e.scale.set(1, 1.15, 0.6); eyes.add(e);
    const p = new THREE.Mesh(pupilGeo, pupilMat); p.position.set(x, -0.01, 0.07); eyes.add(p);
  }
  squash.add(face);
  const worn = dress({ squash, face, eyes, bodyMat: mat }, look);
  // A team band round the middle: white on Pink, white on Blue -- the body colour is the team's shade.
  // The club kit: a band round the middle in the club's accent colour, and the jersey number on the back.
  let band = null, jersey = null;
  if (team >= 0) {
    band = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.05, 6, 24), new THREE.MeshStandardMaterial({ color: accent, roughness: 0.5 }));
    band.rotation.x = Math.PI / 2; band.position.y = -0.2;
    squash.add(band);
    if (number) {
      jersey = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.42), new THREE.MeshBasicMaterial({ map: textTexture(String(number), { w: 64, h: 64, fg: accent, font: '900 54px system-ui, sans-serif' }), transparent: true }));
      jersey.position.set(0, 0.08, -0.445); jersey.rotation.y = Math.PI;
      squash.add(jersey);
    }
  }
  // An emote: a pose for a moment and its icon in a bubble over the head.
  const bubble = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false }));
  bubble.scale.set(0.8, 0.8, 1); bubble.position.y = 3.0; bubble.visible = false; bubble.renderOrder = 11;
  root.add(bubble);
  let emoT = 0, emoK = 0;
  const arms = [-1, 1].map((sx) => {
    const pivot = new THREE.Group();
    pivot.position.set(sx * 0.42, 0.05, 0);
    const a = new THREE.Mesh(armGeo, mat);
    a.position.y = -0.17;
    pivot.add(a);
    squash.add(pivot);
    return pivot;
  });
  const feet = [-1, 1].map((sx) => {
    const f = new THREE.Mesh(footGeo, dark);
    f.scale.set(1, 0.6, 1.4);
    f.position.set(sx * 0.18, -0.62, 0.05);
    squash.add(f);
    return f;
  });
  const blob = new THREE.Mesh(blobGeo, blobMat);
  blob.rotation.x = -Math.PI / 2;
  root.add(blob);
  // Name tag: a sprite that always faces the camera.
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: textTexture(name || ' ', { w: 256, h: 64, fg: me ? '#ffe066' : '#ffffff', font: '800 36px system-ui, sans-serif' }), depthTest: false, transparent: true }));
  tag.scale.set(1.9, 0.48, 1);
  tag.position.y = 2.4;      // above the ball a carrier holds overhead
  tag.renderOrder = 10;
  root.add(tag);

  // Animation state.
  let phase = 0, wasG = 1, sq = 0, sqv = 0, leanX = 0, leanZ = 0, spinA = 0, flat = 0, puff = null, lastVy = 0;
  let flip = 0, wasDj = 0, callT = 0, size = 1;
  const vPrev = { x: 0, z: 0 };

  let trailT = 0;
  function update(s, dt, now, groundY) {
    const st = s.st;
    root.visible = st !== ST.POOF;
    if (!root.visible) return;
    worn.update(dt, now, s);
    // A trail: a puff behind a bean on the move (the caller supplies the particles: see makePuffs().trail).
    trailT -= dt;
    if (worn.trail && trailT <= 0 && Math.hypot(s.vx, s.vy, s.vz) > 2.5 && api.onTrail) { trailT = 0.07; api.onTrail(worn.trail, s.x, s.y + 0.5, s.z); }
    root.position.set(s.x, s.y, s.z);
    root.rotation.y = s.f;
    // Big Bean: grows (and shrinks back) over a moment, the whole bean -- name tag included.
    size += ((s.bg > 0 ? BIG.scale : 1) - size) * Math.min(1, dt * 7);
    root.scale.setScalar(size);
    const hs = Math.hypot(s.vx, s.vz);
    // Squash spring: kicked by landing, settles back.
    if (s.g && !wasG) { sqv -= Math.min(6, Math.abs(lastVy) * 0.35 + 1.5); }
    wasG = s.g; lastVy = s.vy;
    sqv += (-sq * 140 - sqv * 12) * dt; sq += sqv * dt;
    const air = !s.g;
    const stretch = air ? Math.max(-0.12, Math.min(0.14, s.vy * 0.012)) : 0;
    const k = 1 + sq + stretch;
    squash.scale.set(1 / Math.sqrt(Math.max(0.5, k)), k, 1 / Math.sqrt(Math.max(0.5, k)));
    // Lean into acceleration (in the bean's own frame).
    const ax = (s.vx - vPrev.x) / Math.max(dt, 1e-3), az = (s.vz - vPrev.z) / Math.max(dt, 1e-3);
    vPrev.x = s.vx; vPrev.z = s.vz;
    const cf = Math.cos(s.f), sf = Math.sin(s.f);
    const fwd = ax * sf + az * cf, side = ax * cf - az * sf;
    const tLeanX = Math.max(-0.35, Math.min(0.35, fwd * 0.012 + hs * 0.025));
    const tLeanZ = Math.max(-0.3, Math.min(0.3, side * 0.01));
    const e = 1 - Math.exp(-dt * 10);
    leanX += (tLeanX - leanX) * e; leanZ += (tLeanZ - leanZ) * e;
    // Pose by state.
    let rx = leanX, rz = -leanZ;
    const reel = s.sg > 0 ? s.sg / PHYS.stagger : 0;
    const holding = !!s.hb && st === ST.RUN, wind = holding ? Math.min(1, (s.ch || 0) / SHOT.full) : 0;
    // The double jump: one forward flip.
    if (s.dj && !wasDj) flip = 1;
    wasDj = s.dj ? 1 : 0;
    if (flip > 0) { flip = Math.max(0, flip - dt / 0.42); rx += (1 - flip) * Math.PI * 2 * (flip > 0 ? 1 : 0); }
    if (wind) rx -= 0.3 * wind;
    callT = Math.max(0, callT - dt);
    emoT = Math.max(0, emoT - dt);
    bubble.visible = emoT > 0;
    if (emoT > 0) bubble.position.y = 2.9 + Math.sin(now * 5) * 0.08;
    if (reel) { rz += Math.sin(now * 28) * 0.28 * reel; rx -= 0.25 * reel; }
    if (st === ST.DIVE) { flat += (1 - flat) * (1 - Math.exp(-dt * 14)); spinA = 0; }
    else if (st === ST.TUMBLE) {
      // A knocked bean cartwheels while it flies, and lies flat once it is down.
      if (!s.g) spinA += dt * (6 + hs * 0.6); else spinA += (Math.round(spinA / (Math.PI * 2)) * Math.PI * 2 - spinA) * (1 - Math.exp(-dt * 8));
      flat += ((s.g ? 1 : 0.5) - flat) * (1 - Math.exp(-dt * 8));
    } else { flat += (0 - flat) * (1 - Math.exp(-dt * 9)); spinA *= Math.exp(-dt * 10); }
    rx += flat * (Math.PI / 2 - 0.05) + spinA;
    tilt.rotation.set(rx, 0, rz);
    tilt.position.y = 0.67 - flat * 0.35;
    // Limbs.
    phase += dt * (s.g ? hs * 2.1 : 9);
    const swing = s.g && st === ST.RUN ? Math.min(1, hs / 5) : 0;
    if (emoT > 0 && st === ST.RUN && !holding) {
      // 1 Basketball: spin an imaginary ball on a finger; 2 Cheer: both arms up, bouncing;
      // 3 Self High Five: clap overhead; 4 Warm Up: arm circles and squats.
      const w = now * 10;
      if (emoK === 1) { arms[0].rotation.set(0, 0, -2.9); arms[1].rotation.set(0, 0, 0.4 + Math.sin(w) * 0.2); squash.position.y = 0; }
      else if (emoK === 2) { arms[0].rotation.set(0, 0, -2.5 + Math.sin(w) * 0.4); arms[1].rotation.set(0, 0, 2.5 - Math.sin(w) * 0.4); squash.position.y = Math.abs(Math.sin(w * 0.6)) * 0.3; }
      else if (emoK === 3) { const c = Math.abs(Math.sin(w * 0.8)); arms[0].rotation.set(0, 0, -2.3 - c * 0.6); arms[1].rotation.set(0, 0, 2.3 + c * 0.6); squash.position.y = 0; }
      else { arms[0].rotation.set(w * 0.5, 0, -1.4); arms[1].rotation.set(w * 0.5, 0, 1.4); squash.position.y = -Math.abs(Math.sin(w * 0.4)) * 0.2; }
    } else if (holding) {
      // The ball overhead in both hands, pulled back as the shot charges.
      arms[0].rotation.set(-0.4 * wind, 0, -2.75); arms[1].rotation.set(-0.4 * wind, 0, 2.75);
      squash.position.y = 0;
    } else if (callT > 0 && st === ST.RUN) {
      // "Pass to me!": one arm up, waving.
      arms[0].rotation.set(0, 0, -2.6 + Math.sin(now * 14) * 0.35); arms[1].rotation.set(0, 0, 0.25);
      squash.position.y = 0;
    } else if (st === ST.DIVE) {
      arms[0].rotation.set(-2.9, 0, 0.2); arms[1].rotation.set(-2.9, 0, -0.2);
      squash.position.y = 0;
    } else if (air || st === ST.TUMBLE || reel) {
      const w = Math.sin(phase * 1.6);
      arms[0].rotation.set(w * 0.8, 0, -1.9 - w * 0.4); arms[1].rotation.set(-w * 0.8, 0, 1.9 + w * 0.4);
      squash.position.y = 0;
    } else {
      const w = Math.sin(phase) * swing;
      arms[0].rotation.set(w * 1.1, 0, -0.25); arms[1].rotation.set(-w * 1.1, 0, 0.25);
      squash.position.y = Math.abs(Math.sin(phase)) * 0.08 * swing;
    }
    feet[0].position.z = 0.05 + Math.sin(phase) * 0.18 * swing; feet[1].position.z = 0.05 - Math.sin(phase) * 0.18 * swing;
    // Blob shadow on whatever is below.
    if (groundY !== null && groundY !== undefined && s.y - groundY < 12) {
      blob.visible = true;
      blob.position.y = groundY - s.y + 0.03;
      const sc = Math.max(0.35, 1 - (s.y - groundY) * 0.08);
      blob.scale.setScalar(sc);
    } else blob.visible = false;
  }

  const api = {
    root, update, onTrail: null,
    call() { callT = 1.2; },
    get emoting() { return emoT > 0; },
    emote(k, icon) {
      emoT = 1.8; emoK = k;
      if (icon) { bubble.material.map?.dispose(); bubble.material.map = textTexture(icon, { w: 96, h: 96, font: '64px system-ui, sans-serif', stroke: null }); bubble.material.needsUpdate = true; }
    },
    setTag(on) { tag.visible = on; },
    dispose() { if (band) { band.geometry.dispose(); band.material.dispose(); } if (jersey) { jersey.geometry.dispose(); jersey.material.map.dispose(); jersey.material.dispose(); } bubble.material.map?.dispose(); bubble.material.dispose(); mat.map?.dispose(); mat.dispose(); dark.dispose(); worn.dispose(); tag.material.map.dispose(); tag.material.dispose(); },
  };
  return api;
}

function heartGeo() {
  const sh = new THREE.Shape();
  sh.moveTo(0, -0.5);
  sh.bezierCurveTo(-0.9, 0.1, -0.5, 0.75, 0, 0.35);
  sh.bezierCurveTo(0.5, 0.75, 0.9, 0.1, 0, -0.5);
  return new THREE.ShapeGeometry(sh, 10);
}
const TRAIL = {
  'trail.sparkles': { geo: new THREE.OctahedronGeometry(0.5), colors: ['#fff6a8', '#ffffff', '#ffd23f'], size: 0.16, rise: 0.8, life: 0.7, opacity: 1, spin: 9 },
  'trail.bubbles': { geo: new THREE.SphereGeometry(0.5, 10, 8), colors: ['#bfe9ff', '#d8f6ff', '#9fd9ff'], size: 0.24, rise: 1.4, life: 1.0, opacity: 0.55, spin: 0 },
  'trail.hearts': { geo: heartGeo(), colors: ['#ff5fa2', '#ff8fc4', '#ff3d6e'], size: 0.3, rise: 1.0, life: 0.9, opacity: 1, spin: 0 },
};

/** A puff of candy smoke where a bean fell out or reappeared: a handful of spheres that grow and fade. */
export function makePuffs(scene) {
  const live = [];
  const geo = new THREE.SphereGeometry(0.35, 10, 8);
  return {
    burst(x, y, z, color = '#ffffff', n = 10) {
      for (let i = 0; i < n; i++) {
        const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false }));
        m.position.set(x, y, z);
        const a = Math.random() * Math.PI * 2, up = Math.random();
        live.push({ m, vx: Math.cos(a) * (2 + Math.random() * 3), vy: 1 + up * 4, vz: Math.sin(a) * (2 + Math.random() * 3), life: 0.7 + Math.random() * 0.3, t: 0 });
        scene.add(m);
      }
    },
    confetti(x, y, z, n = 40) {
      const cols = ['#ff7eb6', '#7cc8ff', '#ffe066', '#6ff0c4', '#c6a0ff', '#ff9f5a'];
      for (let i = 0; i < n; i++) {
        const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: cols[i % cols.length], transparent: true, depthWrite: false }));
        m.scale.set(0.35, 0.12, 0.35);
        m.position.set(x + (Math.random() - 0.5) * 6, y + 3 + Math.random() * 2, z + (Math.random() - 0.5) * 3);
        live.push({ m, vx: (Math.random() - 0.5) * 6, vy: 4 + Math.random() * 6, vz: (Math.random() - 0.5) * 6, life: 1.6 + Math.random(), t: 0, g: 9, spin: Math.random() * 10 });
        scene.add(m);
      }
    },
    /** One trail particle: a sparkle, a bubble or a heart, drifting up and fading. */
    trail(kind, x, y, z) {
      if (live.length > 260) return;
      const t = TRAIL[kind];
      if (!t) return;
      const mat = new THREE.MeshBasicMaterial({ color: t.colors[(Math.random() * t.colors.length) | 0], transparent: true, opacity: t.opacity, depthWrite: false, side: THREE.DoubleSide });
      const m = new THREE.Mesh(t.geo, mat);
      m.position.set(x + (Math.random() - 0.5) * 0.5, y + (Math.random() - 0.5) * 0.5, z + (Math.random() - 0.5) * 0.5);
      m.scale.setScalar(t.size * (0.7 + Math.random() * 0.6));
      live.push({ m, vx: (Math.random() - 0.5) * 0.6, vy: t.rise, vz: (Math.random() - 0.5) * 0.6, life: t.life, t: 0, g: 0.001, spin: t.spin, trail: true });
      scene.add(m);
    },
    update(dt) {
      for (let i = live.length - 1; i >= 0; i--) {
        const p = live[i];
        p.t += dt;
        if (p.g) p.vy -= p.g * dt; else { p.vx *= 0.92; p.vy *= 0.92; p.vz *= 0.92; }
        p.m.position.x += p.vx * dt; p.m.position.y += p.vy * dt; p.m.position.z += p.vz * dt;
        if (p.spin) p.m.rotation.x += p.spin * dt;
        const u = p.t / p.life;
        if (!p.g) p.m.scale.setScalar(1 + u * 1.8);
        if (p.trail) p.vy *= 0.97;
        p.m.material.opacity = Math.max(0, 0.9 * (1 - u));
        if (u >= 1) { p.m.parent?.remove(p.m); p.m.material.dispose(); live.splice(i, 1); }
      }
    },
    clear() { for (const p of live) { p.m.parent?.remove(p.m); p.m.material.dispose(); } live.length = 0; },
  };
}
