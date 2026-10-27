// Characters on screen: a kit/core character geom (bones, rigid skin, clips)
// as a three.js SkinnedMesh with an AnimationMixer.
//
//   const ch = buildSkinned(geom, material);  scene.add(ch.root);
//   ch.play('walk');   each frame: ch.update(dt);   ch.setSpeed(metresPerSecond)
//
// The core module computed everything -- bone rest positions, inverse binds,
// keyframes -- so this file only translates. tools/assets.mjs holds three's
// skinned vertex positions against kit/core's own skinning at sampled times.

import * as THREE from './three.js';
import { toBufferGeometry } from './build.js';

export function clipToThree(clip) {
  const tracks = clip.tracks.map((tr) => (tr.path === 'position'
    ? new THREE.VectorKeyframeTrack(`${tr.bone}.position`, tr.times, tr.values)
    : new THREE.QuaternionKeyframeTrack(`${tr.bone}.quaternion`, tr.times, tr.values)));
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

export function buildSkinned(g, material) {
  const geo = toBufferGeometry(g);
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(g.skin.joints, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(g.skin.weights, 4));
  const bones = g.skeleton.bones.map((b) => { const bone = new THREE.Bone(); bone.name = b.name; bone.position.set(...b.pos); return bone; });
  g.skeleton.bones.forEach((b, i) => { if (b.parent >= 0) bones[b.parent].add(bones[i]); });
  const mesh = new THREE.SkinnedMesh(geo, material);
  mesh.add(bones[0]);
  mesh.bind(new THREE.Skeleton(bones));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;                  // the bind-pose bounds do not follow the animation
  const mixer = new THREE.AnimationMixer(mesh);
  const clips = new Map(g.clips.map((c) => [c.name, { core: c, three: clipToThree(c) }]));
  const actions = new Map();
  let current = null;
  const action = (name) => {
    if (!actions.has(name)) {
      const c = clips.get(name);
      if (!c) return null;
      const a = mixer.clipAction(c.three);
      if (!c.core.loop) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
      actions.set(name, a);
    }
    return actions.get(name);
  };
  return {
    root: mesh, mesh, mixer, bones,
    clips: [...clips.keys()],
    /** Cross-fade to a clip (seconds). */
    play(name, fade = 0.2) {
      const next = action(name);
      if (!next || next === current) return;
      next.reset().play();
      if (current) current.crossFadeTo(next, fade, false);
      current = next;
    },
    /**
     * Pick idle / walk / run from a ground speed and scale the clip rate so the
     * feet keep pace -- each gait clip carries the speed it was authored for.
     */
    setSpeed(v) {
      const walk = clips.get('walk')?.core, run = clips.get('run')?.core;
      const pick = v < 0.15 ? 'idle' : run && v > (walk.speed + run.speed) / 2 ? 'run' : 'walk';
      this.play(pick, 0.25);
      if (pick !== 'idle' && current) current.timeScale = Math.max(0.5, Math.min(2, v / clips.get(pick).core.speed));
      else if (current) current.timeScale = 1;
    },
    update(dt) { mixer.update(dt); },
    dispose() { mixer.stopAllAction(); geo.dispose(); },
  };
}
