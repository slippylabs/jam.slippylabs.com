// Character parts as DATA: hats, faces, beards, tops, arms, belts, bottoms,
// boots, backs and held items that any character can wear in any combination.
// A costume is now an OUTFIT -- a preset of parts -- and adding a new hat is a
// few lines here, not a new code path in character.js.
//
// A part is a list of boxes, each rigidly skinned to one bone:
//
//   [bone, half[3], anchor, offset[3], colour, euler?, flags?]
//
//   bone     a skeleton bone; '.S' means "this side" for a SIDED part (held
//            items, gloves...), drawn on L and/or R with x mirrored for R.
//   half     half extents; offset is added to the anchor's position.
//   anchor   a joint name, 'hc' (the centre of the head box), 'mid:a,b' (half
//            way between two joints), or 'ground:foot.L' (under a joint, y = 0).
//   colour   a palette slot (skin, shirt, pants, shoes, hair, eyes, outfit,
//            trim, metal, leather, accent, wood) or '#rrggbb'.
//   euler    optional degrees [x, y, z]: the box turned about its own centre.
//
// Every length is a TERM: a number, or a string '<k><unit>' -- 'H' is k * height,
// 'Hw' is k * height * build, 'hs' is the head's half size times k, 'ank' the
// ankle height times k. Terms are evaluated in exactly that order of operations
// because the twelve original costumes were converted from code to these
// tables and tools/parts.mjs holds every one of them to the original's
// triangles, bit for bit.
//
// Assembly rule (as everywhere): no two faces share a plane facing the same
// way. A new part stands proud of what it covers by its own few millimetres;
// tools/parts.mjs puts every part on every body preset and every pair of
// slots together to prove it.

export const SLOTS = ['hat', 'face', 'beard', 'top', 'arms', 'belt', 'bottom', 'boots', 'back', 'heldR', 'heldL'];
export const SLOT_LABELS = { hat: 'Hat', face: 'Face', beard: 'Beard', top: 'Top', arms: 'Arms', belt: 'Belt', bottom: 'Bottom', boots: 'Boots', back: 'Back', heldR: 'Right hand', heldL: 'Left hand' };

/** Parts defined once, drawn in either hand: '.S' bones, x mirrored for R. */
const SIDED = new Set(['heldR', 'heldL']);

const SY = { sym: true };     // draw on both sides (a '.S' box, L then R)

