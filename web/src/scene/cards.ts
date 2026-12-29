import * as THREE from 'three';
import type { MoodSample } from '../moods';
import type { StageTitle, TitleReactionState } from '../types';
import { paintPosterImage, paintPosterPlaceholder, seeded, toW342PosterUrl } from '../posterArt';
import { PosterLoader } from './posterLoader';
import { assignCardPosition } from './layout';
import type { CardRecord, LayoutMetrics, SceneViewMode, VaultBadgePos } from './types';
import { CARD_H, CARD_W } from './types';

function createShadowTexture(): THREE.CanvasTexture {
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = shadowCanvas.height = 128;
  const shc = shadowCanvas.getContext('2d');
  if (shc) {
    const shg = shc.createRadialGradient(64, 64, 8, 64, 64, 64);
    shg.addColorStop(0, 'rgba(91,140,255,.34)');
    shg.addColorStop(0.55, 'rgba(255,134,184,.15)');
    shg.addColorStop(1, 'rgba(255,255,255,0)');
    shc.fillStyle = shg;
    shc.fillRect(0, 0, 128, 128);
  }
  return new THREE.CanvasTexture(shadowCanvas);
}

function createRoundedCardGeometry(w: number, h: number, r: number): THREE.ShapeGeometry {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);

  const geo = new THREE.ShapeGeometry(shape, 8);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    uv.setXY(i, (x + hw) / w, (y + hh) / h);
  }
  uv.needsUpdate = true;
  return geo;
}

export class PosterCardManager {
  readonly cards = new Map<string, CardRecord>();
  list: CardRecord[] = [];
  activeMeshes: THREE.Mesh[] = [];

  private sceneRoot: THREE.Group;
  private maxAniso: number;
  private cardGeo: THREE.BufferGeometry;
  private shadowGeo: THREE.PlaneGeometry;
  private shadowTex: THREE.CanvasTexture;
  private posterLoader = new PosterLoader(4);
  private fontReadyApplied = false;
  private disposed = false;

  private scratch = new THREE.Vector3();
  private scratch2 = new THREE.Vector3();
  private badgeRects: Array<{ x: number; y: number; hw: number; hh: number }> = [];
  private badgePayload: VaultBadgePos[] = [];
  private lastBadgeSignature = '';

