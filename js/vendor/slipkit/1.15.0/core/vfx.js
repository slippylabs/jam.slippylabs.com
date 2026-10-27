// 3D particles as a pure function of time -- a port of particle-forge's
// systemAt(config, t), extended to three dimensions.
//
// The design is particle-forge's, and so is the guarantee: particle n is
// emitted at a time that depends only on n, and every random number it uses
// comes from its OWN stream keyed on (seed, n). So the particles alive at t
// are bit-identical however the clock got there -- 30, 60 or 144 Hz, or a
// scrub bar dragged backwards -- and nothing is stored between frames. It
// costs particle-to-particle and particle-to-world interaction.
//
// The eight draws particle-forge makes come first, in its order; the two 3D
// draws (elevation, origin height) are appended after them. With
// `planar: true` the motion is particle-forge's exactly, in the XY plane, and
// tools/vfx.mjs holds that against the live page to the bit.
//
// Units in 3D mode are metres and seconds; the presets are authored for that.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function particleRandom(seed, index) {
  let h = (seed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (index + 0x85ebca6b), 0xc2b2ae35) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  return mulberry32(h);
}

export const VFX_FORMAT = 'slipstudio.vfx';

export const VFX_DEFAULTS = {
  mode: 'continuous', rate: 60, burstCount: 60, loopInterval: 1.2, duration: 0,
  maxParticles: 2000, seed: 1234,
  lifeMin: 0.6, lifeMax: 1.2,
  originSpread: 0.2, originHeight: 0,           // disc radius in XZ, and a height jitter
  angleCentre: 0, angleSpread: 360,             // azimuth around +Y, degrees
  elevCentre: 70, elevSpread: 30,               // degrees above the XZ plane
  speedMin: 1, speedMax: 3,
  gravity: [0, -9.81, 0], drag: 0,
  sizeStart: 0.15, sizeEnd: 0, sizeJitter: 0.3, sizeCurve: 1,
  alphaStart: 1, alphaEnd: 0, alphaCurve: 1,
  colourStart: '#ffd27f', colourEnd: '#ff3c1f',
  spinMin: 0, spinMax: 0,
  shape: 'soft', blend: 'additive',             // soft | spark | ring | square ; additive | normal
  planar: false,
};

export const VFX_PRESETS = {
  fire: { mode: 'continuous', rate: 140, lifeMin: 0.45, lifeMax: 1.0, originSpread: 0.25, angleSpread: 360, elevCentre: 80, elevSpread: 20,
    speedMin: 0.4, speedMax: 1.3, gravity: [0, 1.4, 0], drag: 1.1, sizeStart: 0.45, sizeEnd: 0.05, sizeJitter: 0.4, sizeCurve: 0.8,
    alphaStart: 0.85, alphaEnd: 0, alphaCurve: 1.5, colourStart: '#fff0a8', colourEnd: '#ff2a00', shape: 'soft', blend: 'additive' },
  smoke: { mode: 'continuous', rate: 26, lifeMin: 2.0, lifeMax: 3.6, originSpread: 0.3, angleSpread: 360, elevCentre: 80, elevSpread: 25,
    speedMin: 0.2, speedMax: 0.6, gravity: [0.15, 0.35, 0], drag: 0.5, sizeStart: 0.4, sizeEnd: 2.2, sizeJitter: 0.35, sizeCurve: 0.7,
    alphaStart: 0.35, alphaEnd: 0, alphaCurve: 1.4, colourStart: '#9aa6a2', colourEnd: '#2d3633', shape: 'soft', blend: 'normal', spinMin: -30, spinMax: 30 },
  sparks: { mode: 'burst', burstCount: 90, loopInterval: 1.2, lifeMin: 0.4, lifeMax: 1.0, originSpread: 0.05, angleSpread: 360, elevCentre: 45, elevSpread: 90,
    speedMin: 2, speedMax: 7, gravity: [0, -9.81, 0], drag: 1.0, sizeStart: 0.08, sizeEnd: 0.01, sizeJitter: 0.5, alphaStart: 1, alphaEnd: 0, alphaCurve: 2,
    colourStart: '#fff2c4', colourEnd: '#ff6a1f', shape: 'spark', blend: 'additive' },
  dust: { mode: 'continuous', rate: 30, lifeMin: 2.5, lifeMax: 5, originSpread: 3, originHeight: 1.5, angleSpread: 360, elevCentre: 0, elevSpread: 60,
    speedMin: 0.02, speedMax: 0.15, gravity: [0, 0.01, 0], drag: 0.2, sizeStart: 0.04, sizeEnd: 0.04, sizeJitter: 0.5,
    alphaStart: 0, alphaEnd: 0.6, alphaCurve: 0.5, colourStart: '#f6e7c8', colourEnd: '#d8c09a', shape: 'soft', blend: 'additive' },
  magic: { mode: 'continuous', rate: 70, lifeMin: 0.9, lifeMax: 1.8, originSpread: 0.6, originHeight: 0.4, angleSpread: 360, elevCentre: 30, elevSpread: 120,
    speedMin: 0.1, speedMax: 0.9, gravity: [0, 0.4, 0], drag: 1.6, sizeStart: 0.05, sizeEnd: 0.14, sizeJitter: 0.5, sizeCurve: 0.6,
    alphaStart: 1, alphaEnd: 0, alphaCurve: 0.4, colourStart: '#8ad9ff', colourEnd: '#c77bff', shape: 'ring', blend: 'additive', spinMin: -200, spinMax: 200 },
  explosion: { mode: 'burst', burstCount: 200, loopInterval: 1.8, lifeMin: 0.5, lifeMax: 1.4, originSpread: 0.3, angleSpread: 360, elevCentre: 20, elevSpread: 160,
    speedMin: 0.5, speedMax: 6, gravity: [0, -1, 0], drag: 2.4, sizeStart: 0.8, sizeEnd: 0.05, sizeJitter: 0.45, sizeCurve: 0.5,
    alphaStart: 0.95, alphaEnd: 0, alphaCurve: 1.6, colourStart: '#ffe7a8', colourEnd: '#7a1200', shape: 'soft', blend: 'additive' },
  rain: { mode: 'continuous', rate: 400, lifeMin: 0.9, lifeMax: 1.1, originSpread: 12, originHeight: 1, angleSpread: 20, elevCentre: -85, elevSpread: 4,
    speedMin: 9, speedMax: 12, gravity: [0, -3, 0], drag: 0, sizeStart: 0.03, sizeEnd: 0.03, sizeJitter: 0.3, alphaStart: 0.5, alphaEnd: 0.2,
    colourStart: '#9fd6ff', colourEnd: '#5f88b0', shape: 'spark', blend: 'normal' },
  fountain: { mode: 'continuous', rate: 160, lifeMin: 1.4, lifeMax: 1.8, originSpread: 0.05, angleSpread: 360, elevCentre: 82, elevSpread: 10,
    speedMin: 5.5, speedMax: 6.5, gravity: [0, -9.81, 0], drag: 0.1, sizeStart: 0.07, sizeEnd: 0.04, sizeJitter: 0.3,
    alphaStart: 0.9, alphaEnd: 0.1, colourStart: '#e0f6ff', colourEnd: '#4aa8e0', shape: 'soft', blend: 'additive' },
};