// ------------------------------------------------------------ the originals
// Converted from character.js's costume code by a parser, never by hand.
const LEGACY = {
  hat: {
    wizard: { legacy: 'wizard', boxes: [
      ['head', ['1.55hs', '0.08hs', '1.55hs'], 'hc', [0, '1.05hs', 0], 'shirt'],
      ['head', ['0.95hs', '0.12hs', '0.95hs'], 'hc', [0, '1.2hs', 0], '#c89d38'],
      ['head', ['0.78hs', '0.45hs', '0.78hs'], 'hc', [0, '1.68hs', '-0.08hs'], 'shirt'],
      ['head', ['0.52hs', '0.4hs', '0.52hs'], 'hc', [0, '2.35hs', '-0.22hs'], 'shirt'],
      ['head', ['0.28hs', '0.35hs', '0.28hs'], 'hc', [0, '2.9hs', '-0.42hs'], 'shirt'],
    ] },
    rogue: { legacy: 'rogue', boxes: [
      ['head', ['1.18hs', '0.28hs', '1.18hs'], 'hc', [0, '0.98hs', '-0.02hs'], 'shirt'],
      ['head', ['1.15hs', '0.85hs', '0.22hs'], 'hc', [0, '0.1hs', '-0.95hs'], 'shirt'],
      ['head', ['0.18hs', '0.82hs', '1.12hs'], 'hc', ['1.08hs', '0.08hs', 0], 'shirt'],
      ['head', ['0.18hs', '0.82hs', '1.12hs'], 'hc', ['-1.08hs', '0.08hs', 0], 'shirt'],
      ['head', ['0.45hs', '0.3hs', '0.65hs'], 'hc', [0, '1.35hs', '-0.3hs'], 'shirt'],
    ] },
    cleric: { legacy: 'cleric', boxes: [
      ['head', ['1.15hs', '0.45hs', '1.15hs'], 'hc', [0, '0.85hs', 0], 'shirt'],
      ['head', ['0.85hs', '0.65hs', '0.7hs'], 'hc', [0, '1.6hs', 0], 'shirt'],
      ['head', ['0.18hs', '0.38hs', '0.1hs'], 'hc', [0, '1.5hs', '0.72hs'], '#d4af37'],
      ['head', ['0.38hs', '0.14hs', '0.11hs'], 'hc', [0, '1.55hs', '0.725hs'], '#d4af37'],
    ] },
    blacksmith: { legacy: 'blacksmith', boxes: [
      ['head', ['1.08hs', '0.12hs', '1.08hs'], 'hc', [0, '0.45hs', 0], '#342216'],
    ] },
    guard: { legacy: 'guard', boxes: [
      ['head', ['1.18hs', '1.05hs', '1.18hs'], 'hc', [0, '0.15hs', 0], '#7a8898'],
      ['head', ['0.18hs', '0.35hs', '1.25hs'], 'hc', [0, '1.35hs', 0], '#9ab0c8'],
      ['head', ['0.95hs', '0.12hs', '0.25hs'], 'hc', [0, '0.22hs', '1.12hs'], '#4a5460'],
      ['head', ['0.85hs', '0.08hs', '0.23hs'], 'hc', [0, '0.12hs', '1.13hs'], '#14181c'],
      ['head', ['0.15hs', '0.35hs', '0.24hs'], 'hc', [0, '-0.2hs', '1.16hs'], '#7a8898'],
    ] },
    merchant: { legacy: 'merchant', boxes: [
      ['head', ['1.35hs', '0.28hs', '1.35hs'], 'hc', ['0.15hs', '1.05hs', 0], '#7e2432'],
      ['head', ['0.12hs', '0.55hs', '0.25hs'], 'hc', ['0.65hs', '1.45hs', '-0.2hs'], '#e8c43a'],
      // The brooch was placed 0.1 m forward -- metres, not head sizes -- so it
      // sat hidden inside the beret, and on a 1.6 m teenager its front face
      // landed exactly on the face's. It is on the beret's front now.
      ['head', ['0.15hs', '0.15hs', '0.1hs'], 'hc', ['0.65hs', '1.1hs', '1.42hs'], '#f4d852'],
    ] },
    skeleton: { legacy: 'skeleton', boxes: [
      ['head', ['1.15hs', '0.6hs', '1.15hs'], 'hc', [0, '0.65hs', 0], '#484c52'],
      ['head', ['0.15hs', '0.35hs', '0.15hs'], 'hc', ['1.1hs', '1.0hs', 0], '#3a3d42'],
      ['head', ['0.15hs', '0.35hs', '0.15hs'], 'hc', ['-1.1hs', '1.0hs', 0], '#3a3d42'],
    ] },
    soldier: { legacy: 'soldier', hidesHair: true, boxes: [
      ['head', ['1.18hs', '0.52hs', '1.18hs'], 'hc', [0, '0.72hs', '-0.05hs'], '#4a5438'],
      ['head', ['1.28hs', '0.08hs', '1.28hs'], 'hc', [0, '0.38hs', 0], '#3c442c'],
      ['head', ['0.08hs', '0.42hs', '0.08hs'], 'hc', ['1.08hs', '-0.22hs', 0], '#2c3022'],
      ['head', ['0.08hs', '0.42hs', '0.08hs'], 'hc', ['-1.08hs', '-0.22hs', 0], '#2c3022'],
    ] },
    scout: { legacy: 'scout', boxes: [
      ['head', ['1.12hs', '0.24hs', '1.12hs'], 'hc', [0, '0.92hs', '-0.04hs'], '#c8382c'],
      ['head', ['0.92hs', '0.06hs', '0.45hs'], 'hc', [0, '0.78hs', '-1.35hs'], '#a42820'],
    ] },
    heavy: { legacy: 'heavy', boxes: [
      ['head', ['1.12hs', '0.14hs', '1.12hs'], 'hc', [0, '0.58hs', 0], '#3a4048'],
    ] },
  },
  face: {
    rogue: { legacy: 'rogue', boxes: [
      ['head', ['0.85hs', '0.35hs', '0.18hs'], 'hc', [0, '-0.42hs', '1.02hs'], 'pants'],
    ] },
    goblin: { legacy: 'goblin', boxes: [
      ['head', ['0.65hs', '0.22hs', '0.3hs'], 'hc', ['1.45hs', '0.15hs', '-0.2hs'], 'skin'],
      ['head', ['0.35hs', '0.12hs', '0.18hs'], 'hc', ['2.05hs', '0.3hs', '-0.38hs'], 'skin'],
      ['head', ['0.65hs', '0.22hs', '0.3hs'], 'hc', ['-1.45hs', '0.15hs', '-0.2hs'], 'skin'],
      ['head', ['0.35hs', '0.12hs', '0.18hs'], 'hc', ['-2.05hs', '0.3hs', '-0.38hs'], 'skin'],
      ['head', ['0.18hs', '0.25hs', '0.35hs'], 'hc', [0, '-0.05hs', '1.25hs'], 'skin'],
      ['head', ['0.36hs', '0.16hs', '0.22hs'], 'hc', [0, '-0.72hs', '1.05hs'], 'skin'],
      ['head', ['0.08hs', '0.14hs', '0.06hs'], 'hc', ['0.22hs', '-0.6hs', '1.12hs'], '#f0ebd8'],
      ['head', ['0.08hs', '0.14hs', '0.06hs'], 'hc', ['-0.22hs', '-0.6hs', '1.12hs'], '#f0ebd8'],
    ] },
    skeleton: { legacy: 'skeleton', hidesHair: true, boxes: [
      ['head', ['0.22hs', '0.22hs', '0.08hs'], 'hc', ['0.35hs', '0.08hs', '1.04hs'], '#0c0e10'],
      ['head', ['0.22hs', '0.22hs', '0.08hs'], 'hc', ['-0.35hs', '0.08hs', '1.04hs'], '#0c0e10'],
      ['head', ['0.08hs', '0.08hs', '0.07hs'], 'hc', ['0.35hs', '0.08hs', '1.06hs'], '#38e894'],
      ['head', ['0.08hs', '0.08hs', '0.07hs'], 'hc', ['-0.35hs', '0.08hs', '1.06hs'], '#38e894'],
      ['head', ['0.55hs', '0.12hs', '0.15hs'], 'hc', [0, '-0.65hs', '1.02hs'], '#f0ebd8'],
    ] },
    scout: { legacy: 'scout', boxes: [
      ['head', ['0.22hs', '0.28hs', '0.22hs'], 'hc', ['1.12hs', '0.15hs', 0], '#282b30'],
      ['head', ['0.06hs', '0.06hs', '0.48hs'], 'hc', ['1.1hs', '-0.12hs', '0.55hs'], '#181a1d'],
      ['head', ['0.09hs', '0.09hs', '0.09hs'], 'hc', ['0.9hs', '-0.12hs', '1.05hs'], '#4a5058'],
    ] },
    cyborg: { legacy: 'cyborg', hidesHair: true, hidesEye: 'L', boxes: [
      ['head', ['0.65hs', '0.45hs', '1.14hs'], 'hc', ['0.52hs', '0.5hs', 0], '#3a4048'],
      ['head', ['0.22hs', '0.22hs', '0.12hs'], 'hc', ['0.38hs', '0.1hs', '1.06hs'], '#242830'],
      ['head', ['0.12hs', '0.12hs', '0.12hs'], 'hc', ['0.38hs', '0.1hs', '1.10hs'], '#00e5ff'],
    ] },
  },
  beard: {
    wizard: { legacy: 'wizard', boxes: [
      ['head', ['0.75hs', '0.32hs', '0.18hs'], 'hc', [0, '-0.65hs', '0.95hs'], 'hair'],
      ['head', ['0.52hs', '0.45hs', '0.16hs'], 'hc', [0, '-1.35hs', '0.88hs'], 'hair'],
      ['head', ['0.3hs', '0.3hs', '0.12hs'], 'hc', [0, '-1.95hs', '0.82hs'], 'hair'],
    ] },
  },
  top: {
    wizard: { legacy: 'wizard', boxes: [
      ['chest', ['0.145Hw', '0.04H', '0.082Hw'], 'chest', [0, '0.085H', 0], 'shirt'],
    ] },
    rogue: { legacy: 'rogue', boxes: [
      ['chest', ['0.145Hw', '0.045H', '0.09Hw'], 'chest', [0, '0.08H', '-0.01H'], 'shirt'],
      ['chest', ['0.03Hw', '0.075H', '0.082Hw'], 'chest', ['0.03Hw', '0.06H', 0], '#3a2718'],
      ['chest', ['0.03Hw', '0.075H', '0.082Hw'], 'chest', ['-0.03Hw', '0.06H', 0], '#3a2718'],
      ['chest', ['0.018Hw', '0.018H', '0.086Hw'], 'chest', [0, '0.06H', 0], '#c09848'],
    ] },
    cleric: { legacy: 'cleric', boxes: [
      ['chest', ['0.135Hw', '0.035H', '0.08Hw'], 'chest', [0, '0.085H', 0], '#d4af37'],
      ['chest', ['0.028Hw', '0.075H', '0.076Hw'], 'chest', ['0.05Hw', '0.06H', 0], '#d4af37'],
      ['chest', ['0.028Hw', '0.075H', '0.076Hw'], 'chest', ['-0.05Hw', '0.06H', 0], '#d4af37'],
      ['chest', ['0.015Hw', '0.045H', '0.082Hw'], 'chest', [0, '0.055H', 0], '#f2c83a'],
      ['chest', ['0.038Hw', '0.015H', '0.085Hw'], 'chest', [0, '0.062H', 0], '#f2c83a'],
    ] },
    blacksmith: { legacy: 'blacksmith', boxes: [
      ['chest', ['0.095Hw', '0.068H', '0.078Hw'], 'chest', [0, '0.055H', 0], '#5c381e'],
      ['chest', ['0.024Hw', '0.075H', '0.08Hw'], 'chest', ['0.07Hw', '0.07H', 0], '#3c2414'],
      ['chest', ['0.024Hw', '0.075H', '0.08Hw'], 'chest', ['-0.07Hw', '0.07H', 0], '#3c2414'],
      ['spine', ['0.105Hw', '0.065H', '0.07Hw'], 'mid:spine,chest', [0, 0, 0], '#5c381e'],
      ['chest', ['0.018Hw', '0.018H', '0.084Hw'], 'chest', [0, '0.02H', 0], '#c49a38'],
    ] },
    goblin: { legacy: 'goblin', boxes: [
      ['chest', ['0.085Hw', '0.025H', '0.076Hw'], 'chest', [0, '0.085H', 0], '#dcd4c0'],
    ] },
    guard: { legacy: 'guard', boxes: [
      ['chest', ['0.128Hw', '0.075H', '0.078Hw'], 'chest', [0, '0.06H', 0], '#7a8898'],
      ['chest', ['0.045Hw', '0.045H', '0.084Hw'], 'chest', [0, '0.06H', 0], '#d4af37'],
    ] },
    merchant: { legacy: 'merchant', boxes: [
      ['chest', ['0.15Hw', '0.048H', '0.095Hw'], 'chest', [0, '0.085H', 0], '#d8cebe'],
      ['chest', ['0.09Hw', '0.062H', '0.078Hw'], 'chest', [0, '0.048H', 0], '#2a5a40'],
      ['chest', ['0.065Hw', '0.038H', '0.084Hw'], 'chest', [0, '0.042H', 0], '#d4af37'],
      ['chest', ['0.028Hw', '0.08H', '0.081Hw'], 'chest', ['0.02Hw', '0.06H', 0], '#5a3a22'],
    ] },
    skeleton: { legacy: 'skeleton', boxes: [
      ['chest', ['0.115Hw', '0.015H', '0.072Hw'], 'chest', [0, '0.09H', 0], '#dfd8c8'],
      ['chest', ['0.11Hw', '0.012H', '0.072Hw'], 'chest', [0, '0.06H', 0], '#dfd8c8'],
      ['chest', ['0.105Hw', '0.012H', '0.07Hw'], 'chest', [0, '0.035H', 0], '#dfd8c8'],
      ['spine', ['0.095Hw', '0.012H', '0.065Hw'], 'spine', [0, '0.04H', 0], '#dfd8c8'],
      ['spine', ['0.085Hw', '0.012H', '0.062Hw'], 'spine', [0, '0.015H', 0], '#dfd8c8'],
      ['chest', ['0.025Hw', '0.075H', '0.025Hw'], 'chest', [0, '0.06H', '-0.06Hw'], '#dfd8c8'],
      ['chest', ['0.075Hw', '0.065H', '0.045Hw'], 'chest', [0, '0.06H', 0], '#141414'],
    ] },
    soldier: { legacy: 'soldier', boxes: [
      ['chest', ['0.134Hw', '0.076H', '0.084Hw'], 'chest', [0, '0.06H', 0], '#3e4832'],
      ['spine', ['0.114Hw', '0.062H', '0.074Hw'], 'mid:spine,chest', [0, 0, 0], '#3e4832'],
      ['chest', ['0.032Hw', '0.034H', '0.02Hw'], 'chest', ['0.055Hw', '0.045H', '0.095Hw'], '#2a3220'],
      ['chest', ['0.032Hw', '0.034H', '0.02Hw'], 'chest', ['-0.055Hw', '0.045H', '0.095Hw'], '#2a3220'],
    ] },
    scout: { legacy: 'scout', boxes: [
      ['chest', ['0.128Hw', '0.035H', '0.076Hw'], 'chest', [0, '0.075H', 0], '#3a424e'],
      ['chest', ['0.032Hw', '0.082H', '0.078Hw'], 'chest', ['0.03Hw', '0.05H', 0], '#2c323c'],
    ] },
    heavy: { legacy: 'heavy', boxes: [
      ['chest', ['0.148Hw', '0.082H', '0.092Hw'], 'chest', [0, '0.058H', 0], '#2d333b'],
      ['spine', ['0.128Hw', '0.068H', '0.082Hw'], 'mid:spine,chest', [0, 0, 0], '#2d333b'],
      ['chest', ['0.034Hw', '0.085H', '0.096Hw'], 'chest', ['0.038Hw', '0.058H', 0], '#6e502a'],
      ['chest', ['0.034Hw', '0.085H', '0.096Hw'], 'chest', ['-0.038Hw', '0.058H', 0], '#6e502a'],
      ['chest', ['0.02Hw', '0.075H', '0.102Hw'], 'chest', ['0.038Hw', '0.058H', 0], '#c89d38'],
      ['chest', ['0.02Hw', '0.075H', '0.102Hw'], 'chest', ['-0.038Hw', '0.058H', 0], '#c89d38'],
    ] },
    cyborg: { legacy: 'cyborg', boxes: [
      ['chest', ['0.126Hw', '0.065H', '0.078Hw'], 'chest', [0, '0.058H', 0], '#323a44'],
      ['chest', ['0.036Hw', '0.036H', '0.086Hw'], 'chest', [0, '0.062H', 0], '#00e5ff'],
    ] },
  },
  arms: {
    rogue: { legacy: 'rogue', boxes: [
      ['lowerArm.L', ['0.036Hw', '0.065H', '0.038Hw'], 'mid:lowerArm.L,hand.L', [0, 0, 0], '#322014'],
      ['lowerArm.R', ['0.036Hw', '0.065H', '0.038Hw'], 'mid:lowerArm.R,hand.R', [0, 0, 0], '#322014'],
    ] },
    blacksmith: { legacy: 'blacksmith', boxes: [
      ['lowerArm.L', ['0.038Hw', '0.04H', '0.04Hw'], 'hand.L', [0, '0.02H', 0], '#3e2615'],
      ['lowerArm.R', ['0.038Hw', '0.04H', '0.04Hw'], 'hand.R', [0, '0.02H', 0], '#3e2615'],
    ] },
    guard: { legacy: 'guard', boxes: [
      ['upperArm.L', ['0.052Hw', '0.045H', '0.055Hw'], 'upperArm.L', ['0.015Hw', '0.01H', 0], '#8a9ab0'],
      ['upperArm.R', ['0.052Hw', '0.045H', '0.055Hw'], 'upperArm.R', ['-0.015Hw', '0.01H', 0], '#8a9ab0'],
      ['upperArm.L', ['0.055Hw', '0.015H', '0.058Hw'], 'upperArm.L', ['0.015Hw', '0.045H', 0], '#d4af37'],
      ['upperArm.R', ['0.055Hw', '0.015H', '0.058Hw'], 'upperArm.R', ['-0.015Hw', '0.045H', 0], '#d4af37'],
    ] },
    soldier: { legacy: 'soldier', boxes: [
      ['upperArm.L', ['0.046Hw', '0.018H', '0.048Hw'], 'upperArm.L', ['0.015Hw', '0.02H', 0], '#4a5438'],
      ['upperArm.R', ['0.046Hw', '0.018H', '0.048Hw'], 'upperArm.R', ['-0.015Hw', '0.02H', 0], '#4a5438'],
    ] },
    scout: { legacy: 'scout', boxes: [
      ['lowerArm.L', ['0.036Hw', '0.038H', '0.038Hw'], 'hand.L', [0, '0.018H', 0], '#dedede'],
      ['lowerArm.R', ['0.036Hw', '0.038H', '0.038Hw'], 'hand.R', [0, '0.018H', 0], '#dedede'],
    ] },
    heavy: { legacy: 'heavy', boxes: [
      ['lowerArm.L', ['0.042Hw', '0.062H', '0.044Hw'], 'mid:lowerArm.L,hand.L', [0, 0, 0], '#3a404a'],
      ['lowerArm.R', ['0.042Hw', '0.062H', '0.044Hw'], 'mid:lowerArm.R,hand.R', [0, 0, 0], '#3a404a'],
    ] },
    cyborg: { legacy: 'cyborg', boxes: [
      ['upperArm.L', ['0.042Hw', '0.052H', '0.046Hw'], 'upperArm.L', ['0.015Hw', '0.01H', 0], '#606a75'],
      ['upperArm.L', ['0.02Hw', '0.03H', '0.02Hw'], 'upperArm.L', ['0.052Hw', '0.01H', 0], '#00e5ff'],
      ['lowerArm.L', ['0.038Hw', '0.072H', '0.038Hw'], 'mid:lowerArm.L,hand.L', [0, 0, 0], '#8a95a2'],
      ['hand.L', ['0.032Hw', '0.044H', '0.036Hw'], 'hand.L', [0, '-0.04H', 0], '#48525e'],
    ] },
  },
  belt: {
    rogue: { legacy: 'rogue', boxes: [
      ['hips', ['0.112Hw', '0.035H', '0.072Hw'], 'hips', [0, '0.015H', 0], '#322014'],
      ['hips', ['0.032Hw', '0.04H', '0.042Hw'], 'hips', ['0.125Hw', 0, '0.005Hw'], '#4a321e'],
      ['hips', ['0.02Hw', '0.08H', '0.025Hw'], 'hips', ['-0.12Hw', '-0.04H', '0.02Hw'], '#1e1b18'],
      ['hips', ['0.018Hw', '0.02H', '0.02Hw'], 'hips', ['-0.12Hw', '0.045H', '0.02Hw'], '#c09848'],
    ] },
    blacksmith: { legacy: 'blacksmith', boxes: [
      ['hips', ['0.018Hw', '0.085H', '0.022Hw'], 'hips', ['0.13Hw', '-0.05H', 0], '#784824'],
      ['hips', ['0.03Hw', '0.028H', '0.048Hw'], 'hips', ['0.135Hw', '-0.01H', 0], '#5a626c'],
    ] },
    merchant: { legacy: 'merchant', boxes: [
      ['hips', ['0.055Hw', '0.065H', '0.07Hw'], 'hips', ['0.13Hw', '-0.04H', 0], '#6e462a'],
      ['hips', ['0.02Hw', '0.025H', '0.074Hw'], 'hips', ['0.13Hw', '-0.03H', 0], '#d4af37'],
    ] },
    soldier: { legacy: 'soldier', boxes: [
      ['hips', ['0.118Hw', '0.026H', '0.076Hw'], 'hips', [0, '0.016H', 0], '#282c1e'],
      ['hips', ['0.024Hw', '0.042H', '0.035Hw'], 'hips', ['0.132Hw', '-0.015H', 0], '#5a6448'],
    ] },
    heavy: { legacy: 'heavy', boxes: [
      ['hips', ['0.132Hw', '0.048H', '0.084Hw'], 'hips', [0, '0.012H', 0], '#22262c'],
      ['hips', ['0.032Hw', '0.035H', '0.092Hw'], 'hips', [0, '0.012H', 0], '#8a929e'],
    ] },
  },
  bottom: {
    wizard: { legacy: 'wizard', boxes: [
      ['hips', ['0.118Hw', '0.11H', '0.076Hw'], 'hips', [0, '-0.06H', 0], 'shirt'],
      ['hips', ['0.128Hw', '0.09H', '0.084Hw'], 'hips', [0, '-0.18H', 0], 'shirt'],
      ['hips', ['0.132Hw', '0.02H', '0.086Hw'], 'hips', [0, '-0.28H', 0], '#c89d38'],
    ] },
    cleric: { legacy: 'cleric', boxes: [
      ['hips', ['0.116Hw', '0.12H', '0.072Hw'], 'hips', [0, '-0.07H', 0], 'shirt'],
      ['hips', ['0.035Hw', '0.135H', '0.076Hw'], 'hips', [0, '-0.09H', 0], '#d4af37'],
      ['hips', ['0.12Hw', '0.02H', '0.074Hw'], 'hips', [0, '-0.19H', 0], '#d4af37'],
    ] },
    blacksmith: { legacy: 'blacksmith', boxes: [
      ['hips', ['0.115Hw', '0.13H', '0.078Hw'], 'hips', [0, '-0.09H', '0.015H'], '#5c381e'],
    ] },
    goblin: { legacy: 'goblin', boxes: [
      ['hips', ['0.115Hw', '0.09H', '0.072Hw'], 'hips', [0, '-0.06H', 0], '#3c2818'],
    ] },
    guard: { legacy: 'guard', boxes: [
      ['hips', ['0.12Hw', '0.075H', '0.076Hw'], 'hips', [0, '-0.04H', 0], '#6a7888'],
      ['hips', ['0.124Hw', '0.02H', '0.078Hw'], 'hips', [0, '0.01H', 0], '#d4af37'],
    ] },
    skeleton: { legacy: 'skeleton', boxes: [
      ['hips', ['0.095Hw', '0.035H', '0.055Hw'], 'hips', [0, '0.01H', 0], '#dfd8c8'],
      ['hips', ['0.109Hw', '0.12H', '0.069Hw'], 'hips', [0, '-0.08H', 0], '#484036'],
    ] },
  },
  boots: {
    guard: { legacy: 'guard', boxes: [
      ['lowerLeg.L', ['0.046Hw', '0.08H', '0.048Hw'], 'mid:lowerLeg.L,foot.L', [0, 0, 0], '#7a8898'],
      ['lowerLeg.R', ['0.046Hw', '0.08H', '0.048Hw'], 'mid:lowerLeg.R,foot.R', [0, 0, 0], '#7a8898'],
    ] },
    soldier: { legacy: 'soldier', boxes: [
      ['lowerLeg.L', ['0.046Hw', '0.036H', '0.022Hw'], 'lowerLeg.L', [0, '-0.02H', '0.048Hw'], '#2c3022'],
      ['lowerLeg.R', ['0.046Hw', '0.036H', '0.022Hw'], 'lowerLeg.R', [0, '-0.02H', '0.048Hw'], '#2c3022'],
    ] },
    scout: { legacy: 'scout', boxes: [
      ['lowerLeg.L', ['0.045Hw', '0.038H', '0.046Hw'], 'foot.L', [0, '0.018H', 0], '#dedede'],
      ['lowerLeg.R', ['0.045Hw', '0.038H', '0.046Hw'], 'foot.R', [0, '0.018H', 0], '#dedede'],
    ] },
    heavy: { legacy: 'heavy', boxes: [
      ['foot.L', ['0.046Hw', '0.36ank', '0.042H'], 'ground:foot.L', [0, '0.52ank', '0.05H'], '#1e2228'],
      ['foot.R', ['0.046Hw', '0.36ank', '0.042H'], 'ground:foot.R', [0, '0.52ank', '0.05H'], '#1e2228'],
    ] },
    cyborg: { legacy: 'cyborg', boxes: [
      ['lowerLeg.R', ['0.048Hw', '0.072H', '0.048Hw'], 'mid:lowerLeg.R,foot.R', [0, 0, 0], '#525c68'],
    ] },
  },
  back: {
    scout: { legacy: 'scout', boxes: [
      ['hips', ['0.072Hw', '0.048H', '0.038Hw'], 'hips', [0, '0.01H', '-0.085Hw'], '#a45228'],
      ['hips', ['0.02Hw', '0.02H', '0.042Hw'], 'hips', [0, '0.01H', '-0.088Hw'], '#d4af37'],
    ] },
    cyborg: { legacy: 'cyborg', boxes: [
      ['spine', ['0.025Hw', '0.072H', '0.025Hw'], 'mid:spine,chest', [0, 0, '-0.075Hw'], '#1e242c'],
      ['chest', ['0.022Hw', '0.075H', '0.025Hw'], 'chest', [0, '0.06H', '-0.082Hw'], '#1e242c'],
      ['chest', ['0.014Hw', '0.055H', '0.014Hw'], 'chest', [0, '0.06H', '-0.096Hw'], '#00e5ff'],
    ] },
  },
};

