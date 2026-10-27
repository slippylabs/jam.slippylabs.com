// Props: a parametric kit of everyday game objects, each assembled from the
// other generators (boxes, lathes, sweeps, extrusions). Base at y = 0.
//
// Assembly rule, enforced by tools/assets.mjs's self-z-fight check: no two
// parts may share a face plane facing the same way over any area -- a plank
// laid flush on a crate lid flickers in every renderer. Trim sits PROUD of
// the surface it decorates (a few millimetres), never flush.

import { meshBuilder, boxInto } from './mesh.js';
import { latheGeom } from './lathe.js';
import { sweepGeom } from './sweep.js';
import { extrudeGeom } from './extrude.js';
import { frustumInto, blobInto } from './nature.js';
import { circleShape } from './triangulate.js';

const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const hex = (v, d) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : d);
const T = 0.006;       // how proud trim stands of the surface it sits on
// `dark` is dark WOOD; street ironwork gets its own `iron`, because a traffic
// light, a dumpster lid and a parking meter in wood brown all read as furniture.
const SINK_IN = 0.02;  // how far a plate on a ROUND body sinks into it (see the street cases)

export const PROP_KINDS = [
  // village and interior
  'crate', 'chest', 'fence', 'bench', 'table', 'chair', 'ladder', 'well', 'wheel', 'signpost', 'torch', 'lamppost', 'barrelStack', 'campfire',
  // street furniture: the things that make an empty block read as a city
  'hydrant', 'trafficLight', 'stopSign', 'trashCan', 'dumpster', 'postbox', 'busStop', 'bollard', 'trafficCone', 'barrier',
  'planter', 'phoneBooth', 'streetlamp', 'manhole', 'acUnit', 'waterTower', 'billboard', 'bikeRack', 'parkingMeter', 'fountain',
  'kiosk', 'powerPole', 'yieldSign', 'streetSign',
];

/** A regular n-gon of radius r in XY, CCW, starting at angle a0. */
const ngon = (n, r, a0 = 0) => Array.from({ length: n }, (_, i) => { const a = a0 + (i * 2 * Math.PI) / n; return [Math.cos(a) * r, Math.sin(a) * r]; });

export function normalizeProp(p = {}) {
  return {
    kind: PROP_KINDS.includes(p.kind) ? p.kind : 'crate',
    size: num(p.size, 1, 0.1, 20), length: num(p.length, 3, 0.5, 30), seed: Math.round(num(p.seed, 1, 0, 2 ** 31)),
    wood: hex(p.wood, '#a0703f'), dark: hex(p.dark, '#6b4a2a'), metal: hex(p.metal, '#4a4f55'), accent: hex(p.accent, '#d8a02a'), stone: hex(p.stone, '#8f8b83'),
    paint: hex(p.paint, '#c8392b'), glass: hex(p.glass, '#8fb4c8'), iron: hex(p.iron, '#3a3f45'),
  };
}

