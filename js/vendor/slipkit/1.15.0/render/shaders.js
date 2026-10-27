// Shader patches on standard materials: presets plus custom snippets.
//
// A patch is GLSL spliced into three's MeshStandardMaterial via
// onBeforeCompile, at two hooks -- after `transformed` in the vertex shader,
// and after lighting (outgoingLight) in the fragment shader -- so a patched
// material keeps PBR lighting, shadows and fog. Uniforms: uTime (seconds),
// uParam (0..1, the preset's one knob), plus vUv and vWorldPos varyings.
//
// tools/shaders.py compiles every preset in a real browser and checks each
// does what it says (dissolve at 1 hides the object; at 0 shows it whole).

export const SHADER_PRESETS = {
  rim: {
    name: 'Rim light', param: 0.6,
    fragment: `
      vec3 V = normalize(cameraPosition - vWorldPos);
      float rim = pow(1.0 - clamp(dot(normalize(vWorldNormal), V), 0.0, 1.0), 3.0);
      outgoingLight += vec3(0.4, 0.8, 1.0) * rim * (uParam * 2.0);`,
  },
  toonramp: {
    name: 'Toon ramp', param: 0.5,
    fragment: `
      float l = dot(outgoingLight, vec3(0.2126, 0.7152, 0.0722));
      float steps = 2.0 + floor(uParam * 4.0);
      float q = floor(l * steps + 0.5) / steps;
      outgoingLight *= q / max(l, 1e-4);`,
  },
  dissolve: {
    name: 'Dissolve', param: 0.3,
    fragment: `
      float n = fract(sin(dot(floor(vWorldPos * 8.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
      if (n < uParam) discard;
      float edge = smoothstep(uParam + 0.06, uParam, n);
      outgoingLight += vec3(1.0, 0.45, 0.1) * edge * 3.0;`,
  },
  ripple: {
    name: 'Water ripple', param: 0.5,
    vertex: `
      float w = sin(position.x * 3.0 + uTime * 2.0) * cos(position.z * 2.5 + uTime * 1.6);
      transformed.y += w * 0.08 * uParam * 2.0;`,
    fragment: `
      float sparkle = pow(max(0.0, sin(vWorldPos.x * 6.0 + uTime * 3.0) * sin(vWorldPos.z * 5.0 - uTime * 2.0)), 12.0);
      outgoingLight += vec3(0.8, 0.9, 1.0) * sparkle * uParam;`,
  },
  pulse: {
    name: 'Emissive pulse', param: 0.5,
    fragment: `
      outgoingLight += outgoingLight * (0.5 + 0.5 * sin(uTime * (1.0 + uParam * 8.0))) * 1.5;`,
  },
  hologram: {
    name: 'Hologram', param: 0.5,
    fragment: `
      float scan = step(0.5, fract(vWorldPos.y * 20.0 - uTime * 2.0));
      outgoingLight = mix(outgoingLight, vec3(0.3, 0.9, 1.0) * (0.6 + 0.4 * scan), 0.5 + 0.5 * uParam);`,
  },
};

const clock = { t: 0 };
/** Advance the shared shader clock (call once per frame with seconds). */
export function tickShaders(dt) { clock.t += dt; }

/**
 * Patch `material` with a preset name or a { vertex, fragment, param } spec.
 * Returns the uniforms object so a caller can drive uParam live.
 */
export function applyShader(material, spec) {
  if (!spec) return null;
  const sh = typeof spec === 'string' ? SHADER_PRESETS[spec] : spec;
  if (!sh) return null;
  const uniforms = { uTime: { get value() { return clock.t; } }, uParam: { value: sh.param ?? 0.5 } };
  material.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uParam;\nvarying vec3 vWorldPos;\nvarying vec3 vWorldNormal;\nvarying vec2 vUv2;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${sh.vertex || ''}`)
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWorldNormal = normalize(mat3(modelMatrix) * objectNormal);');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uParam;\nvarying vec3 vWorldPos;\nvarying vec3 vWorldNormal;')
      .replace('#include <opaque_fragment>', `${sh.fragment || ''}\n#include <opaque_fragment>`);
  };
  // Distinct programs per patch, or three would reuse the first compiled one.
  material.customProgramCacheKey = () => `slip:${typeof spec === 'string' ? spec : (sh.vertex || '') + (sh.fragment || '')}`;
  material.needsUpdate = true;
  material.userData.shaderUniforms = uniforms;
  return uniforms;
}