// ------------------------------------------------------------------ new parts
// Base body, for reference (H = 1, build 1): head half size hs = 0.062, head
// box [hs, 1.08hs, hs] at hc; hair cap [1.07hs, 0.32hs, 1.07hs] at hc + [0,
// 0.86hs, -0.02hs]; eyes reach z = 1.06hs, the nose 1.16hs. Chest box
// [0.12Hw, 0.07H, 0.068Hw] at chest + [0, 0.06H, 0]; spine [0.1Hw, 0.06H,
// 0.06Hw] mid-way spine->chest; hips [0.105Hw, 0.045H, 0.065Hw] at hips + [0,
// 0.01H, 0]; hand [0.026Hw, 0.04H, 0.03Hw] at hand + [0, -0.04H, 0]; foot
// [0.042Hw, ank/2, 0.075H] with its sole on y = 0.
const NEW = {
  hat: {
    // peasant and paladin: written as costume code by another session on
    // 2026-10-05 (never committed), converted to parts here.
    cowl: { boxes: [
      ['head', ['1.09hs', '0.38hs', '1.09hs'], 'hc', [0, '0.72hs', '-0.06hs'], '#8c7658'],
    ] },
    paladin: { hidesHair: true, boxes: [
      ['head', ['1.12hs', '1.15hs', '1.12hs'], 'hc', [0, 0, 0], '#7e8794'],
      ['head', ['0.16hs', '0.65hs', '0.04hs'], 'hc', [0, '0.08hs', '1.14hs'], '#d4a838'],
      ['head', ['0.68hs', '0.14hs', '0.06hs'], 'hc', [0, '0.15hs', '1.17hs'], '#d4a838'],
    ] },
    cap: { boxes: [
      ['head', ['1.13hs', '0.3hs', '1.13hs'], 'hc', [0, '0.95hs', 0], 'outfit'],
      ['head', ['0.9hs', '0.05hs', '0.55hs'], 'hc', [0, '0.72hs', '1.45hs'], 'outfit'],
    ] },
    strawhat: { boxes: [
      ['head', ['1.9hs', '0.06hs', '1.9hs'], 'hc', [0, '0.95hs', 0], '#d8b860'],
      ['head', ['1.12hs', '0.42hs', '1.12hs'], 'hc', [0, '1.3hs', 0], '#d8b860'],
      ['head', ['1.14hs', '0.08hs', '1.14hs'], 'hc', [0, '1.06hs', 0], 'accent'],
    ] },
    tophat: { boxes: [
      ['head', ['1.5hs', '0.05hs', '1.5hs'], 'hc', [0, '1.02hs', 0], '#1e1c22'],
      ['head', ['0.95hs', '1.0hs', '0.95hs'], 'hc', [0, '2.0hs', 0], '#1e1c22'],
      ['head', ['0.97hs', '0.12hs', '0.97hs'], 'hc', [0, '1.2hs', 0], 'accent'],
    ] },
    crown: { boxes: [
      ['head', ['1.13hs', '0.25hs', '1.13hs'], 'hc', [0, '1.2hs', 0], '#e8c040'],
      ['head', ['0.18hs', '0.2hs', '0.18hs'], 'hc', ['0.85hs', '1.62hs', '0.85hs'], '#e8c040'],
      ['head', ['0.18hs', '0.2hs', '0.18hs'], 'hc', ['-0.85hs', '1.62hs', '0.85hs'], '#e8c040'],
      ['head', ['0.18hs', '0.2hs', '0.18hs'], 'hc', ['0.85hs', '1.62hs', '-0.85hs'], '#e8c040'],
      ['head', ['0.18hs', '0.2hs', '0.18hs'], 'hc', ['-0.85hs', '1.62hs', '-0.85hs'], '#e8c040'],
      ['head', ['0.16hs', '0.13hs', '0.04hs'], 'hc', [0, '1.2hs', '1.165hs'], '#c8203a'],
    ] },
    viking: { hidesHair: true, boxes: [
      ['head', ['1.15hs', '0.55hs', '1.15hs'], 'hc', [0, '0.75hs', 0], 'metal'],
      ['head', ['1.2hs', '0.08hs', '1.2hs'], 'hc', [0, '0.32hs', 0], 'leather'],
      ['head', ['0.12hs', '0.5hs', '0.05hs'], 'hc', [0, '0.1hs', '1.17hs'], 'metal'],
      ['head', ['0.16hs', '0.55hs', '0.16hs'], 'hc', ['1.35hs', '1.2hs', 0], '#efe6d0', [0, 0, -32]],
      ['head', ['0.16hs', '0.55hs', '0.16hs'], 'hc', ['-1.35hs', '1.2hs', 0], '#efe6d0', [0, 0, 32]],
    ] },
    beanie: { boxes: [
      ['head', ['1.12hs', '0.5hs', '1.12hs'], 'hc', [0, '0.82hs', '-0.03hs'], 'outfit'],
      ['head', ['1.14hs', '0.12hs', '1.14hs'], 'hc', [0, '0.4hs', '-0.03hs'], 'trim'],
      ['head', ['0.26hs', '0.24hs', '0.26hs'], 'hc', [0, '1.5hs', '-0.03hs'], 'trim'],
    ] },
    chef: { boxes: [
      ['head', ['1.13hs', '0.25hs', '1.13hs'], 'hc', [0, '1.0hs', 0], '#f4f4ee'],
      ['head', ['1.3hs', '0.55hs', '1.3hs'], 'hc', [0, '1.78hs', 0], '#fbfbf6'],
    ] },
    bandana: { boxes: [
      ['head', ['1.13hs', '0.22hs', '1.13hs'], 'hc', [0, '0.8hs', 0], 'accent'],
      ['head', ['0.28hs', '0.2hs', '0.3hs'], 'hc', [0, '0.72hs', '-1.33hs'], 'accent'],
    ] },
    cowboy: { boxes: [
      ['head', ['1.8hs', '0.05hs', '1.6hs'], 'hc', [0, '1.02hs', 0], 'leather'],
      ['head', ['1.04hs', '0.44hs', '1.04hs'], 'hc', [0, '1.4hs', 0], 'leather'],
      ['head', ['1.02hs', '0.09hs', '1.02hs'], 'hc', [0, '1.12hs', 0], '#2a1e16'],
    ] },
    hardhat: { hidesHair: true, boxes: [
      ['head', ['1.15hs', '0.45hs', '1.2hs'], 'hc', [0, '1.05hs', 0], '#f0c020'],
      ['head', ['1.3hs', '0.05hs', '1.42hs'], 'hc', [0, '0.66hs', '0.1hs'], '#f0c020'],
    ] },
    flowers: { boxes: [
      ['head', ['1.13hs', '0.08hs', '1.13hs'], 'hc', [0, '0.92hs', 0], '#4a8a3a'],
      ['head', ['0.14hs', '0.14hs', '0.05hs'], 'hc', ['0.45hs', '0.95hs', '1.16hs'], '#f06a8a'],
      ['head', ['0.14hs', '0.14hs', '0.05hs'], 'hc', ['-0.45hs', '0.95hs', '1.16hs'], '#f0d040'],
      ['head', ['0.14hs', '0.14hs', '0.05hs'], 'hc', [0, '0.97hs', '1.165hs'], '#f4f4ee'],
    ] },
    halo: { boxes: [
      ['head', ['0.8hs', '0.05hs', '0.8hs'], 'hc', [0, '2.0hs', 0], '#ffe680'],
    ] },
    hood: { hidesHair: true, boxes: [
      ['head', ['1.16hs', '0.35hs', '1.16hs'], 'hc', [0, '0.92hs', '-0.04hs'], 'outfit'],
      ['head', ['1.13hs', '1.0hs', '0.24hs'], 'hc', [0, '0.05hs', '-0.94hs'], 'outfit'],
      ['head', ['0.17hs', '0.95hs', '1.1hs'], 'hc', ['1.09hs', '0.05hs', '-0.02hs'], 'outfit'],
      ['head', ['0.17hs', '0.95hs', '1.1hs'], 'hc', ['-1.09hs', '0.05hs', '-0.02hs'], 'outfit'],
    ] },
    knight: { hidesHair: true, boxes: [
      ['head', ['1.17hs', '1.12hs', '1.17hs'], 'hc', [0, '0.12hs', 0], 'metal'],
      ['head', ['0.75hs', '0.07hs', '0.06hs'], 'hc', [0, '0.18hs', '1.2hs'], '#14181c'],
      ['head', ['0.06hs', '0.6hs', '0.04hs'], 'hc', [0, '-0.25hs', '1.19hs'], '#14181c'],
      ['head', ['0.14hs', '0.5hs', '0.93hs'], 'hc', [0, '1.55hs', '-0.1hs'], 'accent'],
    ] },
  },
  face: {
    glasses: { boxes: [
      ['head', ['0.2hs', '0.15hs', '0.02hs'], 'hc', ['0.38hs', '0.1hs', '1.11hs'], '#20242a'],
      ['head', ['0.2hs', '0.15hs', '0.02hs'], 'hc', ['-0.38hs', '0.1hs', '1.11hs'], '#20242a'],
      ['head', ['0.2hs', '0.03hs', '0.015hs'], 'hc', [0, '0.15hs', '1.11hs'], '#20242a'],
      ['head', ['0.02hs', '0.03hs', '0.55hs'], 'hc', ['1.03hs', '0.12hs', '0.56hs'], '#20242a'],
      ['head', ['0.02hs', '0.03hs', '0.55hs'], 'hc', ['-1.03hs', '0.12hs', '0.56hs'], '#20242a'],
    ] },
    eyepatch: { boxes: [
      ['head', ['0.22hs', '0.2hs', '0.03hs'], 'hc', ['0.38hs', '0.1hs', '1.1hs'], '#141414'],
      ['head', ['1.04hs', '0.04hs', '1.04hs'], 'hc', [0, '0.35hs', 0], '#141414'],
    ] },
    mask: { boxes: [
      ['head', ['1.03hs', '0.32hs', '1.03hs'], 'hc', [0, '-0.46hs', 0], 'outfit'],
    ] },
    goggles: { boxes: [
      ['head', ['1.05hs', '0.12hs', '1.05hs'], 'hc', [0, '0.13hs', 0], 'leather'],
      ['head', ['0.24hs', '0.2hs', '0.08hs'], 'hc', ['0.4hs', '0.12hs', '1.1hs'], 'metal'],
      ['head', ['0.24hs', '0.2hs', '0.08hs'], 'hc', ['-0.4hs', '0.12hs', '1.1hs'], 'metal'],
    ] },
    blush: { boxes: [
      ['head', ['0.16hs', '0.08hs', '0.02hs'], 'hc', ['0.6hs', '-0.2hs', '1.015hs'], '#e88a8a'],
      ['head', ['0.16hs', '0.08hs', '0.02hs'], 'hc', ['-0.6hs', '-0.2hs', '1.015hs'], '#e88a8a'],
    ] },
    warpaint: { boxes: [
      ['head', ['0.95hs', '0.07hs', '0.02hs'], 'hc', [0, '-0.12hs', '1.012hs'], '#b8282a'],
    ] },
  },
  beard: {
    full: { boxes: [
      ['head', ['0.85hs', '0.45hs', '0.2hs'], 'hc', [0, '-0.62hs', '0.98hs'], 'hair'],
      ['head', ['0.15hs', '0.5hs', '0.5hs'], 'hc', ['0.95hs', '-0.2hs', '0.55hs'], 'hair'],
      ['head', ['0.15hs', '0.5hs', '0.5hs'], 'hc', ['-0.95hs', '-0.2hs', '0.55hs'], 'hair'],
    ] },
    goatee: { boxes: [
      ['head', ['0.25hs', '0.3hs', '0.12hs'], 'hc', [0, '-0.8hs', '1.03hs'], 'hair'],
    ] },
    moustache: { boxes: [
      ['head', ['0.5hs', '0.1hs', '0.08hs'], 'hc', [0, '-0.43hs', '1.1hs'], 'hair'],
    ] },
    stubble: { boxes: [
      ['head', ['0.98hs', '0.4hs', '0.05hs'], 'hc', [0, '-0.6hs', '0.99hs'], 'hair'],
    ] },
    braided: { boxes: [
      ['head', ['0.7hs', '0.35hs', '0.18hs'], 'hc', [0, '-0.65hs', '0.97hs'], 'hair'],
      ['head', ['0.2hs', '0.5hs', '0.14hs'], 'hc', [0, '-1.45hs', '0.96hs'], 'hair'],
      ['head', ['0.24hs', '0.08hs', '0.16hs'], 'hc', [0, '-1.2hs', '0.965hs'], 'accent'],
    ] },
  },
  top: {
    peasant: { boxes: [
      ['neck', ['0.042H', '0.026H', '0.042H'], 'neck', [0, '0.005H', 0], '#6b5438'],
      ['spine', ['0.11Hw', '0.065H', '0.074Hw'], 'mid:spine,chest', [0, 0, 0], '#7d6852'],
    ] },
    paladin: { boxes: [
      ['chest', ['0.126Hw', '0.076H', '0.076Hw'], 'chest', [0, '0.058H', 0], '#5a6470'],
      ['chest', ['0.042Hw', '0.062H', '0.082Hw'], 'chest', [0, '0.06H', 0], '#d4a838'],
    ] },
    tunic: { boxes: [
      ['chest', ['0.126Hw', '0.074H', '0.073Hw'], 'chest', [0, '0.058H', 0], 'outfit'],
      ['spine', ['0.106Hw', '0.065H', '0.066Hw'], 'mid:spine,chest', [0, 0, 0], 'outfit'],
      ['hips', ['0.112Hw', '0.07H', '0.071Hw'], 'hips', [0, '-0.022H', 0], 'outfit'],
    ] },
    vest: { boxes: [
      ['chest', ['0.124Hw', '0.068H', '0.071Hw'], 'chest', [0, '0.05H', 0], 'leather'],
      ['spine', ['0.104Hw', '0.053H', '0.064Hw'], 'mid:spine,chest', [0, '0.01H', 0], 'leather'],
      ['chest', ['0.012Hw', '0.012H', '0.004Hw'], 'chest', [0, '0.07H', '0.075Hw'], 'accent'],
      ['chest', ['0.012Hw', '0.012H', '0.004Hw'], 'chest', [0, '0.025H', '0.075Hw'], 'accent'],
      ['spine', ['0.012Hw', '0.012H', '0.004Hw'], 'mid:spine,chest', [0, '-0.02H', '0.068Hw'], 'accent'],
    ] },
    apron: { boxes: [
      ['spine', ['0.085Hw', '0.17H', '0.004Hw'], 'spine', [0, 0, '0.076Hw'], 'trim'],
      ['spine', ['0.04Hw', '0.025H', '0.003Hw'], 'spine', [0, '-0.06H', '0.0835Hw'], 'outfit'],
      ['chest', ['0.012Hw', '0.06H', '0.071Hw'], 'chest', ['0.06Hw', '0.09H', 0], 'trim'],
      ['chest', ['0.012Hw', '0.06H', '0.071Hw'], 'chest', ['-0.06Hw', '0.09H', 0], 'trim'],
    ] },
    robe: { boxes: [
      ['chest', ['0.13Hw', '0.075H', '0.076Hw'], 'chest', [0, '0.056H', 0], 'outfit'],
      ['spine', ['0.112Hw', '0.068H', '0.07Hw'], 'mid:spine,chest', [0, 0, 0], 'outfit'],
      ['chest', ['0.026Hw', '0.078H', '0.079Hw'], 'chest', [0, '0.05H', 0], 'trim'],
      ['spine', ['0.116Hw', '0.016H', '0.073Hw'], 'spine', [0, '-0.01H', 0], 'accent'],
    ] },
    plate: { boxes: [
      ['chest', ['0.132Hw', '0.078H', '0.08Hw'], 'chest', [0, '0.057H', 0], 'metal'],
      ['spine', ['0.112Hw', '0.064H', '0.072Hw'], 'mid:spine,chest', [0, 0, 0], 'metal'],
      ['neck', ['0.045H', '0.02H', '0.045H'], 'neck', [0, 0, 0], 'metal'],
      ['chest', ['0.012Hw', '0.07H', '0.004Hw'], 'chest', [0, '0.058H', '0.084Hw'], 'trim'],
    ] },
    chainmail: { boxes: [
      ['chest', ['0.127Hw', '0.075H', '0.074Hw'], 'chest', [0, '0.059H', 0], '#8a909a'],
      ['spine', ['0.107Hw', '0.066H', '0.067Hw'], 'mid:spine,chest', [0, 0, 0], '#8a909a'],
      ['hips', ['0.113Hw', '0.06H', '0.073Hw'], 'hips', [0, '-0.03H', 0], '#8a909a'],
    ] },
    coat: { boxes: [
      ['chest', ['0.13Hw', '0.076H', '0.077Hw'], 'chest', [0, '0.057H', 0], 'outfit'],
      ['spine', ['0.111Hw', '0.067H', '0.071Hw'], 'mid:spine,chest', [0, 0, 0], 'outfit'],
      ['hips', ['0.118Hw', '0.15H', '0.075Hw'], 'hips', [0, '-0.1H', 0], 'outfit'],
      ['chest', ['0.025Hw', '0.06H', '0.004Hw'], 'chest', ['0.045Hw', '0.07H', '0.081Hw'], 'trim'],
      ['chest', ['0.025Hw', '0.06H', '0.004Hw'], 'chest', ['-0.045Hw', '0.07H', '0.081Hw'], 'trim'],
    ] },
    jacket: { boxes: [
      ['chest', ['0.128Hw', '0.073H', '0.075Hw'], 'chest', [0, '0.059H', 0], 'outfit'],
      ['spine', ['0.108Hw', '0.064H', '0.0705Hw'], 'mid:spine,chest', [0, '0.003H', 0], 'outfit'],
      ['chest', ['0.13Hw', '0.008H', '0.077Hw'], 'chest', [0, '0.04H', 0], 'accent'],
      ['chest', ['0.006Hw', '0.07H', '0.003Hw'], 'chest', [0, '0.058H', '0.0775Hw'], 'metal'],
    ] },
    spacesuit: { boxes: [
      ['chest', ['0.136Hw', '0.08H', '0.082Hw'], 'chest', [0, '0.055H', 0], '#e8ecf0'],
      ['spine', ['0.116Hw', '0.07H', '0.076Hw'], 'mid:spine,chest', [0, 0, 0], '#e8ecf0'],
      ['neck', ['0.06H', '0.024H', '0.06H'], 'neck', [0, '0.002H', 0], 'metal'],
      ['chest', ['0.05Hw', '0.03H', '0.004Hw'], 'chest', [0, '0.05H', '0.086Hw'], 'accent'],
    ] },
    shawl: { boxes: [
      ['chest', ['0.135Hw', '0.035H', '0.078Hw'], 'chest', [0, '0.097H', 0], 'outfit'],
      ['chest', ['0.03Hw', '0.06H', '0.004Hw'], 'chest', [0, '0.04H', '0.072Hw'], 'outfit'],
    ] },
  },
  arms: {
    paladin: { boxes: [
      ['upperArm.S', ['0.052Hw', '0.052H', '0.058Hw'], 'upperArm.S', ['0.024Hw', '0.02H', 0], '#687280', null, SY],
      ['upperArm.S', ['0.056Hw', '0.016H', '0.062Hw'], 'upperArm.S', ['0.024Hw', '0.045H', 0], '#d4a838', null, SY],
    ] },
    gloves: { boxes: [
      ['hand.S', ['0.029Hw', '0.045H', '0.033Hw'], 'hand.S', [0, '-0.04H', 0], 'leather', null, SY],
    ] },
    bracers: { boxes: [
      ['lowerArm.S', ['0.034Hw', '0.05H', '0.036Hw'], 'mid:lowerArm.S,hand.S', [0, 0, 0], 'leather', null, SY],
    ] },
    pauldrons: { boxes: [
      ['upperArm.S', ['0.05Hw', '0.03H', '0.053Hw'], 'upperArm.S', ['0.012Hw', '0.005H', 0], 'metal', null, SY],
      ['lowerArm.S', ['0.035Hw', '0.055H', '0.037Hw'], 'mid:lowerArm.S,hand.S', [0, 0, 0], 'metal', null, SY],
    ] },
    sleeves: { boxes: [
      ['lowerArm.S', ['0.033Hw', '0.05H', '0.035Hw'], 'lowerArm.S', [0, '-0.045H', 0], 'outfit', null, SY],
    ] },
    wristbands: { boxes: [
      ['lowerArm.S', ['0.033Hw', '0.012H', '0.035Hw'], 'hand.S', [0, '0.008H', 0], 'accent', null, SY],
    ] },
  },
  belt: {
    satchel: { boxes: [
      ['hips', ['0.035Hw', '0.04H', '0.025Hw'], 'hips', ['0.088Hw', '0.01H', '0.042Hw'], '#4a3220'],
    ] },
    belt: { boxes: [
      ['hips', ['0.108Hw', '0.014H', '0.068Hw'], 'hips', [0, '0.035H', 0], 'leather'],
      ['hips', ['0.018Hw', '0.012H', '0.004Hw'], 'hips', [0, '0.035H', '0.0725Hw'], 'metal'],
    ] },
    sash: { boxes: [
      ['hips', ['0.11Hw', '0.025H', '0.07Hw'], 'hips', [0, '0.04H', 0], 'accent'],
      ['hips', ['0.025Hw', '0.05H', '0.004Hw'], 'hips', ['0.06Hw', '-0.02H', '0.0745Hw'], 'accent'],
    ] },
    pouch: { boxes: [
      ['hips', ['0.108Hw', '0.014H', '0.068Hw'], 'hips', [0, '0.035H', 0], 'leather'],
      ['hips', ['0.03Hw', '0.035H', '0.035Hw'], 'hips', ['0.115Hw', '0.002H', '0.01Hw'], 'leather'],
      ['hips', ['0.012Hw', '0.01H', '0.004Hw'], 'hips', ['0.115Hw', '0.02H', '0.0465Hw'], 'accent'],
    ] },
    sword: { boxes: [
      ['hips', ['0.108Hw', '0.014H', '0.068Hw'], 'hips', [0, '0.035H', 0], 'leather'],
      ['hips', ['0.0153Hw', '0.15H', '0.022Hw'], 'hips', ['0.1253Hw', '-0.11H', '0.03Hw'], 'leather', [22, 0, 0]],
      ['hips', ['0.035Hw', '0.008H', '0.012Hw'], 'hips', ['0.125Hw', '0.035H', '-0.03Hw'], 'metal', [22, 0, 0]],
      ['hips', ['0.011Hw', '0.035H', '0.011Hw'], 'hips', ['0.125Hw', '0.07H', '-0.045Hw'], 'wood', [22, 0, 0]],
    ] },
    tools: { boxes: [
      ['hips', ['0.108Hw', '0.014H', '0.068Hw'], 'hips', [0, '0.035H', 0], 'leather'],
      ['hips', ['0.025Hw', '0.03H', '0.012Hw'], 'hips', ['-0.05Hw', '0.01H', '0.078Hw'], 'leather'],
      ['hips', ['0.025Hw', '0.03H', '0.012Hw'], 'hips', ['0.05Hw', '0.01H', '0.079Hw'], 'leather'],
      ['hips', ['0.008Hw', '0.03H', '0.008Hw'], 'hips', ['0.05Hw', '0.05H', '0.08Hw'], 'metal'],
    ] },
  },
  bottom: {
    peasant: { boxes: [
      ['hips', ['0.114Hw', '0.048H', '0.078Hw'], 'hips', [0, '0.01H', 0], '#5a4836'],
    ] },
    paladin: { boxes: [
      ['upperLeg.S', ['0.054Hw', '0.062H', '0.056Hw'], 'upperLeg.S', ['0.01Hw', '0.01H', 0], '#606a76', null, SY],
      ['hips', ['0.118Hw', '0.048H', '0.075Hw'], 'hips', [0, '0.008H', 0], '#464e58'],
    ] },
    skirt: { boxes: [
      ['hips', ['0.115Hw', '0.13H', '0.075Hw'], 'hips', [0, '-0.07H', 0], 'outfit'],
    ] },
    dress: { boxes: [
      ['hips', ['0.118Hw', '0.1H', '0.076Hw'], 'hips', [0, '-0.04H', 0], 'outfit'],
      ['hips', ['0.128Hw', '0.13H', '0.084Hw'], 'hips', [0, '-0.24H', 0], 'outfit'],
      ['hips', ['0.131Hw', '0.018H', '0.087Hw'], 'hips', [0, '-0.36H', 0], 'trim'],
    ] },
    kilt: { boxes: [
      ['hips', ['0.113Hw', '0.1H', '0.072Hw'], 'hips', [0, '-0.07H', 0], 'accent'],
      ['hips', ['0.03Hw', '0.035H', '0.005Hw'], 'hips', [0, '-0.03H', '0.077Hw'], 'leather'],
    ] },
    shorts: { boxes: [
      ['upperLeg.S', ['0.051Hw', '0.07H', '0.053Hw'], 'upperLeg.S', [0, '-0.06H', 0], 'outfit', null, SY],
      ['hips', ['0.108Hw', '0.053H', '0.068Hw'], 'hips', [0, '0.005H', 0], 'outfit'],
    ] },
    breeches: { boxes: [
      ['upperLeg.S', ['0.053Hw', '0.115H', '0.055Hw'], 'mid:upperLeg.S,lowerLeg.S', [0, 0, 0], 'outfit', null, SY],
      ['lowerLeg.S', ['0.043Hw', '0.018H', '0.045Hw'], 'lowerLeg.S', [0, '-0.02H', 0], 'trim', null, SY],
    ] },
    loincloth: { boxes: [
      ['hips', ['0.108Hw', '0.012H', '0.068Hw'], 'hips', [0, '0.03H', 0], 'leather'],
      ['hips', ['0.05Hw', '0.08H', '0.005Hw'], 'hips', [0, '-0.06H', '0.074Hw'], 'leather'],
      ['hips', ['0.05Hw', '0.08H', '0.005Hw'], 'hips', [0, '-0.06H', '-0.0745Hw'], 'leather'],
    ] },
    legplates: { boxes: [
      ['upperLeg.S', ['0.054Hw', '0.1H', '0.056Hw'], 'mid:upperLeg.S,lowerLeg.S', [0, '0.01H', 0], 'metal', null, SY],
      ['lowerLeg.S', ['0.03Hw', '0.022H', '0.012Hw'], 'lowerLeg.S', [0, 0, '0.05Hw'], 'trim', null, SY],
    ] },
  },
  boots: {
    wraps: { boxes: [
      ['lowerLeg.S', ['0.044Hw', '0.045H', '0.046Hw'], 'foot.S', [0, '0.06H', 0], '#483828', null, SY],
    ] },
    greaves: { boxes: [
      ['lowerLeg.S', ['0.046Hw', '0.075H', '0.048Hw'], 'mid:lowerLeg.S,foot.S', [0, 0, 0], '#58626e', null, SY],
    ] },
    boots: { boxes: [
      ['lowerLeg.S', ['0.044Hw', '0.06H', '0.046Hw'], 'ground:foot.S', [0, '0.07H', 0], 'leather', null, SY],
      ['foot.S', ['0.045Hw', '0.022H', '0.078H'], 'ground:foot.S', [0, '0.0235H', '0.0335H'], 'leather', null, SY],
    ] },
    sandals: { boxes: [
      ['foot.S', ['0.0435Hw', '0.004H', '0.012H'], 'ground:foot.S', [0, '0.036H', '0.06H'], 'leather', null, SY],
      ['foot.S', ['0.0437Hw', '0.004H', '0.01H'], 'ground:foot.S', [0, '0.036H', '0.01H'], 'leather', null, SY],
    ] },
    clogs: { boxes: [
      ['foot.S', ['0.046Hw', '0.028H', '0.082H'], 'ground:foot.S', [0, '0.0295H', '0.034H'], 'wood', null, SY],
    ] },
  },
  back: {
    cape: { boxes: [
      ['chest', ['0.115Hw', '0.195H', '0.006Hw'], 'chest', [0, '-0.06H', '-0.078Hw'], 'outfit'],
      ['chest', ['0.134Hw', '0.012H', '0.081Hw'], 'chest', [0, '0.128H', 0], 'accent'],
    ] },
    backpack: { boxes: [
      ['chest', ['0.08Hw', '0.09H', '0.035Hw'], 'chest', [0, '0.02H', '-0.106Hw'], 'leather'],
      ['chest', ['0.082Hw', '0.03H', '0.037Hw'], 'chest', [0, '0.09H', '-0.106Hw'], 'outfit'],
      ['chest', ['0.1Hw', '0.022H', '0.022Hw'], 'chest', [0, '-0.09H', '-0.1Hw'], 'trim'],
    ] },
    quiver: { boxes: [
      ['chest', ['0.03Hw', '0.13H', '0.03Hw'], 'chest', ['0.05Hw', '0.03H', '-0.1Hw'], 'leather', [0, 0, -20]],
      ['chest', ['0.022Hw', '0.03H', '0.022Hw'], 'chest', ['0.1Hw', '0.16H', '-0.1Hw'], '#e8e0d0', [0, 0, -20]],
    ] },
    wings: { boxes: [
      ['chest', ['0.16Hw', '0.13H', '0.01Hw'], 'chest', ['0.13Hw', '0.08H', '-0.1Hw'], '#f4f4ee', [0, -25, 15]],
      ['chest', ['0.16Hw', '0.13H', '0.01Hw'], 'chest', ['-0.13Hw', '0.08H', '-0.1Hw'], '#f4f4ee', [0, 25, -15]],
    ] },
    shield: { boxes: [
      ['chest', ['0.1Hw', '0.12H', '0.012Hw'], 'chest', [0, '0.02H', '-0.085Hw'], 'wood'],
      ['chest', ['0.03Hw', '0.03H', '0.008Hw'], 'chest', [0, '0.02H', '-0.104Hw'], 'metal'],
    ] },
    greatsword: { boxes: [
      ['chest', ['0.012Hw', '0.25H', '0.0063Hw'], 'chest', [0, '0.02H', '-0.0807Hw'], 'metal', [0, 0, 35]],
      ['chest', ['0.05Hw', '0.008H', '0.01Hw'], 'chest', ['-0.13Hw', '0.2H', '-0.081Hw'], 'accent', [0, 0, 35]],
      ['chest', ['0.012Hw', '0.05H', '0.012Hw'], 'chest', ['-0.165Hw', '0.25H', '-0.0815Hw'], 'leather', [0, 0, 35]],
    ] },
  },
  // Held items, drawn in either hand. Arms hang at rest, so a tool points
  // FORWARD from the fist (+Z) and a pole stands upright through it.
  held: {
    sword: { boxes: [
      ['hand.S', ['0.012H', '0.012H', '0.03H'], 'hand.S', [0, '-0.045H', '0.005H'], 'leather'],
      ['hand.S', ['0.04H', '0.008H', '0.008H'], 'hand.S', [0, '-0.045H', '0.0437H'], 'accent'],
      ['hand.S', ['0.006H', '0.018H', '0.2H'], 'hand.S', [0, '-0.045H', '0.25H'], 'metal'],
    ] },
    axe: { boxes: [
      ['hand.S', ['0.01H', '0.01H', '0.17H'], 'hand.S', [0, '-0.045H', '0.12H'], 'wood'],
      ['hand.S', ['0.006H', '0.055H', '0.04H'], 'hand.S', [0, '-0.03H', '0.26H'], 'metal'],
    ] },
    hammer: { boxes: [
      ['hand.S', ['0.01H', '0.01H', '0.13H'], 'hand.S', [0, '-0.045H', '0.09H'], 'wood'],
      ['hand.S', ['0.025H', '0.05H', '0.03H'], 'hand.S', [0, '-0.045H', '0.22H'], 'metal'],
    ] },
    pickaxe: { boxes: [
      ['hand.S', ['0.01H', '0.01H', '0.17H'], 'hand.S', [0, '-0.045H', '0.12H'], 'wood'],
      ['hand.S', ['0.013H', '0.1H', '0.016H'], 'hand.S', [0, '-0.045H', '0.27H'], 'metal'],
    ] },
    // Poles are anchored UNDER the hand, so they reach the ground on a dwarf
    // and an ogre alike (and still swing with the hand that holds them).
    staff: { boxes: [
      ['hand.S', ['0.012H', '0.55H', '0.012H'], 'ground:hand.S', [0, '0.565H', '0.036H'], 'wood'],
      ['hand.S', ['0.03H', '0.03H', '0.03H'], 'ground:hand.S', [0, '1.14H', '0.036H'], 'accent'],
    ] },
    spear: { boxes: [
      ['hand.S', ['0.01H', '0.62H', '0.01H'], 'ground:hand.S', [0, '0.635H', '0.036H'], 'wood'],
      ['hand.S', ['0.016H', '0.045H', '0.005H'], 'ground:hand.S', [0, '1.29H', '0.036H'], 'metal'],
    ] },
    broom: { boxes: [
      ['hand.S', ['0.01H', '0.42H', '0.01H'], 'ground:hand.S', [0, '0.5H', '0.036H'], 'wood'],
      ['hand.S', ['0.05H', '0.055H', '0.02H'], 'ground:hand.S', [0, '0.057H', '0.036H'], '#c8a858'],
    ] },
    torch: { boxes: [
      ['hand.S', ['0.012H', '0.08H', '0.012H'], 'hand.S', [0, '0.006H', '0.036H'], 'wood'],
      ['hand.S', ['0.022H', '0.035H', '0.022H'], 'hand.S', [0, '0.1113H', '0.036H'], '#ff9a20'],
    ] },
    lantern: { boxes: [
      ['hand.S', ['0.004H', '0.03H', '0.004H'], 'hand.S', [0, '-0.09H', 0], 'metal'],
      ['hand.S', ['0.04H', '0.008H', '0.04H'], 'hand.S', [0, '-0.125H', 0], 'metal'],
      ['hand.S', ['0.034H', '0.045H', '0.034H'], 'hand.S', [0, '-0.175H', 0], '#f4d070'],
      ['hand.S', ['0.038H', '0.008H', '0.038H'], 'hand.S', [0, '-0.226H', 0], 'metal'],
    ] },
    basket: { boxes: [
      ['hand.S', ['0.004H', '0.035H', '0.004H'], 'hand.S', [0, '-0.09H', 0], '#a8844a'],
      ['hand.S', ['0.06H', '0.04H', '0.045H'], 'hand.S', [0, '-0.165H', 0], '#b8945a'],
      ['hand.S', ['0.062H', '0.006H', '0.047H'], 'hand.S', [0, '-0.127H', 0], '#8a6a3a'],
    ] },
    book: { boxes: [
      ['hand.S', ['0.012H', '0.045H', '0.035H'], 'hand.S', [0, '-0.05H', '0.03H'], 'outfit'],
      ['hand.S', ['0.0125H', '0.041H', '0.03H'], 'hand.S', [0, '-0.05H', '0.036H'], '#f4ecd8'],
    ] },
    shield: { boxes: [
      ['hand.S', ['0.008H', '0.12H', '0.09H'], 'hand.S', ['0.04H', '-0.04H', '0.01H'], 'wood'],
      ['hand.S', ['0.006H', '0.03H', '0.03H'], 'hand.S', ['0.052H', '-0.04H', '0.01H'], 'metal'],
    ] },
    mug: { boxes: [
      ['hand.S', ['0.025H', '0.032H', '0.025H'], 'hand.S', [0, '-0.04H', '0.05H'], 'wood'],
      ['hand.S', ['0.022H', '0.006H', '0.022H'], 'hand.S', [0, '-0.0045H', '0.05H'], '#f4ecd8'],
    ] },
    bow: { boxes: [
      ['hand.S', ['0.008H', '0.26H', '0.008H'], 'hand.S', [0, '-0.04H', '0.0313H'], 'wood'],
      ['hand.S', ['0.002H', '0.25H', '0.002H'], 'hand.S', [0, '-0.04H', '0.07H'], '#e8e0d0'],
    ] },
    wand: { boxes: [
      ['hand.S', ['0.006H', '0.006H', '0.07H'], 'hand.S', [0, '-0.045H', '0.07H'], '#3a2a1e'],
      ['hand.S', ['0.01H', '0.01H', '0.01H'], 'hand.S', [0, '-0.045H', '0.145H'], 'accent'],
    ] },
    coins: { boxes: [
      ['hand.S', ['0.004H', '0.025H', '0.004H'], 'hand.S', [0, '-0.085H', 0], '#8a6a3a'],
      ['hand.S', ['0.032H', '0.036H', '0.032H'], 'hand.S', [0, '-0.142H', 0], '#a8844a'],
    ] },
    flower: { boxes: [
      ['hand.S', ['0.004H', '0.06H', '0.004H'], 'hand.S', [0, '0.01H', '0.036H'], '#3a7a2a'],
      ['hand.S', ['0.02H', '0.02H', '0.02H'], 'hand.S', [0, '0.08H', '0.036H'], '#f06a8a'],
    ] },
    fishingrod: { boxes: [
      ['hand.S', ['0.0072H', '0.0072H', '0.4H'], 'hand.S', [0, '0.1H', '0.3H'], 'wood', [-28, 0, 0]],
    ] },
    pitchfork: { boxes: [
      ['hand.S', ['0.01H', '0.55H', '0.01H'], 'ground:hand.S', [0, '0.565H', '0.036H'], 'wood'],
      ['hand.S', ['0.04H', '0.008H', '0.008H'], 'ground:hand.S', [0, '1.12H', '0.036H'], 'metal'],
      ['hand.S', ['0.005H', '0.045H', '0.005H'], 'ground:hand.S', ['0.034H', '1.17H', '0.036H'], 'metal'],
      ['hand.S', ['0.005H', '0.045H', '0.005H'], 'ground:hand.S', ['-0.034H', '1.17H', '0.036H'], 'metal'],
      ['hand.S', ['0.005H', '0.05H', '0.005H'], 'ground:hand.S', [0, '1.175H', '0.036H'], 'metal'],
    ] },
    blaster: { boxes: [
      ['hand.S', ['0.012H', '0.03H', '0.014H'], 'hand.S', [0, '-0.045H', 0], '#2a2e34'],
      ['hand.S', ['0.016H', '0.02H', '0.06H'], 'hand.S', [0, '-0.012H', '0.05H'], '#3a4048'],
      ['hand.S', ['0.006H', '0.006H', '0.015H'], 'hand.S', [0, '-0.006H', '0.12H'], 'accent'],
    ] },
  },
};

