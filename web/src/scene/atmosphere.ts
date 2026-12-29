import * as THREE from 'three';
import type { MoodSample } from '../moods';
import { seeded } from '../posterArt';
import { SKY_FRAGMENT_SHADER, SKY_VERTEX_SHADER } from './shaders';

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
  for (const spec of layerSpecs) {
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

      for (let i = 0; i < dustLayers.length; i++) {
        const mat = dustLayers[i].points.material as THREE.PointsMaterial;
        mat.color.setRGB(mood.colors.particle[0], mood.colors.particle[1], mood.colors.particle[2]);
        dustLayers[i].points.rotation.y +=
          dustLayers[i].speed * dt * motion * (reduced ? 1 : mood.nums.drift);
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
