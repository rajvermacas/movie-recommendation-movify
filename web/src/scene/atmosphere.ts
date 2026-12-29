import * as THREE from 'three';
import type { MoodSample } from '../moods';
import { EFFECTS } from '../themes/vibes';
import { seeded } from '../posterArt';
import { SKY_FRAGMENT_SHADER, SKY_VERTEX_SHADER } from './shaders';

/** effect id -> sky shader pattern branch (0 = base sky) */
export const EFFECT_PATTERN: Record<string, number> = {
  fog: 1, blinds: 2, sheen: 3, bloom: 5, streaks: 7, burst: 9, scan: 10, rain: 11,
  'soft-rain': 12, ripples: 16, columns: 17, lamp: 18, prairie: 19, fold: 20, godrays: 21, grain: 22, stars: 25,
};
/** particle behaviour tuning per lab particle mode */
const PARTICLE_TUNE: Record<string, { opacity: number; speedMul: number; sizeMul: number }> = {
  fog: { opacity: 0.5, speedMul: 0.4, sizeMul: 1.5 },
  bokeh: { opacity: 0.85, speedMul: 0.6, sizeMul: 1.3 },
  streaks: { opacity: 0.7, speedMul: 2.2, sizeMul: 0.7 },
  sparkle: { opacity: 0.9, speedMul: 0.8, sizeMul: 0.8 },
  rain: { opacity: 0.55, speedMul: 3.0, sizeMul: 0.55 },
  'soft-rain': { opacity: 0.45, speedMul: 1.6, sizeMul: 0.8 },
  embers: { opacity: 0.85, speedMul: 1.4, sizeMul: 0.7 },
  ash: { opacity: 0.5, speedMul: 0.5, sizeMul: 1.0 },
  fireflies: { opacity: 0.9, speedMul: 0.7, sizeMul: 0.75 },
  dust: { opacity: 0.6, speedMul: 1.1, sizeMul: 1.0 },
  stars: { opacity: 0.8, speedMul: 0.15, sizeMul: 0.6 },
};

export type Atmosphere = {
  sky: THREE.Mesh;
  skyMat: THREE.ShaderMaterial;
  dustLayers: Array<{ points: THREE.Points; speed: number }>;
  update: (elapsed: number, dt: number, motion: number, reduced: boolean, mood: MoodSample) => void;
  dispose: () => void;
};

function makeSoftParticleCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,.9)');
    g.addColorStop(0.35, 'rgba(255,255,255,.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  return c;
}

function makeBubbleParticleCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.strokeStyle = 'rgba(255,255,255,.85)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(32, 32, 24, 0, 6.28);
    ctx.stroke();
    const g = ctx.createRadialGradient(24, 22, 1, 32, 32, 28);
    g.addColorStop(0, 'rgba(255,255,255,.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(32, 32, 24, 0, 6.28);
    ctx.fill();
  }
  return c;
}