  constructor(sceneRoot: THREE.Group, maxAniso: number) {
    this.sceneRoot = sceneRoot;
    this.maxAniso = maxAniso;
    this.cardGeo = createRoundedCardGeometry(CARD_W, CARD_H, 0.088);
    this.shadowGeo = new THREE.PlaneGeometry(CARD_W * 1.26, CARD_H * 1.2);
    this.shadowTex = createShadowTexture();

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (this.disposed) return;
        this.fontReadyApplied = true;
        for (const c of this.list) {
          if (!c.hasRealPoster) {
            paintPosterPlaceholder(c.ctx, c.item, c.index);
            c.tex.needsUpdate = true;
          }
        }
      });
    }
  }

  syncCards(titles: StageTitle[], mode: SceneViewMode, compY: number): void {
    const desiredKeys = new Set(titles.map((t) => t.key));
    const keepUrls = new Set<string>();

    for (const [key, rec] of this.cards.entries()) {
      if (!desiredKeys.has(key)) {
        this.posterLoader.cancel(key);
        this.sceneRoot.remove(rec.mesh);
        rec.tex.dispose();
        rec.material.dispose();
        rec.shadowMaterial.dispose();
        this.cards.delete(key);
      }
    }

    const n = titles.length;
    const nextList: CardRecord[] = [];
    titles.forEach((item, i) => {
      let rec = this.cards.get(item.key);
      if (!rec) {
        const cnv = document.createElement('canvas');
        cnv.width = 512;
        cnv.height = 768;
        const ctx = cnv.getContext('2d');
        if (ctx) {
          paintPosterPlaceholder(ctx, item, i);
        }
        const tex = new THREE.CanvasTexture(cnv);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = this.maxAniso;
        tex.generateMipmaps = true;
        tex.minFilter = THREE.LinearMipmapLinearFilter;

        const material = new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          depthWrite: true,
          side: THREE.FrontSide,
        });
        const mesh = new THREE.Mesh(this.cardGeo, material);
        mesh.userData.key = item.key;
        mesh.position.set(0, compY, 0);

        const shadowMaterial = new THREE.MeshBasicMaterial({
          map: this.shadowTex,
          transparent: true,
          depthWrite: false,
          opacity: 0.55,
        });
        const shadow = new THREE.Mesh(this.shadowGeo, shadowMaterial);
        shadow.position.set(0.12, -0.16, -0.12);
        mesh.add(shadow);
        this.sceneRoot.add(mesh);

        rec = {
          key: item.key,
          index: i,
          item,
          canvas: cnv,
          ctx: ctx!,
          tex,
          mesh,
          material,
          shadow,
          shadowMaterial,
          localPos: new THREE.Vector3(),
          vaultLocalPos: null,
          bobPhase: seeded(i * 43 + 8) * 6.283,
          bobSpeed: 0.32 + seeded(i * 41 + 6) * 0.35,
          targetPos: new THREE.Vector3(),
          introStart: new THREE.Vector3(0, compY, 0),
          targetYaw: 0,
          targetOpacity: 1,
          targetScale: 1,
          haze: 0,
          op: 0,
          hover: 0,
          scale: 1,
          hasRealPoster: false,
          posterUrlAttempted: null,
        };
        this.cards.set(item.key, rec);
      } else {
        rec.index = i;
        rec.item = item;
        if (!rec.hasRealPoster && this.fontReadyApplied) {
          paintPosterPlaceholder(rec.ctx, item, i);
          rec.tex.needsUpdate = true;
        }
      }

      assignCardPosition(rec, i, n, mode, compY);

      const url = toW342PosterUrl(item.posterUrl);
      if (url) {
        keepUrls.add(url);
        const cached = this.posterLoader.getCached(item.posterUrl);
        if (cached && !rec.hasRealPoster) {
          paintPosterImage(rec.ctx, cached);
          rec.tex.needsUpdate = true;
          rec.hasRealPoster = true;
          rec.posterUrlAttempted = url;
        } else if (!rec.hasRealPoster && rec.posterUrlAttempted !== url) {
          rec.posterUrlAttempted = url;
          const priority = Math.cos(rec.localPos.x / 9.6) + rec.localPos.z / 9.6;
          void this.posterLoader.load(rec.key, item.posterUrl, priority).then((res) => {
            if (this.disposed) return;
            const currentRec = this.cards.get(item.key);
            if (!currentRec || currentRec !== rec) return;
            if (res.status === 'loaded') {
              paintPosterImage(currentRec.ctx, res.image);
              currentRec.tex.needsUpdate = true;
              currentRec.hasRealPoster = true;
            }
          });
        }
      }

      nextList.push(rec);
    });

    this.posterLoader.evictUnused(keepUrls);
    this.list = nextList;
    this.badgeRects = nextList.map(() => ({ x: 0, y: 0, hw: 0, hh: 0 }));
    this.badgePayload = [];
    this.lastBadgeSignature = '';
  }

  refreshIntroStarts(compY: number): void {
    for (const c of this.list) {
      const m = 3.0 / Math.max(1, c.localPos.length());
      c.introStart.set(c.localPos.x * m, compY + c.localPos.y * m * 0.55, c.localPos.z * m);
    }
  }

  computeTargets(params: {
    mode: SceneViewMode;
    elapsed: number;
    spread: number;
    compY: number;
    globeQuat: THREE.Quaternion;
    reactions: Record<string, TitleReactionState>;
    selectedKey: string | null;
  }): void {
    const isVault = params.mode === 'vault';
    for (let i = 0; i < this.list.length; i++) {
      const c = this.list[i];
      const bob = Math.sin(params.elapsed * c.bobSpeed + c.bobPhase) * 0.045;
      const basePos = isVault && c.vaultLocalPos ? c.vaultLocalPos : c.localPos;
      this.scratch.copy(basePos).multiplyScalar(params.spread).applyQuaternion(params.globeQuat);
      this.scratch2.copy(this.scratch);
      const localLen = Math.max(0.001, this.scratch2.length());

      c.targetPos.set(
        this.scratch.x,
        params.compY + this.scratch.y * 0.48 + bob,
        this.scratch.z,
      );
      const aHoriz = Math.atan2(this.scratch2.x, this.scratch2.z);
      const yaw = aHoriz * 0.3;
      let haze = (1 - this.scratch2.z / localLen) / 2;
      let op = 1 - haze * 0.36;
      let scaleMult = isVault ? 1.14 : 1;

      const r = params.reactions[c.key];
      if (r?.loved) {
        scaleMult *= 1.06;
        op = Math.max(op, 0.96);
        haze *= 0.4;
      } else if (r?.notForMe) {
        op = c.key === params.selectedKey ? 0.95 : 0.14;
      } else if (r?.watched) {
        op *= 0.56;
      }

      if (params.selectedKey === c.key) {
        op = 1;
        haze = 0;
        scaleMult *= 1.06;
      }

      c.targetYaw = yaw;
      c.targetOpacity = Math.max(0, Math.min(1, op));
      c.targetScale = scaleMult;
      c.haze = haze;
    }
  }

  rebuildActiveMeshes(): void {
    this.activeMeshes.length = 0;
    for (let i = 0; i < this.list.length; i++) {
      const c = this.list[i];
      if (c.targetOpacity > 0.02 || c.op > 0.02) {
        this.activeMeshes.push(c.mesh);
      }
    }
  }

  updateVisuals(params: {
    realDt: number;
    elapsed: number;
    introActive: boolean;
    introElapsed: number;
    posterScaleBase: number;
    hoveredKey: string | null;
    highlightKey: string | null;
    pointerSmooth: THREE.Vector2;
    reactions: Record<string, TitleReactionState>;
    mood: MoodSample;
  }): void {
    const kPos = 1 - Math.exp(-5.5 * params.realDt);
    const kVis = 1 - Math.exp(-6 * params.realDt);
    const kHover = 1 - Math.exp(-11 * params.realDt);

    for (let i = 0; i < this.list.length; i++) {
      const c = this.list[i];
      let introEase = 1;
      if (params.introActive) {
        const lp = Math.min(1, Math.max(0, (params.introElapsed - (i % 6) * 0.05) / 1.05));
        introEase = 1 - Math.pow(1 - lp, 3);
        c.mesh.position.lerpVectors(c.introStart, c.targetPos, introEase);
      } else {
        c.mesh.position.lerp(c.targetPos, kPos);
      }
      c.op += (c.targetOpacity - c.op) * kVis;
      const isHovered =
        (params.hoveredKey === c.key || params.highlightKey === c.key) && c.targetOpacity > 0.16;
      c.hover += ((isHovered ? 1 : 0) - c.hover) * kHover;
      const ts =
        params.posterScaleBase *
        c.targetScale *
        (0.35 + 0.65 * introEase) *
        (1 + c.hover * 0.08);
      c.scale += (ts - c.scale) * kHover;
      c.mesh.scale.setScalar(Math.max(0.001, c.scale));
      c.mesh.visible = c.op > 0.01;

      const yaw =
        c.targetYaw * (1 - c.hover * 0.85) +
        Math.sin(params.elapsed * 0.4 + c.bobPhase) * 0.02 * (1 - c.hover) +
        (isHovered ? params.pointerSmooth.x * 0.1 * c.hover : 0);
      c.mesh.rotation.set(
        isHovered ? -params.pointerSmooth.y * 0.08 * c.hover : 0,
        yaw,
        Math.sin(params.elapsed * 0.35 + c.bobPhase) * 0.015,
      );
      c.material.opacity = c.op;

      const rr = params.reactions[c.key];
      const bright = 1 + c.haze * 0.3 * (1 - c.hover);
      if (rr?.loved) c.material.color.setRGB(1 * bright, 0.97 * bright, 1 * bright);
      else if (rr?.watched && !rr?.notForMe) {
        c.material.color.setRGB(0.78 * bright, 0.83 * bright, 0.95 * bright);
      } else {
        const hz = c.haze * 0.65;
        c.material.color.setRGB(
          bright * (1 - hz) + params.mood.colors.haze[0] * bright * hz,
          bright * (1 - hz) + params.mood.colors.haze[1] * bright * hz,
          bright * (1 - hz) + params.mood.colors.haze[2] * bright * hz,
        );
      }
      c.shadowMaterial.opacity = c.op * 0.38;
    }
  }

  computeVaultBadges(params: {
    isVault: boolean;
    panelOpen: boolean;
    chatOpen: boolean;
    metrics: LayoutMetrics;
    camera: THREE.PerspectiveCamera;
    onVaultBadges?: (badges: VaultBadgePos[]) => void;
  }): void {
    if (!params.onVaultBadges) return;
    const { metrics, camera } = params;
    const w = metrics.width;
    const h = metrics.height;
    const tanHalfFov = Math.tan((camera.fov * Math.PI) / 360);

    if (params.isVault && !params.panelOpen) {
      this.scratch2.set(0, metrics.compY, 0).project(camera);
      const bcx = (this.scratch2.x * 0.5 + 0.5) * w;
      const bcy = (-this.scratch2.y * 0.5 + 0.5) * h;

      for (let i = 0; i < this.list.length; i++) {
        const c = this.list[i];
        const r = this.badgeRects[i];
        this.scratch.copy(c.mesh.position).project(camera);
        const d = Math.max(1, camera.position.distanceTo(c.mesh.position));
        r.hh = ((CARD_H * 0.5 * c.scale) / (2 * d * tanHalfFov)) * h;
        r.hw = r.hh * (CARD_W / CARD_H) * 0.92;
        r.x = (this.scratch.x * 0.5 + 0.5) * w;
        r.y = (-this.scratch.y * 0.5 + 0.5) * h;
      }

      const out: VaultBadgePos[] = [];
      for (let i = 0; i < this.list.length; i++) {
        const c = this.list[i];
        if (!c.item.ignored || c.item.ignored <= 0) continue;
        this.scratch.copy(c.mesh.position);
        this.scratch.y -= 1.45 * c.scale + (i % 2 ? 0.15 : 0.02);
        this.scratch.project(camera);
        const px = (this.scratch.x * 0.5 + 0.5) * w;
        const py = (-this.scratch.y * 0.5 + 0.5) * h;
        const behindBlob = c.mesh.position.z < 0 && Math.hypot(px - bcx, py - bcy) < 150;
        let overOther = false;
        for (let j = 0; j < this.list.length && !overOther; j++) {
          if (j === i) continue;
          const o = this.list[j];
          if (!o.mesh.visible || o.op < 0.2) continue;
          const r = this.badgeRects[j];
          if (Math.abs(px - r.x) < r.hw + 52 && Math.abs(py - r.y) < r.hh + 10) {
            overOther = true;
          }
        }
        const inUI =
          py > h * 0.86 ||
          py < 84 ||
          px < (params.chatOpen && !metrics.mobile ? 395 : 70) ||
          px > w - 70;
        const visible = !(
          this.scratch.z > 1 ||
          this.scratch.z < -1 ||
          !c.mesh.visible ||
          c.op < 0.2 ||
          c.haze > 0.92 ||
          behindBlob ||
          overOther ||
          inUI
        );
        out.push({
          key: c.key,
          ignored: c.item.ignored,
          x: px,
          y: py,
          opacity: visible ? Math.max(0.2, 1 - c.haze * 0.8) : 0,
          visible,
        });
      }
      const sig = out
        .map(
          (b) =>
            `${b.key}:${b.visible ? 1 : 0}:${b.x.toFixed(0)}:${b.y.toFixed(0)}:${b.opacity.toFixed(1)}`,
        )
        .join('|');
      if (sig !== this.lastBadgeSignature) {
        this.lastBadgeSignature = sig;
        this.badgePayload = out;
        params.onVaultBadges(this.badgePayload);
      }
    } else if (this.lastBadgeSignature !== 'hidden') {
      this.lastBadgeSignature = 'hidden';
      params.onVaultBadges([]);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.posterLoader.dispose();
    for (const rec of this.cards.values()) {
      rec.tex.dispose();
      rec.material.dispose();
      rec.shadowMaterial.dispose();
    }
    this.cards.clear();
    this.list = [];
    this.cardGeo.dispose();
    this.shadowGeo.dispose();
    this.shadowTex.dispose();
  }
}
