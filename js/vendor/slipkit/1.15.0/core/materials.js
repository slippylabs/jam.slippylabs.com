// Material presets. Plain data: a colour (sRGB hex, what a picker shows) and
// PBR numbers. kit/render/materials.js turns one into a three material.
//
// `kind` picks the shading model:
//   standard -- MeshStandardMaterial (PBR, reacts to the environment map)
//   toon     -- MeshToonMaterial with a stepped ramp
//   basic    -- unlit, for markers and debug
// `flat` asks for faceted normals, the low-poly look.

export const PRESETS = {
  concrete:  { kind: 'standard', color: '#9c9a94', roughness: 0.92, metalness: 0.0 },
  asphalt:   { kind: 'standard', color: '#3b3d40', roughness: 0.96, metalness: 0.0 },
  wood:      { kind: 'standard', color: '#a0703f', roughness: 0.78, metalness: 0.0 },
  metal:     { kind: 'standard', color: '#b8bcc2', roughness: 0.38, metalness: 1.0 },
  chrome:    { kind: 'standard', color: '#f2f4f7', roughness: 0.06, metalness: 1.0 },
  gold:      { kind: 'standard', color: '#e8b64c', roughness: 0.25, metalness: 1.0 },
  plastic:   { kind: 'standard', color: '#d8433a', roughness: 0.42, metalness: 0.0 },
  rubber:    { kind: 'standard', color: '#26282b', roughness: 0.9, metalness: 0.0 },
  grass:     { kind: 'standard', color: '#5d8f3f', roughness: 0.95, metalness: 0.0 },
  sand:      { kind: 'standard', color: '#d9c38f', roughness: 0.97, metalness: 0.0 },
  snow:      { kind: 'standard', color: '#eef3f8', roughness: 0.7, metalness: 0.0 },
  clay:      { kind: 'standard', color: '#c9b8a6', roughness: 0.85, metalness: 0.0 },
  lowpoly:   { kind: 'standard', color: '#7fb3d5', roughness: 0.8, metalness: 0.0, flat: true },
  toon:      { kind: 'toon', color: '#ffb347', roughness: 1, metalness: 0 },
  neon:      { kind: 'standard', color: '#101018', roughness: 0.4, metalness: 0.0, emissive: '#ff2bd6', emissiveIntensity: 3.0 },
  glow:      { kind: 'standard', color: '#ffffff', roughness: 0.5, metalness: 0.0, emissive: '#64d2ff', emissiveIntensity: 2.0 },
  marker:    { kind: 'basic', color: '#64d2ff', roughness: 1, metalness: 0 },
  terrain:   { kind: 'standard', color: '#ffffff', roughness: 0.95, metalness: 0 },   // colour comes from the splat (vertex colours)
  water:     { kind: 'standard', color: '#2f7fa8', roughness: 0.08, metalness: 0.1, opacity: 0.72 },
  brick:     { kind: 'standard', color: '#a45a44', roughness: 0.9, metalness: 0 },
  roof:      { kind: 'standard', color: '#6e3b2e', roughness: 0.85, metalness: 0 },
  plaster:   { kind: 'standard', color: '#e6dccb', roughness: 0.92, metalness: 0 },
  glass:     { kind: 'standard', color: '#a8d8ec', roughness: 0.05, metalness: 0.2, opacity: 0.35 },
};

export const PRESET_NAMES = Object.keys(PRESETS);

const FIELDS = ['kind', 'color', 'roughness', 'metalness', 'emissive', 'emissiveIntensity', 'flat', 'opacity', 'texture', 'shader'];

/**
 * A material spec as stored on an object: a preset name plus overrides. The
 * resolved form is what a renderer needs; overrides win over the preset.
 */
export function resolveMaterial(spec = {}) {
  const base = PRESETS[spec.preset] || PRESETS.concrete;
  const out = {
    kind: 'standard', color: '#9c9a94', roughness: 0.9, metalness: 0,
    emissive: '#000000', emissiveIntensity: 0, flat: false, opacity: 1,
    ...base,
  };
  for (const k of FIELDS) if (spec[k] !== undefined && spec[k] !== null) out[k] = spec[k];
  out.preset = PRESETS[spec.preset] ? spec.preset : 'concrete';
  return out;
}
