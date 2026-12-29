import * as THREE from 'three';
import type { MoodSample } from '../moods';
import { BLOB_FRAGMENT_SHADER, BLOB_VERTEX_SHADER } from './shaders';

export type HeroBlob = {
  group: THREE.Group;
  blob: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  uniforms: Record<string, THREE.IUniform>;
  halo: THREE.Sprite;
  update: (params: {
    elapsed: number;
    realDt: number;
    splash: number;
    pointerInside: boolean;
    pointerStrength: number;
    pointerSmooth: THREE.Vector2;
    reduced: boolean;
    mood: MoodSample;
    isVault: boolean;
    globeQuat: THREE.Quaternion;
    /** 0..1 spin-to-refresh charge; glow/stretch ramp in past the feedback threshold. */
    spinCharge?: number;
  }) => void;
  dispose: () => void;
};

export function createHeroBlob(scene: THREE.Scene): HeroBlob {
  const group = new THREE.Group();
  scene.add(group);

  const uniforms: Record<string, THREE.IUniform> = {
    uTime: { value: 0 },
    uSplash: { value: 0 },
    uPointer: { value: 0 },
    uPointerDir: { value: new THREE.Vector2(0, 0) },
    uBlue: { value: new THREE.Color('#5b8cff') },
    uPink: { value: new THREE.Color('#ff86b8') },
    uYellow: { value: new THREE.Color('#ffc94d') },
    uDeep: { value: new THREE.Color('#9bb8ff') },
    uAmp: { value: 1 },
    uFlowSpeed: { value: 1 },
    uHueShift: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: false,
    vertexShader: BLOB_VERTEX_SHADER,
    fragmentShader: BLOB_FRAGMENT_SHADER,
  });
  const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 32), mat);
  blob.scale.setScalar(0.82);
  group.add(blob);

  const haloCanvas = document.createElement('canvas');
  haloCanvas.width = haloCanvas.height = 128;
  const hctx = haloCanvas.getContext('2d');
  if (hctx) {
    const hg = hctx.createRadialGradient(64, 64, 4, 64, 64, 64);
    hg.addColorStop(0, 'rgba(140,180,255,.34)');
    hg.addColorStop(0.4, 'rgba(255,150,200,.16)');
    hg.addColorStop(1, 'rgba(255,255,255,0)');
    hctx.fillStyle = hg;
    hctx.fillRect(0, 0, 128, 128);
  }
  const halo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(haloCanvas),
      transparent: true,
      depthWrite: false,
      opacity: 0.8,
    }),
  );
  halo.scale.set(11, 11, 1);
  group.add(halo);

  const gemA = new THREE.Color('#ffc94d');
  const gemB = new THREE.Color('#fff0d9');
  const gemGlint = new THREE.Color('#fffbe8');
  const gemDeep = new THREE.Color('#ffb35c');
  const gemHalo = new THREE.Color('#ffd98a');
  let gemMix = 0;

  return {
    group,
    blob,
    mat,
    uniforms,
    halo,
    update({
      elapsed,
      realDt,
      splash,
      pointerInside,
      pointerStrength,
      pointerSmooth,
      reduced,
      mood,
      isVault,
      globeQuat,
      spinCharge = 0,
    }) {
      uniforms.uTime.value = elapsed;
      uniforms.uSplash.value = splash;
      uniforms.uPointer.value = pointerInside ? pointerStrength : 0;
      uniforms.uPointerDir.value.copy(pointerSmooth);
      uniforms.uBlue.value.setRGB(
        mood.colors.blobA[0],
        mood.colors.blobA[1],
        mood.colors.blobA[2],
      );
      uniforms.uPink.value.setRGB(
        mood.colors.blobB[0],
        mood.colors.blobB[1],
        mood.colors.blobB[2],
      );
      uniforms.uYellow.value.setRGB(
        mood.colors.glint[0],
        mood.colors.glint[1],
        mood.colors.glint[2],
      );
      uniforms.uDeep.value.setRGB(
        mood.colors.deep[0],
        mood.colors.deep[1],
        mood.colors.deep[2],
      );
      uniforms.uAmp.value = reduced ? 1 : mood.nums.blobAmp;
      uniforms.uFlowSpeed.value = reduced ? 1 : mood.nums.blobSpeed;
      uniforms.uHueShift.value = mood.effect === 'hue-cycle' || mood.effect === 'fold' ? 1 : 0;
      const blobScaleBase = 0.82 * (mood.fx.blobScale || 1);
      halo.material.color.setRGB(
        mood.colors.haze[0],
        mood.colors.haze[1],
        mood.colors.haze[2],
      );

      gemMix += ((isVault ? 1 : 0) - gemMix) * (1 - Math.exp(-3 * realDt));
      if (gemMix > 0.001) {
        uniforms.uBlue.value.lerp(gemA, gemMix);
        uniforms.uPink.value.lerp(gemB, gemMix);
        uniforms.uYellow.value.lerp(gemGlint, gemMix);
        uniforms.uDeep.value.lerp(gemDeep, gemMix);
        halo.material.color.lerp(gemHalo, gemMix);
      }

      blob.quaternion.copy(globeQuat);
      // Spin charge: from ~35% the blob glows (via splash) and stretches.
      const spinGlow = reduced
        ? 0
        : Math.min(1, Math.max(0, (spinCharge - 0.35) / 0.65));
      const effectiveSplash = Math.max(splash, spinGlow * 0.9);
      uniforms.uSplash.value = effectiveSplash;
      if (spinGlow > 0.001) {
        blob.scale.set(blobScaleBase * (1 + 0.24 * spinGlow), blobScaleBase * (1 - 0.07 * spinGlow), blobScaleBase);
      } else {
        blob.scale.setScalar(blobScaleBase);
      }
      halo.material.opacity = 0.5 + effectiveSplash * 0.22;
      const hs = 9 + effectiveSplash * 1.4 + spinGlow * 1.2;
      halo.scale.set(hs, hs, 1);
    },
    dispose() {
      blob.geometry.dispose();
      mat.dispose();
      halo.material.map?.dispose();
      halo.material.dispose();
    },
  };
}
