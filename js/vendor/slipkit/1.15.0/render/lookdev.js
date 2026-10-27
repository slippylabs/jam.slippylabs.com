// applyLookdev: one call turns a lookdev.json into lights, sky, environment,
// fog, tone mapping and fitted shadows on a scene.
//
//   const rig = createLookdevRig(renderer, scene);
//   await rig.apply(lookdev, { bounds: compiled.bounds });
//   // each frame:
//   rig.follow(camera);
//
// The rig owns a sun (DirectionalLight, casts shadows), a hemisphere fill and
// a bounce light from the side opposite the sun. The bounce is not decoration:
// without it, every face turned away from the sun gets fill only and reads as
// a hole punched in the geometry -- correct physics, wrong picture.

import * as THREE from './three.js';
import { RoomEnvironment } from './addons.js';
import { normalizeLookdev, sunDirection, fogColor, fitShadowFrustum } from '../core/lookdev.js';
import { srgb } from './materials.js';
import { gradientSkyMesh, physicalSkyMesh, loadHdri, sampleHorizon, SKY_RADIUS } from './sky.js';

const TONE = {
  agx: THREE.AgXToneMapping,
  aces: THREE.ACESFilmicToneMapping,
  neutral: THREE.NeutralToneMapping,
  none: THREE.NoToneMapping,
};

export function createLookdevRig(renderer, scene, { hdriBase = 'hdri/' } = {}) {
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.name = 'sun';
  const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  hemi.name = 'fill';
  const bounce = new THREE.DirectionalLight(0xffffff, 0.3);
  bounce.name = 'bounce';
  const skyScene = new THREE.Scene();
  skyScene.name = 'skyScene';
  scene.add(sun, sun.target, hemi, bounce, skyScene);

  const pmrem = new THREE.PMREMGenerator(renderer);
  let envRT = null, skyMesh = null, current = null, horizon = null, applying = 0;

  function setSky(mesh) {
    if (skyMesh) {
      skyScene.remove(skyMesh);
      skyMesh.geometry.dispose();
      skyMesh.material.dispose();
    }
    skyMesh = mesh;
    if (mesh) skyScene.add(mesh);
  }

  async function apply(input, { bounds } = {}) {
    const ld = normalizeLookdev(input);
    const token = ++applying;
    current = ld;

    renderer.toneMapping = TONE[ld.tone.mapping];
    renderer.toneMappingExposure = ld.tone.exposure;

    // ---- lights
    const dir = sunDirection(ld.sun.azimuth, ld.sun.elevation);
    sun.color.copy(srgb(ld.sun.color));
    sun.intensity = ld.sun.elevation > -2 ? ld.sun.intensity : 0;
    hemi.color.copy(srgb(ld.fill.sky));
    hemi.groundColor.copy(srgb(ld.fill.ground));
    hemi.intensity = ld.fill.intensity;
    bounce.color.copy(srgb(ld.bounce.color));
    bounce.intensity = ld.bounce.intensity;
    const bdir = sunDirection(ld.sun.azimuth + 180, 20);
    bounce.position.set(bdir[0] * 50, bdir[1] * 50, bdir[2] * 50);

    // ---- shadows, fitted tightly to the scene
    renderer.shadowMap.enabled = ld.shadows.enabled;
    renderer.shadowMap.type = ld.shadows.type === 'vsm' ? THREE.VSMShadowMap : THREE.PCFShadowMap;
    sun.castShadow = ld.shadows.enabled;
    const sh = sun.shadow;
    if (sh.mapSize.x !== ld.shadows.mapSize) {
      sh.mapSize.set(ld.shadows.mapSize, ld.shadows.mapSize);
      if (sh.map) { sh.map.dispose(); sh.map = null; }
    }
    sh.bias = ld.shadows.bias;
    sh.normalBias = ld.shadows.normalBias;
    sh.radius = ld.shadows.radius;
    const b = ld.shadows.autoFit && bounds ? bounds : { min: [-30, -1, -30], max: [30, 10, 30] };
    const fit = fitShadowFrustum(b, dir);
    sun.position.set(...fit.position);
    sun.target.position.set(...fit.target);
    sun.target.updateMatrixWorld();
    Object.assign(sh.camera, { left: fit.left, right: fit.right, bottom: fit.bottom, top: fit.top, near: fit.near, far: fit.far });
    // The fitted left/right/top/bottom are measured along fit.basis. three
    // orients the shadow camera with lookAt(), using the camera's `up`; give it
    // the same up, or near-vertical suns (where the fitter switches its
    // reference axis) get a frustum rotated off the scene.
    sh.camera.up.set(...fit.basis.up);
    sh.camera.updateProjectionMatrix();
    sh.needsUpdate = true;

    // ---- sky
    let hdrTex = null;
    if (ld.sky.mode === 'hdri' || ld.env.source === 'hdri') {
      try { hdrTex = await loadHdri(ld.sky.hdri, hdriBase); } catch (e) { hdrTex = null; }
      if (token !== applying) return ld;       // a newer apply won the race
    }
    const rot = new THREE.Euler(0, (ld.sky.hdriRotation * Math.PI) / 180, 0);
    if (ld.sky.mode === 'physical') setSky(physicalSkyMesh(ld, SKY_RADIUS));
    else if (ld.sky.mode === 'hdri' && hdrTex && ld.sky.hdriBackground) setSky(null);
    else setSky(gradientSkyMesh(ld, SKY_RADIUS));
    if (ld.sky.mode === 'hdri' && hdrTex && ld.sky.hdriBackground) {
      scene.background = hdrTex;
      scene.backgroundBlurriness = ld.sky.hdriBlur;
      scene.backgroundRotation.copy(rot);
    } else {
      scene.background = null;
    }

    // ---- environment (image-based reflections for PBR)
    if (envRT) { envRT.dispose(); envRT = null; }
    skyScene.position.set(0, 0, 0);
    if (ld.env.source === 'sky') {
      envRT = pmrem.fromScene(skyScene, 0.02, 0.1, SKY_RADIUS * 2);
    } else if (ld.env.source === 'room') {
      const room = new RoomEnvironment();
      envRT = pmrem.fromScene(room, 0.04);
      room.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    } else if (ld.env.source === 'hdri' && hdrTex) {
      envRT = pmrem.fromEquirectangular(hdrTex);
    }
    scene.environment = envRT ? envRT.texture : null;
    scene.environmentIntensity = ld.env.intensity;
    scene.environmentRotation.copy(ld.env.source === 'hdri' ? rot : new THREE.Euler());

    // ---- fog, matched to the horizon
    const fc = fogColor(ld);
    if (fc) horizon = srgb(fc);
    else {
      if (ld.sky.mode === 'hdri' && hdrTex && !skyMesh) {
        skyScene.background = hdrTex;
        skyScene.backgroundRotation.copy(rot);
      }
      horizon = sampleHorizon(renderer, skyScene);
      skyScene.background = null;
    }
    scene.fog = ld.fog.enabled ? new THREE.Fog(horizon.clone(), ld.fog.near, Math.max(ld.fog.near + 0.1, ld.fog.far)) : null;
    return ld;
  }

  return {
    sun, hemi, bounce, skyScene,
    apply,
    get lookdev() { return current; },
    /** The fog/horizon colour in use (linear THREE.Color). */
    get horizon() { return horizon; },
    /** Keep the sky centred on the camera so its edge is never reached. */
    follow(camera) { skyScene.position.copy(camera.position); },
    dispose() {
      setSky(null);
      if (envRT) envRT.dispose();
      pmrem.dispose();
      scene.remove(sun, sun.target, hemi, bounce, skyScene);
    },
  };
}