/** Every part, by slot. Both hands draw from the one held-item list. */
export const PARTS = {};
for (const slot of SLOTS) {
  const src = slot === 'heldR' || slot === 'heldL' ? [NEW.held] : [LEGACY[slot] || {}, NEW[slot] || {}];
  PARTS[slot] = Object.assign({}, ...src);
}
export const partKinds = (slot) => ['none', ...Object.keys(PARTS[slot] || {})];

/**
 * Outfits: a costume is a preset of parts (and, for the new ones, colours).
 * The twelve original costumes are exactly their converted parts.
 */
export const OUTFITS = {};
for (const slot of Object.keys(LEGACY)) for (const [kind, part] of Object.entries(LEGACY[slot])) (OUTFITS[part.legacy] ||= { parts: {} }).parts[slot] = kind;
Object.assign(OUTFITS, {
  peasant: { parts: { hat: 'cowl', top: 'peasant', bottom: 'peasant', belt: 'satchel', boots: 'wraps' } },
  paladin: { parts: { hat: 'paladin', top: 'paladin', arms: 'paladin', bottom: 'paladin', boots: 'greaves' } },
  villager: { parts: { top: 'tunic', belt: 'belt', boots: 'boots' }, palette: { outfit: '#7a8a5a' } },
  farmer: { parts: { hat: 'strawhat', top: 'vest', bottom: 'breeches', boots: 'boots', heldR: 'pitchfork' }, palette: { outfit: '#6a5a3a', shirt: '#d8cfb8' } },
  noble: { parts: { top: 'coat', belt: 'sash', boots: 'boots', face: 'blush' }, palette: { outfit: '#5a2a6a', accent: '#d8b040', trim: '#f0e8d8' } },
  king: { parts: { hat: 'crown', top: 'robe', back: 'cape', belt: 'sash', boots: 'boots', heldR: 'staff', beard: 'full' }, palette: { outfit: '#8a1a2a', accent: '#e8c040', trim: '#f4f0e8' } },
  knight: { parts: { hat: 'knight', top: 'plate', arms: 'pauldrons', bottom: 'legplates', boots: 'boots', heldR: 'sword', heldL: 'shield' }, palette: { accent: '#c8302a' } },
  monk: { parts: { hat: 'hood', top: 'robe', bottom: 'dress', boots: 'sandals' }, palette: { outfit: '#7a5a3a', trim: '#6a4a2e', accent: '#4a3220' } },
  innkeeper: { parts: { top: 'apron', arms: 'sleeves', belt: 'belt', heldR: 'mug', beard: 'moustache' }, palette: { outfit: '#8a3a2a', trim: '#f0e8d8' } },
  bandit: { parts: { hat: 'bandana', face: 'mask', top: 'vest', belt: 'sword', boots: 'boots' }, palette: { outfit: '#2a2a2e', accent: '#8a2a2a' } },
  chef: { parts: { hat: 'chef', top: 'apron', arms: 'sleeves', heldR: 'mug' }, palette: { outfit: '#f4f4ee', trim: '#f4f4ee' } },
  miner: { parts: { hat: 'hardhat', top: 'vest', belt: 'tools', boots: 'boots', heldR: 'pickaxe', beard: 'stubble' }, palette: { outfit: '#4a5a6a' } },
  pirate: { parts: { hat: 'bandana', face: 'eyepatch', top: 'coat', belt: 'sword', boots: 'boots', beard: 'full' }, palette: { outfit: '#2a3a6a', accent: '#c8302a', trim: '#e8c040' } },
  fisher: { parts: { hat: 'beanie', top: 'jacket', boots: 'boots', heldR: 'fishingrod', beard: 'full' }, palette: { outfit: '#e8b830', accent: '#3a4a5a', trim: '#e8e0d0' } },
  hunter: { parts: { hat: 'cap', top: 'vest', back: 'quiver', boots: 'boots', heldL: 'bow', arms: 'bracers' }, palette: { outfit: '#4a6a3a' } },
  scholar: { parts: { face: 'glasses', top: 'robe', heldR: 'book', boots: 'sandals' }, palette: { outfit: '#2a3a5a', trim: '#d8c8a8', accent: '#c89d38' } },
  lamplighter: { parts: { hat: 'tophat', top: 'coat', heldR: 'lantern', boots: 'boots' }, palette: { outfit: '#2a2e3a', accent: '#c89d38' } },
  viking: { parts: { hat: 'viking', beard: 'braided', top: 'chainmail', belt: 'belt', boots: 'boots', heldR: 'axe', back: 'shield' }, palette: { accent: '#c89d38' } },
  angel: { parts: { hat: 'halo', back: 'wings', bottom: 'dress', top: 'shawl', boots: 'sandals' }, palette: { outfit: '#f4f0e8', trim: '#e8c040' } },
  bard: { parts: { hat: 'cap', top: 'tunic', bottom: 'breeches', boots: 'boots', heldR: 'flower', belt: 'pouch' }, palette: { outfit: '#a83a6a', trim: '#e8c040' } },
  astronaut: { parts: { top: 'spacesuit', arms: 'gloves', boots: 'boots', face: 'goggles' }, palette: { leather: '#e8ecf0', accent: '#2a6ad8', metal: '#b8c2ca' } },
  maid: { parts: { top: 'apron', bottom: 'dress', boots: 'clogs', heldR: 'broom' }, palette: { outfit: '#2a2a34', trim: '#f4f4ee' } },
  merchant2: { parts: { hat: 'cowboy', top: 'vest', belt: 'pouch', heldL: 'coins', boots: 'boots' }, palette: { outfit: '#2a4a3a' } },
  wizard2: { parts: { hat: 'hood', beard: 'braided', top: 'robe', bottom: 'dress', heldR: 'staff', boots: 'sandals' }, palette: { outfit: '#2a3a8a', accent: '#8ad8ff' } },
  ranger: { parts: { hat: 'hood', top: 'jacket', arms: 'bracers', back: 'quiver', heldL: 'bow', boots: 'boots', belt: 'sword' }, palette: { outfit: '#2e4a2e' } },
  guard2: { parts: { hat: 'knight', top: 'chainmail', arms: 'gloves', belt: 'belt', boots: 'boots', heldR: 'spear' }, palette: { outfit: '#2a4a8a' } },
  torchbearer: { parts: { hat: 'hood', top: 'tunic', heldR: 'torch', boots: 'boots' }, palette: { outfit: '#5a4a3a' } },
});
export const OUTFIT_KINDS = Object.keys(OUTFITS);

