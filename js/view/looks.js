// What a bean wears: a skin painted over its seat colour, a hat, a face and a
// trail -- every item in js/shared/cosmetics.js, built in code like
// everything else (no model files). Presentation only.
//
//   skinMaterial(color, skin)                 the body's material
//   dress(parts, look) -> { update(dt, now, s), dispose(), trail }
//       parts: { squash, face, eyes } from makeBean (the face group, and its default eyes group)

import { THREE, PERF_LITE } from './stage.js';

const disposables = (list) => () => { for (const x of list) x.dispose(); };

function canvasTex(draw, w = 256, h = 256) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const SKINS = {
  'skin.stripes': (c) => canvasTex((g, w, h) => { for (let i = 0; i < 10; i++) { g.fillStyle = i % 2 ? '#ffffff' : c; g.fillRect(0, (i * h) / 10, w, h / 10 + 1); } }),
  'skin.spots': (c) => canvasTex((g, w, h) => {
    g.fillStyle = c; g.fillRect(0, 0, w, h); g.fillStyle = '#ffffff';
    for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) { g.beginPath(); g.arc((x + (y % 2) * 0.5) * (w / 6), (y + 0.5) * (h / 6), w / 26, 0, Math.PI * 2); g.fill(); }
  }),
  'skin.sunset': (c) => canvasTex((g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, c); gr.addColorStop(0.55, '#ffb347'); gr.addColorStop(1, '#ff5f7e'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }),
  'skin.galaxy': () => canvasTex((g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#1d0b45'); gr.addColorStop(0.5, '#4b1d8f'); gr.addColorStop(1, '#1b4f9c');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    let s = 7;
    const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(255,255,255,${0.4 + r() * 0.6})`; g.fillRect(r() * w, r() * h, 1 + r() * 2.5, 1 + r() * 2.5); }
  }),
};

export function skinMaterial(color, skin) {
  if (skin === 'skin.gold') {
    // Not a true metal: with nothing around to reflect, a metallic bean reads as brown.
    return PERF_LITE ? new THREE.MeshLambertMaterial({ color: '#ffcf40', emissive: '#6a4500' }) : new THREE.MeshStandardMaterial({ color: '#ffcf40', roughness: 0.28, metalness: 0.3, emissive: '#6a4500', emissiveIntensity: 0.5 });
  }
  const map = SKINS[skin]?.(color) || null;
  const extra = skin === 'skin.galaxy' ? { emissive: new THREE.Color('#2a1060'), emissiveIntensity: 0.6 } : {};
  const col = map ? '#ffffff' : color;
  return PERF_LITE ? new THREE.MeshLambertMaterial({ color: col, map, ...extra }) : new THREE.MeshStandardMaterial({ color: col, map, roughness: 0.32, ...extra });
}

const m = (color, o = {}) => (PERF_LITE ? new THREE.MeshLambertMaterial({ color, ...o }) : new THREE.MeshStandardMaterial({ color, roughness: 0.45, ...o }));
const basic = (color) => new THREE.MeshBasicMaterial({ color });

/** A flat five-pointed star, for the starry eyes. */
function starGeo(R = 0.09, r = 0.04) {
  const sh = new THREE.Shape();
  for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2 + Math.PI / 2, d = i % 2 ? r : R; const x = Math.cos(a) * d, y = Math.sin(a) * d; if (i) sh.lineTo(x, y); else sh.moveTo(x, y); }
  return new THREE.ShapeGeometry(sh);
}

const HAT_Y = 0.6;   // the top of the head, in the bean's squash frame

function hat(id, own) {
  const g = new THREE.Group();
  g.position.y = HAT_Y;
  let spin = null;
  const add = (geo, mat, x = 0, y = 0, z = 0) => { own.push(geo, mat); const me = new THREE.Mesh(geo, mat); me.position.set(x, y, z); g.add(me); return me; };
  if (id === 'hat.party') {
    const tex = canvasTex((c, w, h) => { for (let i = 0; i < 8; i++) { c.fillStyle = i % 2 ? '#ffe066' : '#ff4f9a'; c.fillRect((i * w) / 8, 0, w / 8 + 1, h); } }, 128, 32);
    own.push(tex);
    const cone = add(new THREE.ConeGeometry(0.2, 0.46, 18), m('#ffffff', { map: tex }), 0, 0.26, 0);
    cone.rotation.z = 0.12;
    add(new THREE.SphereGeometry(0.075, 10, 8), m('#7cc8ff'), -0.03, 0.5, 0);
  } else if (id === 'hat.cone') {
    add(new THREE.BoxGeometry(0.5, 0.05, 0.5), m('#ff7a1a'), 0, 0.04, 0);
    add(new THREE.ConeGeometry(0.22, 0.6, 18), m('#ff7a1a'), 0, 0.35, 0);
    add(new THREE.CylinderGeometry(0.135, 0.165, 0.1, 18), m('#ffffff'), 0, 0.35, 0);
  } else if (id === 'hat.bunny') {
    for (const sx of [-1, 1]) {
      const e = add(new THREE.SphereGeometry(1, 14, 10), m('#ffffff'), sx * 0.14, 0.32, 0);
      e.scale.set(0.085, 0.3, 0.05); e.rotation.z = -sx * 0.22;
      const inner = add(new THREE.SphereGeometry(1, 12, 8), m('#ff9ec7'), sx * 0.145, 0.31, 0.03);
      inner.scale.set(0.05, 0.22, 0.03); inner.rotation.z = -sx * 0.22;
    }
  } else if (id === 'hat.viking') {
    add(new THREE.SphereGeometry(0.4, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), m('#b9c2cf', PERF_LITE ? {} : { metalness: 0.6 }), 0, -0.12, 0);
    add(new THREE.CylinderGeometry(0.41, 0.41, 0.08, 20), m('#8a5a2b'), 0, -0.1, 0);
    for (const sx of [-1, 1]) {
      const h = add(new THREE.ConeGeometry(0.07, 0.36, 12), m('#fff4d6'), sx * 0.42, 0.12, 0);
      h.rotation.z = -sx * 0.75;
    }
  } else if (id === 'hat.propeller') {
    const cap = add(new THREE.SphereGeometry(0.34, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), m('#ff4f6d'), 0, -0.08, 0);
    cap.scale.y = 0.8;
    add(new THREE.BoxGeometry(0.3, 0.03, 0.2), m('#4f8dff'), 0, -0.08, 0.32);
    add(new THREE.CylinderGeometry(0.025, 0.025, 0.16, 8), m('#ffe066'), 0, 0.27, 0);
    spin = new THREE.Group();
    spin.position.y = 0.35;
    const bladeGeo = new THREE.BoxGeometry(0.46, 0.02, 0.08), bladeMat = m('#ffe066');
    own.push(bladeGeo, bladeMat);
    spin.add(new THREE.Mesh(bladeGeo, bladeMat));
    const b2 = new THREE.Mesh(bladeGeo, bladeMat); b2.rotation.y = Math.PI / 2; spin.add(b2);
    g.add(spin);
  } else if (id === 'hat.crown') {
    const gold = m('#ffc93c', PERF_LITE ? { emissive: '#4a3000' } : { metalness: 0.85, roughness: 0.25 });
    add(new THREE.CylinderGeometry(0.25, 0.27, 0.15, 20, 1, true), gold, 0, 0.06, 0).material.side = THREE.DoubleSide;
    const spike = new THREE.ConeGeometry(0.05, 0.14, 8);
    own.push(spike);
    const gems = ['#ff4f6d', '#4f8dff', '#6ff0c4', '#c6a0ff', '#ff4f6d'];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const s2 = new THREE.Mesh(spike, gold); s2.position.set(Math.sin(a) * 0.25, 0.2, Math.cos(a) * 0.25); g.add(s2);
      add(new THREE.SphereGeometry(0.035, 8, 6), basic(gems[i]), Math.sin(a) * 0.27, 0.06, Math.cos(a) * 0.27);
    }
  }
  return { g, spin };
}

function face(id, parts, own) {
  const g = new THREE.Group();
  let jiggle = null;
  const add = (geo, mat, x = 0, y = 0, z = 0, parent = g) => { own.push(geo, mat); const me = new THREE.Mesh(geo, mat); me.position.set(x, y, z); parent.add(me); return me; };
  if (id === 'face.googly') {
    parts.eyes.visible = false;
    jiggle = [];
    for (const x of [-0.15, 0.15]) {
      const e = add(new THREE.SphereGeometry(0.15, 16, 10), basic('#ffffff'), x, 0.02, 0.0);
      e.scale.z = 0.5;
      jiggle.push(add(new THREE.SphereGeometry(0.065, 10, 8), basic('#1b1030'), x, 0, 0.08));
    }
  } else if (id === 'face.smug') {
    for (const x of [-0.14, 0.14]) {
      const lid = add(new THREE.SphereGeometry(0.13, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), parts.bodyMat, x, -0.005, 0.0);
      lid.scale.set(1, 0.95, 0.7);
      lid.rotation.x = -0.3;
      own.pop();   // the lid shares the body's material: makeBean disposes that
    }
    const smile = add(new THREE.TorusGeometry(0.1, 0.02, 6, 16, Math.PI * 0.8), basic('#1b1030'), 0.03, -0.13, 0.075);
    smile.rotation.z = Math.PI + 0.45;
  } else if (id === 'face.shades') {
    parts.eyes.visible = false;
    add(new THREE.BoxGeometry(0.56, 0.05, 0.05), basic('#111111'), 0, 0.06, 0.03);
    for (const x of [-0.14, 0.14]) add(new THREE.BoxGeometry(0.22, 0.13, 0.04), PERF_LITE ? basic('#141414') : new THREE.MeshStandardMaterial({ color: '#111111', roughness: 0.05, metalness: 0.6 }), x, 0.0, 0.05);
  } else if (id === 'face.stars') {
    // Keep the whites, swap the pupils for stars.
    parts.eyes.children.forEach((c, i) => { if (i % 2 === 1) c.visible = false; });
    for (const x of [-0.14, 0.14]) add(starGeo(), basic('#ffd21f'), x, -0.01, 0.075);
  }
  parts.face.add(g);
  return { g, jiggle };
}

/** Put a look on a bean. Returns per-frame motion (the propeller, googly pupils) and the trail it leaves. */
export function dress(parts, look) {
  const own = [];
  const h = look?.hat ? hat(look.hat, own) : null;
  if (h) parts.squash.add(h.g);
  const f = look?.face ? face(look.face, parts, own) : null;
  let jx = 0, jy = 0, jvx = 0, jvy = 0;
  return {
    trail: look?.trail || null,
    update(dt, now, s) {
      if (h?.spin) h.spin.rotation.y += dt * (6 + Math.hypot(s.vx, s.vz) * 2.5);
      if (f?.jiggle) {
        // Googly pupils swing about on a spring, kicked by the bean's own motion.
        jvx += (-jx * 120 - jvx * 6 - (s.vx || 0) * 0.6) * dt; jvy += (-jy * 120 - jvy * 6 + (s.vy || 0) * 0.6) * dt;
        jx = Math.max(-0.06, Math.min(0.06, jx + jvx * dt)); jy = Math.max(-0.06, Math.min(0.06, jy + jvy * dt));
        f.jiggle[0].position.set(-0.15 + jx, jy, 0.08); f.jiggle[1].position.set(0.15 + jx, jy, 0.08);
      }
    },
    dispose: disposables(own),
  };
}