export function createAtmosphere(scene: THREE.Scene): Atmosphere {
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSkyTop: { value: new THREE.Color('#dff1ff') },
      uSkyBot: { value: new THREE.Color('#fbe3f1') },
      uCloud: { value: new THREE.Color('#ffffff') },
      uSun: { value: new THREE.Color('#ffc94d') },
      uSunI: { value: 0.11 },
      uEffect: { value: 0 },
      uPatI: { value: 0.45 },
      uVig: { value: 0.1 },
      uGrain: { value: 0.12 },
      uEraA: { value: new THREE.Vector3(0, 0, 0) },
      uEraB: { value: new THREE.Vector3(0, 0, 0) },
      uEraC: { value: 0 },
      uEraTime: { value: 0 },
      uEraTint: { value: new THREE.Color('#ffffff') },
      uEraRed: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
  });
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), skyMat);
  sky.renderOrder = -1000;
  sky.frustumCulled = false;
  scene.add(sky);

  const softCanvas = makeSoftParticleCanvas();
  const bubbleCanvas = makeBubbleParticleCanvas();
  const layerSpecs = [
    { count: 160, rMin: 9, rMax: 22, size: 0.42, tex: softCanvas, opacity: 0.7, speed: -0.012 },
    { count: 36, rMin: 7, rMax: 17, size: 0.6, tex: bubbleCanvas, opacity: 0.65, speed: 0.008 },
  ];

  const dustLayers: Array<{ points: THREE.Points; speed: number }> = [];
  const layerBase: Array<{ opacity: number; size: number; count: number }> = [];
  for (const spec of layerSpecs) {
    layerBase.push({ opacity: spec.opacity, size: spec.size, count: spec.count });
    const pos = new Float32Array(spec.count * 3);
    const col = new Float32Array(spec.count * 3);
    const palette = [
      new THREE.Color('#5b8cff'),
      new THREE.Color('#ff86b8'),
      new THREE.Color('#ffc94d'),
      new THREE.Color('#ffffff'),
    ];
    for (let i = 0; i < spec.count; i++) {
      const a = seeded(i * 3 + spec.count) * 6.283;
      const el = (seeded(i * 5 + spec.count) - 0.5) * 2.4;
      const r = spec.rMin + seeded(i * 7 + spec.count) * (spec.rMax - spec.rMin);
      pos[i * 3] = Math.cos(el) * Math.cos(a) * r;
      pos[i * 3 + 1] = Math.sin(el) * r * 0.72;
      pos[i * 3 + 2] = Math.cos(el) * Math.sin(a) * r;
      const c = palette[i % 4];
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const pts = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        size: spec.size,
        map: new THREE.CanvasTexture(spec.tex),
        vertexColors: true,
        transparent: true,
        opacity: spec.opacity,
        depthWrite: false,
        sizeAttenuation: true,
      }),
    );
    scene.add(pts);
    dustLayers.push({ points: pts, speed: spec.speed });
  }

  return {
    sky,
    skyMat,
    dustLayers,
    update(elapsed, dt, motion, reduced, mood) {
      skyMat.uniforms.uTime.value = elapsed;
      skyMat.uniforms.uSkyTop.value.setRGB(
        mood.colors.skyTop[0],
        mood.colors.skyTop[1],
        mood.colors.skyTop[2],
      );
      skyMat.uniforms.uSkyBot.value.setRGB(
        mood.colors.skyBot[0],
        mood.colors.skyBot[1],
        mood.colors.skyBot[2],
      );
      skyMat.uniforms.uCloud.value.setRGB(
        mood.colors.cloud[0],
        mood.colors.cloud[1],
        mood.colors.cloud[2],
      );
      skyMat.uniforms.uSun.value.setRGB(
        mood.colors.sun[0],
        mood.colors.sun[1],
        mood.colors.sun[2],
      );
      skyMat.uniforms.uSunI.value = mood.nums.sunI;
      const effectId = mood.effect ?? '';
      skyMat.uniforms.uEffect.value = EFFECT_PATTERN[effectId] ?? 0;
      skyMat.uniforms.uPatI.value = reduced ? mood.fx.patternIntensity * 0.4 : mood.fx.patternIntensity;
      // Light themes stay clean and bright at the edges: the dark vignette
      // and grain read as grey there. Ink contrast is guaranteed against the
      // bright background by the theme engine, so this loses no contrast.
      skyMat.uniforms.uVig.value = mood.isLight ? mood.fx.vignette * 0.22 : mood.fx.vignette;
      skyMat.uniforms.uGrain.value = mood.isLight ? mood.fx.grain * 0.4 : mood.fx.grain;
      (skyMat.uniforms.uEraA.value as THREE.Vector3).set(
        mood.fx.eraClassic || 0,
        mood.fx.era70s || 0,
        mood.fx.era80s || 0,
      );
      (skyMat.uniforms.uEraB.value as THREE.Vector3).set(
        mood.fx.era90s || 0,
        mood.fx.era00s || 0,
        mood.fx.era10s || 0,
      );
      skyMat.uniforms.uEraC.value = mood.fx.era20s || 0;
      (skyMat.uniforms.uEraTint.value as THREE.Color).setRGB(
        mood.colors.blobA[0],
        mood.colors.blobA[1],
        mood.colors.blobA[2],
      );
      skyMat.uniforms.uEraRed.value = mood.fx.eraRed || 0;
      // The era layer is frozen under prefers-reduced-motion.
      skyMat.uniforms.uEraTime.value = reduced ? 8 : elapsed;

      const pMode = (effectId && EFFECTS[effectId]?.particles) || null;
      const tune = (pMode && PARTICLE_TUNE[pMode]) || null;
      const totalWanted = Math.max(8, Math.round(mood.fx.particleCount));
      for (let i = 0; i < dustLayers.length; i++) {
        const mat = dustLayers[i].points.material as THREE.PointsMaterial;
        mat.color.setRGB(mood.colors.particle[0], mood.colors.particle[1], mood.colors.particle[2]);
        const base = layerBase[i];
        mat.opacity = base.opacity * (tune ? tune.opacity : 1) * (reduced ? 0.55 : 1);
        mat.size = base.size * (tune ? tune.sizeMul : 1);
        const share = i === 0 ? 0.82 : 0.18;
        const n = Math.max(0, Math.min(base.count, Math.round(totalWanted * share)));
        dustLayers[i].points.geometry.setDrawRange(0, n);
        dustLayers[i].points.visible = n > 0;
        dustLayers[i].points.rotation.y +=
          dustLayers[i].speed * dt * motion * (reduced ? 1 : mood.nums.drift) * (tune ? tune.speedMul : 1);
      }
    },
    dispose() {
      sky.geometry.dispose();
      skyMat.dispose();
      for (const dl of dustLayers) {
        dl.points.geometry.dispose();
        const mat = dl.points.material as THREE.PointsMaterial;
        mat.map?.dispose();
        mat.dispose();
      }
    },
  };
}
