// The look of a scene -- sky, sun, fill, fog, environment, tone mapping,
// shadows and post -- as plain data. The studio's Look Dev panel edits one of
// these; a game loads it with applyLookdev(). Pure: no three.js.
//
// Two rules are ENFORCED here rather than left to taste, because each one
// shipped wrong once:
//   - Fog colour equals the sky's horizon colour. Otherwise the far plane
//     shows as a hard-edged circle. fogColor() derives it; there is no
//     separate knob to get wrong (except for HDRI skies, where the horizon is
//     a photograph and the renderer samples it).
//   - Colours are sRGB hex. See color.js for why.

import { DEG, norm, sub, dot, cross, scale, add } from './vec.js';
import { isHex } from './color.js';

export const LOOKDEV_FORMAT = 'slipstudio.lookdev';

export const DEFAULT_LOOKDEV = {
  format: LOOKDEV_FORMAT,
  version: 1,
  name: 'Noon',
  sky: {
    mode: 'gradient',                 // gradient | physical | hdri
    zenith: '#3f86d6', horizon: '#bcd8ee', ground: '#6b6a64',
    hdri: 'kloofendal_48d_partly_cloudy_puresky', hdriRotation: 0, hdriBackground: true, hdriBlur: 0,
    turbidity: 6, rayleigh: 1.6, mieCoefficient: 0.005, mieDirectionalG: 0.8,
    cloudCoverage: 0.35, cloudDensity: 0.4,
  },
  sun: { azimuth: 130, elevation: 48, color: '#fff3e0', intensity: 3.0 },
  fill: { sky: '#bcd8ff', ground: '#6b5e4e', intensity: 0.9 },
  bounce: { color: '#d8c6ae', intensity: 0.35 },
  env: { source: 'sky', intensity: 0.6 }, // sky | room | hdri | none -- reflections for PBR
  fog: { enabled: true, near: 60, far: 220, color: '#bcd8ee', matchHorizon: true },
  // neutral (Khronos PBR Neutral) keeps an authored colour's hue and saturation
  // until the highlights; AgX is filmic and desaturates -- lovely for a sunset,
  // grey for a game whose palette was picked by eye. So neutral is the default.
  tone: { mapping: 'neutral', exposure: 1.0 },  // agx | aces | neutral | none
  shadows: { enabled: true, type: 'pcf', mapSize: 2048, bias: -0.0004, normalBias: 0.02, radius: 3, autoFit: true },
  post: {
    bloom: { enabled: false, strength: 0.6, radius: 0.4, threshold: 0.85 },
    ao: { enabled: false, radius: 0.5, intensity: 1.0 },
    outline: { enabled: false, color: '#101418', thickness: 1.5 },
    vignette: { enabled: false, amount: 0.35 },
    smaa: true,
  },
};

const clone = (o) => JSON.parse(JSON.stringify(o));
const num = (v, d, lo = -Infinity, hi = Infinity) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const hex = (v, d) => (isHex(v) ? (v.startsWith('#') ? v : `#${v}`).toLowerCase() : d);
const bool = (v, d) => (typeof v === 'boolean' ? v : d);
const oneOf = (v, list, d) => (list.includes(v) ? v : d);

export const HDRIS = ['kloofendal_48d_partly_cloudy_puresky', 'studio_small_09', 'dikhololo_night'];