const num = (v, d, lo = -Infinity, hi = Infinity) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

export function normalizeVfx(c = {}) {
  const D = VFX_DEFAULTS;
  const out = { format: VFX_FORMAT, version: 1 };
  for (const [k, d] of Object.entries(D)) {
    if (typeof d === 'number') out[k] = num(c[k], d);
    else if (typeof d === 'string') out[k] = typeof c[k] === 'string' ? c[k] : d;
    else if (typeof d === 'boolean') out[k] = typeof c[k] === 'boolean' ? c[k] : d;
    else if (Array.isArray(d)) out[k] = Array.isArray(c[k]) && c[k].length === 3 ? c[k].map((x, i) => num(x, d[i])) : d.slice();
  }
  out.mode = out.mode === 'burst' ? 'burst' : 'continuous';
  out.rate = Math.max(1e-3, Math.min(5000, out.rate));
  out.maxParticles = Math.round(Math.max(1, Math.min(20000, out.maxParticles)));
  out.seed = Math.round(out.seed) >>> 0;
  out.lifeMax = Math.max(out.lifeMin, out.lifeMax);
  out.name = typeof c.name === 'string' ? c.name.slice(0, 60) : 'Effect';
  return out;
}

export const vfxPreset = (name) => normalizeVfx({ ...(VFX_PRESETS[name] || {}), name });

export function emissionTime(config, index) {
  if (config.mode === 'burst') {
    const per = Math.max(1, Math.round(config.burstCount));
    const wave = Math.floor(index / per);
    if (config.loopInterval <= 0) return wave === 0 ? 0 : Infinity;
    return wave * config.loopInterval;
  }
  const rate = Math.max(1e-6, config.rate);
  const t = index / rate;
  if (config.duration > 0 && t >= config.duration) return Infinity;
  return t;
}

export function lastEmittedIndex(config, t) {
  if (config.mode === 'burst') {
    const per = Math.max(1, Math.round(config.burstCount));
    if (config.loopInterval <= 0) return t >= 0 ? per - 1 : -1;
    const wave = Math.floor(t / config.loopInterval);
    return (wave + 1) * per - 1;
  }
  const rate = Math.max(1e-6, config.rate);
  const cap = config.duration > 0 ? Math.min(t, config.duration - 1e-12) : t;
  return Math.floor(cap * rate);
}