/** `{ slot: kind }` with only real slots and kinds kept ('none' removes a slot an outfit filled). */
export function normalizeParts(p) {
  const out = {};
  if (!p || typeof p !== 'object') return out;
  for (const slot of SLOTS) if (typeof p[slot] === 'string' && (p[slot] === 'none' || PARTS[slot][p[slot]])) out[slot] = p[slot];
  return out;
}

/** What is actually worn: the costume's parts, then the explicit ones over them. */
export function wornParts(costume, parts) {
  const base = costume && costume !== 'none' && OUTFITS[costume] ? OUTFITS[costume].parts : {};
  const w = { ...base, ...normalizeParts(parts) };
  for (const k of Object.keys(w)) if (w[k] === 'none') delete w[k];
  return w;
}

const TERM = new Map();
/** A term's value. The order of operations is the original code's (see the top). */
export function term(t, U) {
  if (typeof t === 'number') return t;
  let c = TERM.get(t);
  if (!c) {
    const m = /^(-?[0-9]*\.?[0-9]+)(Hw|H|hs|ank)$/.exec(t);
    if (!m) throw new Error(`bad part term "${t}"`);
    c = [parseFloat(m[1]), m[2]];
    TERM.set(t, c);
  }
  const [k, u] = c;
  return u === 'Hw' ? k * U.H * U.w : u === 'H' ? k * U.H : u === 'hs' ? U.hs * k : U.ank * k;
}