export function normalizeLookdev(ld = {}) {
  const D = DEFAULT_LOOKDEV;
  const s = ld.sky || {}, su = ld.sun || {}, f = ld.fill || {}, b = ld.bounce || {};
  const e = ld.env || {}, fo = ld.fog || {}, t = ld.tone || {}, sh = ld.shadows || {}, p = ld.post || {};
  return {
    format: LOOKDEV_FORMAT,
    version: 1,
    name: typeof ld.name === 'string' && ld.name ? ld.name.slice(0, 60) : D.name,
    sky: {
      mode: oneOf(s.mode, ['gradient', 'physical', 'hdri'], D.sky.mode),
      zenith: hex(s.zenith, D.sky.zenith), horizon: hex(s.horizon, D.sky.horizon), ground: hex(s.ground, D.sky.ground),
      hdri: oneOf(s.hdri, HDRIS, D.sky.hdri), hdriRotation: num(s.hdriRotation, 0, -360, 360),
      hdriBackground: bool(s.hdriBackground, true), hdriBlur: num(s.hdriBlur, 0, 0, 1),
      turbidity: num(s.turbidity, D.sky.turbidity, 0, 20), rayleigh: num(s.rayleigh, D.sky.rayleigh, 0, 4),
      mieCoefficient: num(s.mieCoefficient, D.sky.mieCoefficient, 0, 0.1), mieDirectionalG: num(s.mieDirectionalG, D.sky.mieDirectionalG, 0, 0.999),
      cloudCoverage: num(s.cloudCoverage, D.sky.cloudCoverage, 0, 1), cloudDensity: num(s.cloudDensity, D.sky.cloudDensity, 0, 1),
    },
    sun: {
      azimuth: num(su.azimuth, D.sun.azimuth, -360, 360), elevation: num(su.elevation, D.sun.elevation, -10, 90),
      color: hex(su.color, D.sun.color), intensity: num(su.intensity, D.sun.intensity, 0, 20),
    },
    fill: { sky: hex(f.sky, D.fill.sky), ground: hex(f.ground, D.fill.ground), intensity: num(f.intensity, D.fill.intensity, 0, 10) },
    bounce: { color: hex(b.color, D.bounce.color), intensity: num(b.intensity, D.bounce.intensity, 0, 10) },
    env: { source: oneOf(e.source, ['sky', 'room', 'hdri', 'none'], D.env.source), intensity: num(e.intensity, D.env.intensity, 0, 5) },
    fog: {
      enabled: bool(fo.enabled, D.fog.enabled),
      near: num(fo.near, D.fog.near, 0, 10000), far: num(fo.far, D.fog.far, 0.1, 20000),
      color: hex(fo.color, D.fog.color), matchHorizon: bool(fo.matchHorizon, true),
    },
    tone: { mapping: oneOf(t.mapping, ['agx', 'aces', 'neutral', 'none'], D.tone.mapping), exposure: num(t.exposure, D.tone.exposure, 0.05, 8) },
    shadows: {
      // 'pcfsoft' is accepted and read as 'pcf': three r186 removed PCFSoftShadowMap
      // (PCF with a radius is the soft one now) and warns on every frame otherwise.
      enabled: bool(sh.enabled, true), type: sh.type === 'vsm' ? 'vsm' : 'pcf',
      mapSize: oneOf(sh.mapSize, [512, 1024, 2048, 4096], 2048),
      bias: num(sh.bias, D.shadows.bias, -0.01, 0.01), normalBias: num(sh.normalBias, D.shadows.normalBias, 0, 0.5),
      radius: num(sh.radius, 3, 0, 25), autoFit: bool(sh.autoFit, true),
    },
    post: {
      bloom: { enabled: bool(p.bloom?.enabled, false), strength: num(p.bloom?.strength, 0.6, 0, 5), radius: num(p.bloom?.radius, 0.4, 0, 1), threshold: num(p.bloom?.threshold, 0.85, 0, 4) },
      ao: { enabled: bool(p.ao?.enabled, false), radius: num(p.ao?.radius, 0.5, 0.01, 5), intensity: num(p.ao?.intensity, 1, 0, 3) },
      outline: { enabled: bool(p.outline?.enabled, false), color: hex(p.outline?.color, '#101418'), thickness: num(p.outline?.thickness, 1.5, 0.5, 6) },
      vignette: { enabled: bool(p.vignette?.enabled, false), amount: num(p.vignette?.amount, 0.35, 0, 1) },
      smaa: bool(p.smaa, true),
    },
  };
}

