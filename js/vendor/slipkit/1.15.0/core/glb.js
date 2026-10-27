// A GLB (binary glTF 2.0) writer with no DOM and no three.js, so an asset can
// be exported from node (tools/asset.mjs) as well as the browser.
//
//   toGLB(geom, { name }) -> Uint8Array
//
// Writes POSITION, NORMAL, COLOR_0 (vertex colours, linear, as glTF expects),
// and -- for a character -- JOINTS_0 / WEIGHTS_0, a skin with inverse bind
// matrices, the joint node hierarchy, and every clip as an animation
// (rotation / translation channels, LINEAR). One material, vertex coloured.
//
// The two classic GLB bugs are both byte-level: chunk lengths not padded to 4
// (JSON with spaces, BIN with zeros) and accessor offsets that are not
// multiples of the component size. tools/glb.mjs round-trips the file
// through three's GLTFLoader under node and compares every vertex, bone and
// keyframe, and a control writes an unpadded file to prove the check bites.

/** The bone's name in an exported file ('upperArm.L' -> 'upperArm_L'). */
export const gltfBoneName = (n) => n.replace(/\./g, '_');

const GLTF = { FLOAT: 5126, USHORT: 5123, ARRAY: 34962 };

export function toGLB(g, { name = 'asset' } = {}) {
  const views = [], accessors = [], chunks = [];
  let byteLen = 0;
  const pushView = (typed, target) => {
    const pad = (4 - (byteLen % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); byteLen += pad; }
    const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
    chunks.push(bytes);
    views.push({ buffer: 0, byteOffset: byteLen, byteLength: bytes.byteLength, ...(target ? { target } : {}) });
    byteLen += bytes.byteLength;
    return views.length - 1;
  };
  const accessor = (typed, type, componentType, { target, minmax = false, count } = {}) => {
    const view = pushView(typed, target);
    const comps = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    const a = { bufferView: view, componentType, count: count ?? typed.length / comps, type };
    if (minmax) {
      const mn = Array(comps).fill(Infinity), mx = Array(comps).fill(-Infinity);
      for (let i = 0; i < typed.length; i++) { const k = i % comps; if (typed[i] < mn[k]) mn[k] = typed[i]; if (typed[i] > mx[k]) mx[k] = typed[i]; }
      a.min = mn; a.max = mx;
    }
    accessors.push(a);
    return accessors.length - 1;
  };

  const attributes = {
    POSITION: accessor(g.positions, 'VEC3', GLTF.FLOAT, { target: GLTF.ARRAY, minmax: true }),
    NORMAL: accessor(g.normals, 'VEC3', GLTF.FLOAT, { target: GLTF.ARRAY }),
  };
  if (g.colors) attributes.COLOR_0 = accessor(g.colors, 'VEC3', GLTF.FLOAT, { target: GLTF.ARRAY });
  const nodes = [], json = {
    asset: { version: '2.0', generator: 'SlipKit (studio.slippylabs.com)' },
    scene: 0, scenes: [{ name, nodes: [] }], nodes,
    meshes: [{ name, primitives: [{ attributes, material: 0, mode: 4 }] }],
    materials: [{ name: `${name}-vertex-colour`, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.85 } }],
    accessors, bufferViews: views, buffers: [{ byteLength: 0 }],
  };

  if (g.skin && g.skeleton) {
    attributes.JOINTS_0 = accessor(g.skin.joints, 'VEC4', GLTF.USHORT, { target: GLTF.ARRAY });
    attributes.WEIGHTS_0 = accessor(g.skin.weights, 'VEC4', GLTF.FLOAT, { target: GLTF.ARRAY });
    const bones = g.skeleton.bones;
    const first = 0;
    // Node names use '_' not '.': three's loader strips dots (they are its
    // property-path separator), so 'upperArm.L' would arrive as 'upperArmL'.
    bones.forEach((b) => nodes.push({ name: gltfBoneName(b.name), translation: b.pos.slice() }));
    bones.forEach((b, i) => { if (b.parent >= 0) (nodes[b.parent].children ||= []).push(i); });
    // Inverse bind matrices: the rest pose has no rotation, so each is a
    // translation by minus the joint's world position (column-major).
    const ibm = new Float32Array(bones.length * 16);
    bones.forEach((b, i) => { ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -b.world[0], -b.world[1], -b.world[2], 1], i * 16); });
    const meshNode = nodes.push({ name, mesh: 0, skin: 0 }) - 1;
    json.skins = [{ joints: bones.map((_, i) => first + i), inverseBindMatrices: accessor(ibm, 'MAT4', GLTF.FLOAT), skeleton: 0 }];
    json.scenes[0].nodes.push(0, meshNode);
    json.animations = (g.clips || []).map((clip) => {
      const samplers = [], channels = [];
      for (const tr of clip.tracks) {
        const node = bones.findIndex((b) => b.name === tr.bone);
        if (node < 0) continue;
        const input = accessor(Float32Array.from(tr.times), 'SCALAR', GLTF.FLOAT, { minmax: true });
        const output = accessor(Float32Array.from(tr.values), tr.path === 'position' ? 'VEC3' : 'VEC4', GLTF.FLOAT);
        samplers.push({ input, output, interpolation: 'LINEAR' });
        channels.push({ sampler: samplers.length - 1, target: { node, path: tr.path === 'position' ? 'translation' : 'rotation' } });
      }
      return { name: clip.name, samplers, channels };
    });
  } else {
    nodes.push({ name, mesh: 0 });
    json.scenes[0].nodes.push(0);
  }

  // BIN chunk, padded to 4 with zeros.
  const binPad = (4 - (byteLen % 4)) % 4;
  if (binPad) chunks.push(new Uint8Array(binPad));
  const binLen = byteLen + binPad;
  json.buffers[0].byteLength = binLen;
  // JSON chunk, padded to 4 with spaces.
  let text = JSON.stringify(json);
  while (new TextEncoder().encode(text).length % 4) text += ' ';
  const jsonBytes = new TextEncoder().encode(text);
  const total = 12 + 8 + jsonBytes.length + 8 + binLen;
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jsonBytes.length, true); dv.setUint32(16, 0x4e4f534a, true);
  out.set(jsonBytes, 20);
  let o = 20 + jsonBytes.length;
  dv.setUint32(o, binLen, true); dv.setUint32(o + 4, 0x004e4942, true);
  o += 8;
  for (const c of chunks) { out.set(c, o); o += c.byteLength; }
  return out;
}

/** Wavefront OBJ (+ vertex colours as the common `v x y z r g b` extension). */
export function toOBJ(g, { name = 'asset' } = {}) {
  const P = g.positions, N = g.normals, C = g.colors, L = [`# SlipKit asset: ${name}`, `o ${name}`];
  for (let i = 0; i < P.length; i += 3) L.push(`v ${P[i].toFixed(5)} ${P[i + 1].toFixed(5)} ${P[i + 2].toFixed(5)}${C ? ` ${C[i].toFixed(4)} ${C[i + 1].toFixed(4)} ${C[i + 2].toFixed(4)}` : ''}`);
  for (let i = 0; i < N.length; i += 3) L.push(`vn ${N[i].toFixed(4)} ${N[i + 1].toFixed(4)} ${N[i + 2].toFixed(4)}`);
  for (let t = 0; t < P.length / 9; t++) { const a = t * 3 + 1; L.push(`f ${a}//${a} ${a + 1}//${a + 1} ${a + 2}//${a + 2}`); }
  return L.join('\n') + '\n';
}