const mid = (a, c) => a.map((v, k) => (v + c[k]) / 2);

function anchorAt(a, U) {
  if (a === 'hc') return U.hc;
  if (a.startsWith('mid:')) { const [x, y] = a.slice(4).split(','); return mid(U.J[x], U.J[y]); }
  if (a.startsWith('ground:')) { const j = U.J[a.slice(7)]; return [j[0], 0, j[2]]; }
  const j = U.J[a];
  if (!j) throw new Error(`no joint "${a}"`);
  return j;
}

/**
 * The boxes the worn parts add, evaluated for one body:
 *   U = { H, w, hs, ank, J (joint positions by name), hc (head centre) }
 * Returns [{ bone, half, centre, colour, euler, slot, kind }] and the flags.
 *
 * Two parts can still meet face to face -- a belt and a pair of shorts both
 * sized to the hips -- and so can a part and a body that is not the one it
 * was drawn on; separateBoxes() below pushes such a box out by a fraction of
 * a millimetre before anything is drawn.
 */
export function partBoxes(costume, parts, U, palette) {
  const worn = wornParts(costume, parts);
  const out = [];
  const flags = { hidesHair: false, hidesEye: null };
  for (const slot of SLOTS) {
    const kind = worn[slot];
    if (!kind) continue;
    const part = PARTS[slot][kind];
    if (part.hidesHair) flags.hidesHair = true;
    if (part.hidesEye) flags.hidesEye = part.hidesEye;
    const sides = SIDED.has(slot) ? [slot === 'heldR' ? 'R' : 'L'] : null;
    for (const bx of part.boxes) {
      const [bone, h, at, o, col, e = null, fl = null] = bx;
      const list = fl?.sym ? ['L', 'R'] : sides || [null];
      for (const s of list) {
        const sx = s === 'R' ? -1 : 1;
        const name = (n) => (s ? n.replace(/\.S\b/g, `.${s}`) : n);
        const half = h.map((t) => term(t, U));
        const a = anchorAt(name(at), U), off = o.map((t) => term(t, U));
        if (sx < 0) off[0] = -off[0];
        const centre = [a[0] + off[0], a[1] + off[1], a[2] + off[2]];
        const colour = col[0] === '#' ? col : palette[col];
        const euler = e ? (sx < 0 ? [e[0], -e[1], -e[2]] : e.slice()) : null;
        out.push({ bone: name(bone), half, centre, colour, euler, slot, kind });
      }
    }
  }
  return { boxes: out, flags };
}