/** Unit vector pointing TOWARD the sun. Azimuth 0 = +Z, 90 = +X; elevation above the horizon. */
export function sunDirection(azimuthDeg, elevationDeg) {
  const az = azimuthDeg * DEG, el = elevationDeg * DEG;
  return [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
}

/**
 * The fog colour this look must use, as sRGB hex -- or null, meaning "sample
 * the rendered horizon", which is the only honest answer for a physical sky or
 * a photograph. kit/render does that sampling. A gradient sky's horizon is a
 * number we already have, so there is nothing to sample and nothing to set.
 */
export function fogColor(ld) {
  if (ld.sky.mode === 'gradient') return ld.sky.horizon;
  return ld.fog.matchHorizon ? null : ld.fog.color;
}

/**
 * An orthographic shadow frustum that contains every corner of `bounds`, seen
 * from the sun. Returns the light's position and target plus the half-extents
 * of the camera box. Tight fitting is the whole game with a directional light:
 * a frustum sized "big enough" spreads 2048 texels over a kilometre and every
 * shadow goes to mush. tools/lookdev.mjs checks containment on random bounds.
 */
export function fitShadowFrustum(bounds, dir, margin = 0.5) {
  const d = norm(dir);
  const c = scale(add(bounds.min, bounds.max), 0.5);
  // A basis around the light direction. `up` must not be parallel to d.
  const upGuess = Math.abs(d[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
  const right = norm(cross(upGuess, d));
  const up = cross(d, right);
  let l = Infinity, r = -Infinity, b = Infinity, t = -Infinity, n = Infinity, f = -Infinity;
  for (const x of [bounds.min[0], bounds.max[0]]) for (const y of [bounds.min[1], bounds.max[1]]) for (const z of [bounds.min[2], bounds.max[2]]) {
    const v = sub([x, y, z], c);
    const u = dot(v, right), w = dot(v, up), depth = dot(v, d);
    l = Math.min(l, u); r = Math.max(r, u); b = Math.min(b, w); t = Math.max(t, w);
    n = Math.min(n, depth); f = Math.max(f, depth);
  }
  const extent = Math.max(f - n, 1);
  const dist = f + extent * 0.25 + margin;       // light sits beyond the nearest-to-sun corner
  return {
    position: add(c, scale(d, dist)),
    target: c,
    left: l - margin, right: r + margin, bottom: b - margin, top: t + margin,
    near: 0.05, far: dist - n + margin,
    basis: { right, up, dir: d },
  };
}

// ---------------------------------------------------------------------------
// Moods: complete looks, one click each. They are normalizeLookdev inputs, so
// anything they leave out comes from the defaults.
// ---------------------------------------------------------------------------
export const MOODS = {
  noon: { name: 'Noon' },
  golden: {
    name: 'Golden hour',
    sky: { mode: 'gradient', zenith: '#4a6fa8', horizon: '#f2b27a', ground: '#5a4a3a' },
    sun: { azimuth: 250, elevation: 9, color: '#ffb46b', intensity: 3.4 },
    fill: { sky: '#8aa6d6', ground: '#6b4a32', intensity: 0.6 },
    bounce: { color: '#ffb080', intensity: 0.3 },
    fog: { enabled: true, near: 40, far: 180 },
    tone: { mapping: 'agx', exposure: 1.1 },
    post: { bloom: { enabled: true, strength: 0.35, radius: 0.5, threshold: 0.9 }, vignette: { enabled: true, amount: 0.3 } },
  },
  overcast: {
    name: 'Overcast',
    sky: { mode: 'gradient', zenith: '#9aa3ad', horizon: '#c9ced3', ground: '#6a6b6b' },
    sun: { azimuth: 20, elevation: 60, color: '#e8ecf0', intensity: 0.8 },
    fill: { sky: '#d6dbe0', ground: '#7a7872', intensity: 1.6 },
    bounce: { color: '#c8c8c8', intensity: 0.2 },
    env: { source: 'sky', intensity: 1.0 },
    fog: { enabled: true, near: 25, far: 150 },
    shadows: { enabled: true, radius: 12 },
    post: { ao: { enabled: true, radius: 0.6, intensity: 1.2 } },
  },
  night: {
    name: 'Night',
    sky: { mode: 'gradient', zenith: '#050a1a', horizon: '#1b2a4a', ground: '#0a0c10' },
    sun: { azimuth: 140, elevation: 40, color: '#9fb4ff', intensity: 0.6 },
    fill: { sky: '#2a3a6a', ground: '#101014', intensity: 0.5 },
    bounce: { color: '#304060', intensity: 0.1 },
    env: { source: 'sky', intensity: 0.3 },
    fog: { enabled: true, near: 20, far: 120 },
    tone: { mapping: 'agx', exposure: 1.3 },
    post: { bloom: { enabled: true, strength: 0.9, radius: 0.6, threshold: 0.7 }, vignette: { enabled: true, amount: 0.45 } },
  },
  neon: {
    name: 'Neon',
    sky: { mode: 'gradient', zenith: '#0b0420', horizon: '#3a0f4a', ground: '#07030d' },
    sun: { azimuth: 200, elevation: 30, color: '#7a5cff', intensity: 0.5 },
    fill: { sky: '#5a2a8a', ground: '#0a0a14', intensity: 0.5 },
    bounce: { color: '#ff3ad6', intensity: 0.4 },
    env: { source: 'room', intensity: 0.25 },
    fog: { enabled: true, near: 15, far: 90 },
    tone: { mapping: 'aces', exposure: 1.2 },
    post: { bloom: { enabled: true, strength: 1.3, radius: 0.55, threshold: 0.6 }, vignette: { enabled: true, amount: 0.4 } },
  },
  toon: {
    name: 'Toon',
    sky: { mode: 'gradient', zenith: '#58b4ff', horizon: '#dff2ff', ground: '#8fcf6a' },
    sun: { azimuth: 45, elevation: 50, color: '#ffffff', intensity: 2.6 },
    fill: { sky: '#cfe8ff', ground: '#8fb070', intensity: 1.1 },
    bounce: { color: '#ffffff', intensity: 0.0 },
    env: { source: 'none', intensity: 0 },
    fog: { enabled: false },
    tone: { mapping: 'neutral', exposure: 1.0 },
    shadows: { enabled: true, type: 'pcf', radius: 1 },
    post: { outline: { enabled: true, color: '#1a1a22', thickness: 2 }, smaa: true },
  },
  studio: {
    name: 'Studio HDRI',
    sky: { mode: 'hdri', hdri: 'studio_small_09', hdriBackground: false, zenith: '#2a2d33', horizon: '#3a3e45', ground: '#1a1b1e' },
    sun: { azimuth: 30, elevation: 50, color: '#ffffff', intensity: 1.2 },
    fill: { intensity: 0.2 },
    bounce: { intensity: 0 },
    env: { source: 'hdri', intensity: 1.0 },
    fog: { enabled: false, color: '#3a3e45' },
  },
  physical: {
    name: 'Physical sky',
    sky: { mode: 'physical', turbidity: 3.5, rayleigh: 1.4, mieCoefficient: 0.004, mieDirectionalG: 0.8, cloudCoverage: 0.3 },
    sun: { azimuth: 120, elevation: 18, color: '#fff0dc', intensity: 3.0 },
    env: { source: 'sky', intensity: 0.5 },
    fog: { enabled: true, near: 80, far: 400, color: '#c7d3de' },
    // Preetham radiance is physically scaled and very bright: at exposure 1 the
    // frame washes out to white, and AgX then drains the blue out of what is
    // left. ACES at half exposure is what three's own Sky example uses.
    tone: { mapping: 'aces', exposure: 0.5 },
  },
};

export const moodLookdev = (key) => normalizeLookdev(clone(MOODS[key] || MOODS.noon));