/** The draws, in particle-forge's order, then the two 3D ones after. */
function seedValues(config, index) {
  const rnd = particleRandom(config.seed, index);
  const life = config.lifeMin + rnd() * Math.max(0, config.lifeMax - config.lifeMin);
  const angle = ((config.angleCentre + (rnd() - 0.5) * config.angleSpread) * Math.PI) / 180;
  const speed = config.speedMin + rnd() * Math.max(0, config.speedMax - config.speedMin);
  const originAngle = rnd() * Math.PI * 2;
  const originRadius = Math.sqrt(rnd()) * config.originSpread;
  const sizeScale = 1 + (rnd() - 0.5) * 2 * config.sizeJitter;
  const spin = config.spinMin + rnd() * Math.max(0, config.spinMax - config.spinMin);
  const rotation = rnd() * Math.PI * 2;
  const elev = ((config.elevCentre + (rnd() - 0.5) * config.elevSpread) * Math.PI) / 180;
  const originY = (rnd() - 0.5) * 2 * config.originHeight;
  return { life, angle, speed, originAngle, originRadius, sizeScale, spin, rotation, elev, originY };
}

/** Closed-form motion under constant gravity g and linear drag k (see particle-forge). */
export function motionAt(p0, v0, g, k, t) {
  if (k > 1e-9) {
    const e = Math.exp(-k * t);
    const terminal = g / k;
    return { p: p0 + ((v0 - terminal) * (1 - e)) / k + terminal * t, v: (v0 - terminal) * e + terminal };
  }
  return { p: p0 + v0 * t + 0.5 * g * t * t, v: v0 + g * t };
}

const lerp = (a, b, u) => a + (b - a) * u;
function hexToRgb(hex) {
  const h = String(hex).replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = parseInt(full, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function particleAt(config, index, t) {
  const born = emissionTime(config, index);
  if (!isFinite(born) || t < born) return null;
  const s = seedValues(config, index);
  const age = t - born;
  if (age >= s.life) return null;
  const u = s.life <= 0 ? 1 : age / s.life;
  let p, v;
  if (config.planar) {
    // particle-forge, exactly: the angle is in the XY plane, gravity is (x, y).
    const ox = Math.cos(s.originAngle) * s.originRadius, oy = Math.sin(s.originAngle) * s.originRadius;
    const mx = motionAt(ox, Math.cos(s.angle) * s.speed, config.gravity[0], config.drag, age);
    const my = motionAt(oy, Math.sin(s.angle) * s.speed, config.gravity[1], config.drag, age);
    p = [mx.p, my.p, 0]; v = [mx.v, my.v, 0];
  } else {
    const ox = Math.cos(s.originAngle) * s.originRadius, oz = Math.sin(s.originAngle) * s.originRadius;
    const ce = Math.cos(s.elev);
    const vel = [ce * Math.cos(s.angle) * s.speed, Math.sin(s.elev) * s.speed, ce * Math.sin(s.angle) * s.speed];
    const m = [0, 1, 2].map((k) => motionAt([ox, s.originY, oz][k], vel[k], config.gravity[k], config.drag, age));
    p = m.map((x) => x.p); v = m.map((x) => x.v);
  }
  const su = Math.pow(u, Math.max(0.05, config.sizeCurve));
  const au = Math.pow(u, Math.max(0.05, config.alphaCurve));
  const a = hexToRgb(config.colourStart), b = hexToRgb(config.colourEnd);
  return {
    index, age, life: s.life, u, p, v,
    size: Math.max(0, lerp(config.sizeStart, config.sizeEnd, su) * s.sizeScale),
    alpha: Math.max(0, Math.min(1, lerp(config.alphaStart, config.alphaEnd, au))),
    rotation: s.rotation + (s.spin * Math.PI / 180) * age,
    r: Math.round(lerp(a.r, b.r, u)), g: Math.round(lerp(a.g, b.g, u)), b: Math.round(lerp(a.b, b.b, u)),
  };
}

/** Every particle alive at time t (newest kept when over maxParticles). */
export function systemAt(config, t) {
  const out = [];
  const last = lastEmittedIndex(config, t);
  if (last < 0) return out;
  let first = 0;
  if (config.mode === 'continuous') {
    first = Math.max(0, Math.floor((t - config.lifeMax) * Math.max(1e-6, config.rate)));
  } else {
    const per = Math.max(1, Math.round(config.burstCount));
    if (config.loopInterval > 0) first = Math.max(0, Math.floor((t - config.lifeMax) / config.loopInterval)) * per;
  }
  for (let i = first; i <= last; i++) {
    const p = particleAt(config, i, t);
    if (p) out.push(p);
  }
  return out.length > config.maxParticles ? out.slice(out.length - config.maxParticles) : out;
}