/**
 * Push worn boxes off any plane they share with another box. Two boxes whose
 * faces point the same way, lie within `tol` of one plane and overlap in area
 * fight for the same pixels; the LATER box (a worn part, never the body) is
 * grown on that axis until its face stands 0.4 mm clear, and the whole set is
 * checked again (a push can land on a third box). Rotated boxes are left
 * alone. A costume that never had such a face -- every original on the body
 * it was drawn for -- is not touched at all, so it stays bit-identical.
 *
 *   fixed: [{ half, centre }]  the body, drawn first; boxes: partBoxes().boxes
 */
export function separateBoxes(fixed, boxes, tol = 2e-4, gap = 4e-4) {
  const all = [...fixed.map((b) => ({ ...b, fixed: true })), ...boxes];
  // A box turned about ONE axis keeps the two faces across that axis square
  // to it (a scabbard tilted about X still has flat sides facing +-X); its
  // reach along the other two is its turned extent.
  const shape = (x) => {
    if (!x.euler) return { axes: [0, 1, 2], ext: x.half };
    const nz = x.euler.map((v, k) => (Math.abs(v) > 1e-9 ? k : -1)).filter((k) => k >= 0);
    if (nz.length !== 1) return { axes: [], ext: x.half };
    const r = nz[0], t = (x.euler[r] * Math.PI) / 180, c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t));
    const [a, b] = [0, 1, 2].filter((k) => k !== r), ext = x.half.slice();
    ext[a] = c * x.half[a] + s * x.half[b]; ext[b] = s * x.half[a] + c * x.half[b];
    return { axes: [r], ext };
  };
  const overlap = (A, a, B, b, k) => {
    for (const j of [0, 1, 2]) if (j !== k && Math.min(A.centre[j] + a.ext[j], B.centre[j] + b.ext[j]) - Math.max(A.centre[j] - a.ext[j], B.centre[j] - b.ext[j]) <= 1e-9) return false;
    return true;
  };
  for (let pass = 0; pass < 8; pass++) {
    let moved = false;
    for (let i = fixed.length; i < all.length; i++) {
      const B = all[i], sb = shape(B);
      if (!sb.axes.length) continue;
      for (let j = 0; j < all.length; j++) {
        if (j === i) continue;
        const A = all[j], sa = shape(A);
        for (const k of sb.axes) {
          if (!sa.axes.includes(k)) continue;
          for (const s of [1, -1]) {
            const fa = A.centre[k] + s * A.half[k], fb = B.centre[k] + s * B.half[k];
            const d = s * (fb - fa);              // > 0: B's face is outside A's
            if (Math.abs(d) >= tol || !overlap(A, sa, B, sb, k)) continue;
            B.half[k] += gap - d;
            sb.ext[k] = B.half[k];
            moved = true;
          }
        }
      }
    }
    if (!moved) break;
  }
  return boxes;
}
