// Colour maths, done in the space a person means.
//
// three.js stores Color in LINEAR sRGB. Doing HSL arithmetic on those channels
// is the Skate Park bug: offsetHSL(0,0,-0.10) on linear values darkened every
// wall by ~45%, not 10%, and the park rendered near-black. Everything here
// takes and returns sRGB hex strings -- what a colour picker shows -- and the
// linear conversion happens exactly once, at the edge, when three gets the
// value. tools/colour.mjs holds this against three's own conversions.

export function parseHex(hex) {
  let h = String(hex).trim().replace(/^#/, '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) throw new Error(`bad colour ${hex}`);
  const n = parseInt(h, 16);
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
}

export function toHex(rgb) {
  const c = (v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
  return `#${c(rgb[0])}${c(rgb[1])}${c(rgb[2])}`;
}

export const isHex = (s) => typeof s === 'string' && /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s.trim());

/** The IEC 61966-2-1 piecewise curve -- the one three uses. */
export const srgbToLinear = (c) => (c < 0.04045 ? c * 0.0773993808 : Math.pow(c * 0.9478672986 + 0.0521327014, 2.4));
export const linearToSrgb = (c) => (c < 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 0.41666) - 0.055);

export const hexToLinear = (hex) => parseHex(hex).map(srgbToLinear);

export function rgbToHsl([r, g, b]) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

export function hslToRgb([h, s, l]) {
  if (s === 0) return [l, l, l];
  const hue = (p, q, t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)];
}

/** Lighten (dl > 0) or darken (dl < 0) by an absolute amount of sRGB lightness. */
export function shade(hex, dl, ds = 0) {
  const [h, s, l] = rgbToHsl(parseHex(hex));
  return toHex(hslToRgb([h, Math.max(0, Math.min(1, s + ds)), Math.max(0, Math.min(1, l + dl))]));
}

/** Perceptual-ish mix: interpolate in linear light, return sRGB hex. */
export function mix(a, b, t) {
  const la = hexToLinear(a), lb = hexToLinear(b);
  return toHex(la.map((v, i) => linearToSrgb(v + (lb[i] - v) * t)));
}

/** Relative luminance (WCAG), from sRGB hex. */
export function luminance(hex) {
  const [r, g, b] = hexToLinear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