export function propGeom(params) {
  const p = normalizeProp(params);
  const s = p.size, b = meshBuilder();
  const box = (h, c, col) => { b.color(col); boxInto(b, h.map((v) => v * s), c.map((v) => v * s)); };
  switch (p.kind) {
    case 'crate': {
      box([0.5, 0.5, 0.5], [0, 0.5, 0], p.wood);
      // Frame battens stand proud of each face; horizontals are shorter than the
      // verticals so the two never share a plane end-on.
      for (const z of [-1, 1]) {
        for (const x of [-1, 1]) box([0.06, 0.5 - 0.001, T], [x * 0.43, 0.5, z * (0.5 + T)], p.dark);
        for (const y of [0.07, 0.93]) box([0.37, 0.06, T * 0.5], [0, y, z * (0.5 + T * 0.5)], p.dark);
      }
      break;
    }
    case 'chest': {
      box([0.45, 0.25, 0.3], [0, 0.25, 0], p.wood);
      // The lid overhangs the body by T at each end: flush, its end caps were
      // coplanar with the body's sides and 0.27 m^2 of them flickered.
      b.merge(latheGeom({ profile: [[0, 0], [0.3, 0], [0.3, 0.9 + 2 * T], [0, 0.9 + 2 * T]], segments: 12, color: p.wood }), { p: [-(0.45 + T) * s, 0.5 * s, 0], e: [0, 0, -90], s: [s, s, s] });
      // Bands stop just short of the floor and the lid line (they used to poke 1 cm through both).
      for (const x of [-0.3, 0.3]) box([0.035, 0.245, 0.305], [x, 0.25, 0], p.metal);
      box([0.05, 0.06, T], [0, 0.46, -0.3 - T], p.accent);
      break;
    }
    case 'fence': {
      const n = Math.max(2, Math.round(p.length / 1.2) + 1), step = p.length / (n - 1);
      for (let i = 0; i < n; i++) box([0.05, 0.5, 0.05], [-p.length / 2 / s + (i * step) / s, 0.5, 0], p.dark);
      for (const y of [0.35, 0.75]) box([p.length / 2 / s + 0.02, 0.04, 0.02], [0, y, 0.07], p.wood);
      break;
    }
    case 'bench': {
      for (const z of [-0.12, 0.12]) box([0.75, 0.025, 0.1], [0, 0.45, z], p.wood);
      for (const x of [-0.6, 0.6]) { box([0.04, 0.21, 0.2], [x, 0.21, 0], p.metal); box([0.04, 0.2, 0.03], [x, 0.66, 0.24], p.metal); }
      box([0.75, 0.07, 0.02], [0, 0.72, 0.265], p.wood);
      break;
    }
    case 'table': {
      box([0.6, 0.03, 0.4], [0, 0.74, 0], p.wood);
      for (const x of [-0.52, 0.52]) for (const z of [-0.32, 0.32]) box([0.035, 0.355, 0.035], [x, 0.355, z], p.dark);
      break;
    }
    case 'chair': {
      box([0.22, 0.025, 0.22], [0, 0.45, 0], p.wood);
      for (const x of [-0.19, 0.19]) for (const z of [-0.19, 0.19]) box([0.025, 0.2125, 0.025], [x, 0.2125, z], p.dark);
      for (const x of [-0.19, 0.19]) box([0.025, 0.25, 0.025], [x, 0.725, 0.19], p.dark);
      box([0.165, 0.07, 0.015], [0, 0.85, 0.19], p.wood);
      break;
    }
    case 'ladder': {
      const h = 2.4;
      for (const x of [-0.22, 0.22]) box([0.03, h / 2, 0.03], [x, h / 2, 0], p.wood);
      for (let y = 0.25; y < h - 0.1; y += 0.3) { b.color(p.dark); frustumInto(b, [-0.19 * s, y * s, 0], [0.19 * s, y * s, 0], 0.018 * s, 0.018 * s, 6); }
      break;
    }
    case 'well': {
      b.merge(latheGeom({ profile: [[0.55, 0], [0.55, 0.75], [0.42, 0.75], [0.42, 0.05], [0.0, 0.05]], segments: 20, color: p.stone }), { s });
      for (const x of [-0.5, 0.5]) box([0.05, 0.8, 0.05], [x, 1.55, 0], p.dark);
      box([0.53, 0.035, 0.035], [0, 2.0, 0], p.dark);
      b.merge(extrudeGeom({ shape: [[-0.8, 0], [0.8, 0], [0, 0.55]], depth: 1.3, color: '#7a3b2e' }), { p: [0, 2.3 * s, 0], e: [0, 90, 0], s });
      break;
    }
    case 'wheel': {
      const R = 0.5;
      b.merge(sweepGeom({ path: Array.from({ length: 12 }, (_, i) => [Math.cos((i * Math.PI) / 6) * R, Math.sin((i * Math.PI) / 6) * R, 0]), radius: 0.045, closed: true, color: p.dark, samples: 4 }), { p: [0, R * s + 0.045 * s, 0], s });
      b.merge(latheGeom({ profile: [[0.07, -0.06], [0.07, 0.06]], segments: 12, color: p.metal }), { p: [0, R * s + 0.045 * s, 0], e: [90, 0, 0], s });
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4;
        b.color(p.wood);
        frustumInto(b, [Math.cos(a) * 0.07 * s, (R + 0.045 + Math.sin(a) * 0.07) * s, 0], [Math.cos(a) * (R - 0.03) * s, (R + 0.045 + Math.sin(a) * (R - 0.03)) * s, 0], 0.02 * s, 0.018 * s, 5);
      }
      break;
    }
    case 'signpost': {
      box([0.05, 0.9, 0.05], [0, 0.9, 0], p.dark);
      box([0.45, 0.14, 0.02], [0.3, 1.5, 0.07], p.wood);
      box([0.4, 0.12, 0.02], [-0.25, 1.2, 0.07], p.wood);
      break;
    }
    case 'torch': {
      b.merge(latheGeom({ profile: [[0.025, 0], [0.03, 0.55], [0.06, 0.62], [0.055, 0.7], [0, 0.7]], segments: 8, color: p.dark }), { s });
      b.color('#ffb040'); blobInto(b, [0, 0.8 * s, 0], 0.08 * s, [1, 1.6, 1], 1);
      break;
    }
    case 'lamppost': {
      b.merge(latheGeom({ profile: [[0.16, 0], [0.16, 0.15], [0.06, 0.25], [0.05, 3.0], [0.1, 3.05], [0, 3.06]], segments: 12, color: p.metal }), { s });
      b.merge(latheGeom({ profile: [[0.12, 3.1], [0.18, 3.35], [0.02, 3.5], [0, 3.52]], segments: 8, color: p.metal }), { s });
      b.color('#ffe6a0'); blobInto(b, [0, 3.22 * s, 0], 0.1 * s, [1, 1, 1], 1);
      break;
    }
    case 'barrelStack': {
      const barrel = latheGeom({ profile: [[0.28, 0], [0.33, 0.15], [0.35, 0.35], [0.33, 0.55], [0.28, 0.7]], segments: 16, color: p.wood, bands: [{ from: 0.1, to: 0.18, color: p.metal }, { from: 0.82, to: 0.9, color: p.metal }] });
      for (const x of [-0.36, 0.36]) b.merge(barrel, { p: [x * s, 0, 0], s });
      b.merge(barrel, { p: [0, 0.702 * s, 0], s });
      break;
    }
    case 'campfire': {
      b.color(p.stone);
      for (let k = 0; k < 9; k++) { const a = (k * 2 * Math.PI) / 9; blobInto(b, [Math.cos(a) * 0.42 * s, 0.07 * s, Math.sin(a) * 0.42 * s], 0.1 * s, [1.2, 0.7, 1], 0); }
      for (let k = 0; k < 4; k++) { const a = (k * Math.PI) / 2 + 0.3; b.color(p.dark); frustumInto(b, [Math.cos(a) * 0.3 * s, 0.03 * s, Math.sin(a) * 0.3 * s], [Math.cos(a) * 0.04 * s, 0.32 * s, Math.sin(a) * 0.04 * s], 0.045 * s, 0.03 * s, 6); }
      b.color('#ff8a2a'); blobInto(b, [0, 0.28 * s, 0], 0.14 * s, [1, 1.4, 1], 1);
      break;
    }

    // ---------------------------------------------------------- street furniture
    //
    // Three patterns recur below, each of them a bug that was found first:
    //
    //  - A FRAME is a ring of four bars laid out the way a building's
    //    stringcourse is: the two that run one way span the full width, and the
    //    other two fit BETWEEN them. Four bars that all overlap at the corners
    //    share their front faces there.
    //  - A PLATE on a round body SINKS into it (see SINK_IN). A lathe's surface
    //    is a prism, and one of its facets can face exactly along an axis, so a
    //    plate laid against the radius either floats a few millimetres off that
    //    facet or lands in its plane.
    //  - Anything standing on the GROUND owns y = 0 alone. Two pieces that both
    //    bottom out at y = 0 over the same footprint share that plane.
    case 'hydrant': {
      b.merge(latheGeom({ profile: [[0.17, 0], [0.17, 0.05], [0.11, 0.1], [0.11, 0.46], [0.15, 0.5], [0.14, 0.55], [0.09, 0.6], [0.1, 0.64], [0.06, 0.69], [0, 0.72]], segments: 14, color: p.paint }), { s });
      b.color(p.metal);
      // Each nozzle starts INSIDE the barrel, so its back disc is buried in it.
      for (const [dx, dz] of [[1, 0], [0, 1], [0, -1]]) frustumInto(b, [dx * 0.06 * s, 0.3 * s, dz * 0.06 * s], [dx * 0.2 * s, 0.3 * s, dz * 0.2 * s], 0.075 * s, 0.065 * s, 10);
      frustumInto(b, [0, 0.66 * s, 0], [0, 0.79 * s, 0], 0.045 * s, 0.032 * s, 6);
      break;
    }
    case 'trafficLight': {
      b.merge(latheGeom({ profile: [[0.13, 0], [0.13, 0.08], [0.075, 0.16], [0.065, 2.6], [0, 2.62]], segments: 12, color: p.metal }), { s });
      box([0.17, 0.45, 0.14], [0, 2.95, -0.1], p.iron);
      const lens = ['#d8392a', '#e8b02a', '#3ac86a'];
      for (let k = 0; k < 3; k++) {
        const ly = 3.24 - k * 0.27;
        b.color(lens[k]);
        frustumInto(b, [0, ly * s, -0.2 * s], [0, ly * s, -0.27 * s], 0.072 * s, 0.066 * s, 10);
        box([0.1, 0.012, 0.05], [0, ly + 0.1, -0.28], p.iron);       // visor
      }
      break;
    }
    case 'stopSign': {
      b.merge(latheGeom({ profile: [[0.05, 0], [0.05, 2.05], [0, 2.07]], segments: 12, color: p.metal }), { s });
      b.merge(extrudeGeom({ shape: ngon(8, 0.38, Math.PI / 8), depth: 0.035, color: p.paint, sideColor: p.dark }), { p: [0, 1.55 * s, 0.04 * s], s });
      break;
    }
    case 'yieldSign': {
      // Give way: a red triangle, point down, with a white field set INTO it
      // (its back buried in the red, so the two never share a plane).
      b.merge(latheGeom({ profile: [[0.05, 0], [0.05, 2.05], [0, 2.07]], segments: 12, color: p.metal }), { s });
      b.merge(extrudeGeom({ shape: ngon(3, 0.46, -Math.PI / 2), depth: 0.03, color: p.paint, sideColor: p.paint }), { p: [0, 1.6 * s, 0.04 * s], s });
      b.merge(extrudeGeom({ shape: ngon(3, 0.3, -Math.PI / 2), depth: 0.013, color: '#f2f2ec', sideColor: '#f2f2ec' }), { p: [0, 1.6 * s, 0.065 * s], s });
      break;
    }
    case 'streetSign': {
      // Two street-name blades at right angles, one along each road; the
      // studio turns the post so the upper one runs along the first road.
      b.merge(latheGeom({ profile: [[0.05, 0], [0.05, 2.86], [0.035, 2.9], [0, 2.91]], segments: 12, color: p.metal }), { s });
      box([0.45, 0.09, 0.013], [0, 2.74, 0], '#1f6b45');
      box([0.013, 0.09, 0.45], [0, 2.52, 0], '#1f6b45');
      break;
    }
    case 'trashCan': {
      b.merge(latheGeom({ profile: [[0.24, 0], [0.26, 0.05], [0.28, 0.76], [0.26, 0.8]], segments: 16, color: p.metal, bands: [{ from: 0.05, to: 0.12, color: p.iron }, { from: 0.92, to: 1, color: p.iron }] }), { s });
      // The lid is its own dome, 2 cm clear of the rim -- the gap you see on a
      // real bin, and the reason the two flat caps are not in one plane.
      b.merge(latheGeom({ profile: [[0.3, 0.82], [0.29, 0.87], [0.19, 0.94], [0, 0.96]], segments: 16, color: p.iron }), { s });
      break;
    }
    case 'dumpster': {
      box([1, 0.45, 0.62], [0, 0.62, 0], p.metal);
      box([1.03, 0.04, 0.65], [0, 1.11, 0], p.iron);                 // lid, overhanging
      for (const z of [-1, 1]) box([0.94, 0.05, T], [0, 0.85, z * (0.62 + T)], p.iron);
      b.color(p.iron);
      for (const x of [-0.78, 0.78]) for (const z of [-0.45, 0.45]) frustumInto(b, [(x - 0.04) * s, 0.085 * s, z * s], [(x + 0.04) * s, 0.085 * s, z * s], 0.085 * s, 0.085 * s, 8);
      break;
    }
    case 'postbox': {
      const R = 0.26;
      b.merge(latheGeom({ profile: [[0.3, 0], [0.3, 0.06], [R, 0.11], [R, 1.04], [0.29, 1.09], [0.27, 1.14], [0.19, 1.21], [0, 1.23]], segments: 18, color: p.paint }), { s });
      box([0.14, 0.025, (0.015 + SINK_IN) / 2], [0, 0.92, -(R + (0.015 - SINK_IN) / 2)], p.iron);
      box([0.17, 0.11, (0.015 + SINK_IN) / 2], [0, 0.45, -(R + (0.015 - SINK_IN) / 2)], p.iron);
      break;
    }
    case 'busStop': {
      for (const x of [-1, 1]) for (const z of [-1, 1]) box([0.04, 1.15, 0.04], [x * 1.3, 1.15, z * 0.55], p.metal);   // to the ground: the shelter has no slab
      box([1.42, 0.04, 0.66], [0, 2.34, 0], p.metal);                // roof, on the posts
      box([1.38, 0.13, 0.03], [0, 2.44, -0.69], p.accent);           // fascia, proud of its front
      box([1.26, 0.85, 0.02], [0, 1.55, 0.55], p.glass);             // back glazing
      for (const x of [-1, 1]) box([0.02, 0.85, 0.51], [x * 1.3, 1.55, 0], p.glass);
      box([1.05, 0.03, 0.18], [0, 0.55, 0.3], p.wood);               // bench
      for (const x of [-0.85, 0.85]) box([0.04, 0.24, 0.16], [x, 0.28, 0.3], p.metal);
      break;
    }
    case 'bollard': {
      b.merge(latheGeom({ profile: [[0.14, 0], [0.14, 0.06], [0.1, 0.11], [0.1, 0.8], [0.09, 0.87], [0, 0.89]], segments: 14, color: p.metal, bands: [{ from: 0.78, to: 0.9, color: p.accent }] }), { s });
      break;
    }
    case 'trafficCone': {
      box([0.2, 0.015, 0.2], [0, 0.015, 0], p.iron);
      b.merge(latheGeom({ profile: [[0.14, 0.03], [0.13, 0.07], [0.05, 0.52], [0.045, 0.56], [0, 0.58]], segments: 14, color: p.paint, bands: [{ from: 0.4, to: 0.62, color: '#f0ede6' }] }), { s });
      break;
    }
    case 'barrier': {
      // The classic Jersey profile, extruded along the run.
      b.merge(extrudeGeom({ shape: [[-0.29, 0], [0.29, 0], [0.29, 0.08], [0.12, 0.34], [0.1, 0.85], [-0.1, 0.85], [-0.12, 0.34], [-0.29, 0.08]], depth: p.length / s, color: p.stone, sideColor: p.stone }), { e: [0, 90, 0], s });
      break;
    }
    case 'planter': {
      box([0.5, 0.28, 0.5], [0, 0.28, 0], p.stone);
      for (const z of [-1, 1]) box([0.54, 0.05, 0.02], [0, 0.58, z * 0.52], p.iron);
      for (const x of [-1, 1]) box([0.02, 0.05, 0.5], [x * 0.52, 0.58, 0], p.iron);
      box([0.42, 0.05, 0.42], [0, 0.53, 0], '#4a3a2a');              // soil, below the rim
      b.color('#3f7a30'); blobInto(b, [0, 0.74 * s, 0], 0.3 * s, [1, 0.8, 1], 1);
      break;
    }
    case 'phoneBooth': {
      box([0.5, 0.04, 0.5], [0, 0.04, 0], p.iron);
      for (const x of [-1, 1]) for (const z of [-1, 1]) box([0.05, 1.11, 0.05], [x * 0.44, 1.19, z * 0.44], p.paint);
      for (const z of [-1, 1]) box([0.39, 0.95, 0.02], [0, 1.35, z * 0.44], p.glass);
      for (const x of [-1, 1]) box([0.02, 0.95, 0.39], [x * 0.44, 1.35, 0], p.glass);
      box([0.53, 0.06, 0.53], [0, 2.36, 0], p.paint);                // roof
      box([0.44, 0.11, 0.44], [0, 2.53, 0], p.paint);                // crown, on the roof
      box([0.3, 0.07, 0.02], [0, 2.53, -0.46], '#f0ede6');           // name plate, proud of it
      break;
    }
    case 'streetlamp': {
      b.merge(latheGeom({ profile: [[0.15, 0], [0.15, 0.1], [0.09, 0.19], [0.075, 4.0], [0, 4.02]], segments: 12, color: p.metal }), { s });
      b.merge(sweepGeom({ path: [[0, 3.7, 0], [0, 4.2, 0], [0.5, 4.48, 0], [1.3, 4.44, 0]], radius: 0.06, radiusEnd: 0.05, samples: 10, color: p.metal }), { s });
      b.merge(latheGeom({ profile: [[0, 4.3], [0.2, 4.34], [0.21, 4.42], [0.12, 4.47], [0, 4.48]], segments: 14, color: p.metal }), { p: [1.35 * s, 0, 0], s });
      b.color('#ffe6a0'); blobInto(b, [1.35 * s, 4.3 * s, 0], 0.15 * s, [1.2, 0.45, 1], 1);
      break;
    }
    case 'manhole': {
      // One stepped solid: a cover sitting in its frame, both in one lathe, so
      // there is no pair of flat discs to land in the same plane.
      b.merge(latheGeom({ profile: [[0.48, 0], [0.48, 0.02], [0.43, 0.028], [0.43, 0.045], [0.4, 0.06], [0, 0.065]], segments: 28, color: p.iron }), { s });
      break;
    }
    case 'acUnit': {
      b.color(p.iron);
      for (const x of [-1, 1]) for (const z of [-1, 1]) frustumInto(b, [x * 0.33 * s, 0, z * 0.24 * s], [x * 0.33 * s, 0.07 * s, z * 0.24 * s], 0.05 * s, 0.05 * s, 6);
      box([0.42, 0.28, 0.32], [0, 0.35, 0], p.metal);
      // A recessed fan, then louvres in front of it.
      b.color(p.iron); frustumInto(b, [0, 0.35 * s, -0.3 * s], [0, 0.35 * s, -0.325 * s], 0.17 * s, 0.17 * s, 16);
      for (const y of [0.22, 0.35, 0.48]) box([0.34, 0.02, T], [0, y, -0.32 - T], p.iron);
      break;
    }
    case 'waterTower': {
      b.color(p.metal);
      for (const x of [-1, 1]) for (const z of [-1, 1]) frustumInto(b, [x * 1.3 * s, 0, z * 1.3 * s], [x * 0.75 * s, 4.7 * s, z * 0.75 * s], 0.11 * s, 0.085 * s, 7);
      for (const [a, c] of [[[-1, -1], [-1, 1]], [[1, -1], [1, 1]], [[-1, -1], [1, -1]], [[-1, 1], [1, 1]]]) {
        frustumInto(b, [a[0] * 1.03 * s, 2.35 * s, a[1] * 1.03 * s], [c[0] * 1.03 * s, 2.35 * s, c[1] * 1.03 * s], 0.05 * s, 0.05 * s, 5);
      }
      b.merge(latheGeom({ profile: [[0, 4.4], [1.35, 4.5], [1.5, 4.8], [1.5, 7.0], [1.25, 7.45], [0, 7.6]], segments: 20, color: p.stone, bands: [{ from: 0.1, to: 0.16, color: p.metal }, { from: 0.72, to: 0.78, color: p.metal }] }), { s });
      break;
    }
    case 'billboard': {
      for (const x of [-1, 1]) box([0.09, 1.8, 0.09], [x * 1.5, 1.8, 0], p.metal);
      box([2.4, 0.9, 0.05], [0, 4.05, 0], '#e8e4dc');
      for (const y of [-1, 1]) box([2.46, 0.06, 0.03], [0, 4.05 + y * 0.96, -0.08], p.metal);
      for (const x of [-1, 1]) box([0.06, 0.9, 0.03], [x * 2.4, 4.05, -0.08], p.metal);
      b.color(p.metal);
      for (const x of [-1.2, 0, 1.2]) frustumInto(b, [x * s, 5.16 * s, -0.11 * s], [x * s, 5.16 * s, -0.34 * s], 0.07 * s, 0.09 * s, 8);
      break;
    }
    case 'bikeRack': {
      box([0.42, 0.04, 0.78], [0, 0.04, 0], p.iron);
      // The hoops start 4 cm up, tucked inside the rail. A swept tube's end cap
      // is square to its TANGENT, and a Catmull-Rom spline's end tangent is not
      // exactly vertical, so hoops ended on the ground dip 0.7 mm below it.
      const hoop = sweepGeom({ path: [[-0.35, 0.04, 0], [-0.35, 0.5, 0], [-0.24, 0.78, 0], [0, 0.85, 0], [0.24, 0.78, 0], [0.35, 0.5, 0], [0.35, 0.04, 0]], radius: 0.03, sides: 7, samples: 5, color: p.metal });
      for (const k of [-1, 0, 1]) b.merge(hoop, { p: [0, 0, k * 0.68 * s], s });
      break;
    }
    case 'parkingMeter': {
      b.merge(latheGeom({ profile: [[0.08, 0], [0.08, 0.05], [0.045, 0.11], [0.04, 1.0], [0, 1.02]], segments: 12, color: p.metal }), { s });
      box([0.1, 0.22, 0.08], [0, 1.15, 0], p.iron);
      box([0.07, 0.09, (0.015 + SINK_IN) / 2], [0, 1.22, -(0.08 + (0.015 - SINK_IN) / 2)], p.glass);
      b.merge(latheGeom({ profile: [[0.11, 1.34], [0.1, 1.39], [0.055, 1.43], [0, 1.44]], segments: 14, color: p.iron }), { s });
      break;
    }
    case 'fountain': {
      b.merge(latheGeom({ profile: [[1.35, 0], [1.35, 0.5], [1.2, 0.52], [1.2, 0.14], [0, 0.12]], segments: 28, color: p.stone }), { s });
      b.merge(latheGeom({ profile: [[1.18, 0.3], [1.18, 0.36], [0, 0.36]], segments: 28, color: p.glass }), { s });
      b.merge(latheGeom({ profile: [[0.34, 0.14], [0.3, 0.22], [0.13, 0.7], [0.13, 1.0], [0.42, 1.12], [0.4, 1.2], [0.1, 1.24], [0, 1.26]], segments: 20, color: p.stone }), { s });
      b.color(p.glass); blobInto(b, [0, 1.42 * s, 0], 0.14 * s, [1, 1.7, 1], 1);
      break;
    }
    case 'kiosk': {
      const R = 0.85;
      b.merge(latheGeom({ profile: [[0.92, 0], [0.92, 0.12], [R, 0.17], [R, 2.0], [0.9, 2.06], [0, 2.09]], segments: 12, color: p.wood }), { s });
      b.merge(latheGeom({ profile: [[0, 2.02], [1.18, 2.1], [1.12, 2.2], [0.5, 2.48], [0, 2.54]], segments: 12, color: p.paint }), { s });
      const pl = (hx, hy, y, out, col) => box([hx, hy, (out + SINK_IN) / 2], [0, y, -(R + (out - SINK_IN) / 2)], col);
      // Stacked clear of each other: two plates at the same standoff that
      // overlap in height are one plane facing one way.
      pl(0.55, 0.04, 0.86, 0.09, p.iron);                            // counter shelf
      pl(0.5, 0.32, 1.25, 0.02, p.glass);                            // serving window
      pl(0.46, 0.14, 1.8, 0.02, p.accent);                           // sign board
      break;
    }
    case 'powerPole': {
      b.color(p.wood);
      frustumInto(b, [0, 0, 0], [0, 8 * s, 0], 0.16 * s, 0.105 * s, 10);
      for (const [y, hx] of [[7.2, 1.3], [6.5, 1.0]]) {
        box([hx, 0.06, 0.06], [0, y, 0], p.dark);
        for (const x of [-0.82, 0, 0.82]) {
          if (Math.abs(x) > hx - 0.2) continue;
          b.merge(latheGeom({ profile: [[0.06, 0], [0.07, 0.04], [0.05, 0.07], [0.065, 0.1], [0.045, 0.13], [0, 0.14]], segments: 10, color: p.glass }), { p: [x * s, (y + 0.06) * s, 0], s });
        }
      }
      break;
    }
    default: break;
  }
  return b.done();
}
