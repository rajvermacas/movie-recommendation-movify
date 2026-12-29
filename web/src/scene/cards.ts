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

type PendingSwap = {
  rec: CardRecord;
  item: StageTitle | null; // null = retire this slot to the pool
  image: HTMLImageElement | null;
  ready: boolean;
  requestedAt: number;
  token: number;
  gentle: boolean;
  delaySec: number; // stagger before 'out' begins (phase 'wait')
  frontSeen: boolean; // limited excess: must come to the front before swapping at the back
  waitBack: boolean; // limited excess slot: survives deferred -> waitBack transition
  loadKey: string | null; // active PosterLoader key, cancelled on retarget
  loadStarted: boolean; // false while deferred (no background load/decode)
};

type PaintEntry = {
  rec: CardRecord;
  key: string;
  image: HTMLImageElement | null; // null = placeholder
  token: number;
};

export type SetChangeOptions = {
  /** Every changed slot swaps now (spin/home/subset), staggered. */
  full?: boolean;
  /** Reaction change: marked slot + few back slots now, the rest wait at the back. */
  limited?: boolean;
  protectKey?: string | null;
  priorityKey?: string | null;
  recomputePositions?: boolean;
  /** Create pendings in 'deferred' phase (reaction while the title card is open). */
  deferred?: boolean;
  releaseAt?: number; // performance.now() ms when deferred pendings may start
  compY?: number;
  globeQuat?: THREE.Quaternion;
  onDone?: () => void;
};

const SWAP_OUT = 0.26;
const SWAP_IN = 0.26;
const SWAP_OUT_REDUCED = 0.15;
const SWAP_IN_REDUCED = 0.15;
const STAGGER = 0.05;
const POSTER_TIMEOUT_MS = 1500;
const BACK_HAZE = 0.58;

function easeInOut(p: number): number {
  return p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
}


export class PosterCardManager {
  readonly cards = new Map<string, CardRecord>();
  list: CardRecord[] = [];
  activeMeshes: THREE.Mesh[] = [];

  private sceneRoot: THREE.Group;
  private maxAniso: number;
  private initTexture: ((tex: THREE.CanvasTexture) => void) | null;
  private cardGeo: THREE.BufferGeometry;
  private shadowGeo: THREE.PlaneGeometry;
  private shadowTex: THREE.CanvasTexture;
  private posterLoader = new PosterLoader(4);

  private disposed = false;

  private pool: CardRecord[] = [];
  private pendingSwaps: PendingSwap[] = [];
  private paintQueue: PaintEntry[] = [];
  private uploadsThisFrame = 0;
  private paintedCount = 0;
  private swapSeq = 0;
  private protectKey: string | null = null;
  private deferredReleaseAt = 0;
  private reducedMotion = false;
  private onSetChangeDone: (() => void) | null = null;

  private scratch = new THREE.Vector3();
  private scratch2 = new THREE.Vector3();
  private prevQuat = new THREE.Quaternion();
  private hasPrevQuat = false;
  private quatDelta = 1;
  private posTmp = new THREE.Vector3();
  private dqQuat = new THREE.Quaternion();
  private dqInv = new THREE.Quaternion();
  private centreTmp = new THREE.Vector3();
  private badgeRects: Array<{ x: number; y: number; hw: number; hh: number }> = [];
  private badgePayload: VaultBadgePos[] = [];
  private lastBadgeSignature = '';

  constructor(
    sceneRoot: THREE.Group,
    maxAniso: number,
    initTexture?: (tex: THREE.CanvasTexture) => void,
  ) {
    this.sceneRoot = sceneRoot;
    this.maxAniso = maxAniso;
    this.initTexture = initTexture ?? null;
    this.cardGeo = createRoundedCardGeometry(CARD_W, CARD_H, 0.088);
    this.shadowGeo = new THREE.PlaneGeometry(CARD_W * 1.26, CARD_H * 1.2);
    this.shadowTex = createShadowTexture();

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (this.disposed) return;
        for (const c of this.list) {
          if (!c.hasRealPoster) this.queuePaint(c, null);
        }
      });
    }
  }

  // ---- record lifecycle -------------------------------------------------

  private createRecord(compY: number): CardRecord {
    const pooled = this.pool.pop();
    if (pooled) {
      pooled.swapPhase = 'idle';
      pooled.swapScaleFactor = 1;
      pooled.swapOpacityFactor = 1;
      pooled.swapYawExtra = 0;
      pooled.swapFlipping = false;
      pooled.swapT = 0;
      pooled.awaitingPaint = true;
      pooled.paintQueued = false;
      pooled.vel.set(0, 0, 0);
      pooled.hasRealPoster = false;
      pooled.posterUrlAttempted = null;
      pooled.op = 0;
      pooled.hover = 0;
      pooled.texReady = false;
      pooled.mesh.visible = false;
      this.sceneRoot.add(pooled.mesh);
      return pooled;
    }
    const cnv = document.createElement('canvas');
    cnv.width = 512;
    cnv.height = 768;
    const ctx = cnv.getContext('2d');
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
    const shadowMaterial = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.55,
    });
    const shadow = new THREE.Mesh(this.shadowGeo, shadowMaterial);
    shadow.position.set(0.12, -0.16, -0.12);
    mesh.add(shadow);
    mesh.visible = false;
    this.sceneRoot.add(mesh);
    void compY;
    return {
      key: '',
      index: 0,
      item: null as unknown as StageTitle,
      canvas: cnv,
      ctx: ctx!,
      tex,
      texReady: false,
      mesh,
      material,
      shadow,
      shadowMaterial,
      localPos: new THREE.Vector3(),
      vaultLocalPos: null,
      bobPhase: 0,
      bobSpeed: 0.4,
      targetPos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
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
      swapScaleFactor: 1,
      swapOpacityFactor: 1,
      swapYawExtra: 0,
      swapFlipping: false,
      swapPhase: 'idle',
      swapT: 0,
      swapFromOpacity: 1,
      swapFromScale: 1,
      swapGentle: false,
      awaitingPaint: true,
      paintQueued: false,
      posterToken: 0,
    };
  }

  private retireRecord(rec: CardRecord): void {
    this.posterLoader.cancel(rec.key);
    if (rec.key) this.cards.delete(rec.key);
    this.paintQueue = this.paintQueue.filter((e) => e.rec !== rec);
    rec.paintQueued = false;
    rec.mesh.visible = false;
    this.sceneRoot.remove(rec.mesh);
    rec.swapPhase = 'idle';
    rec.swapFlipping = false;
    rec.swapScaleFactor = 1;
    rec.swapOpacityFactor = 1;
    rec.swapYawExtra = 0;
    rec.awaitingPaint = true;
    rec.hasRealPoster = false;
    rec.posterUrlAttempted = null;
    rec.op = 0;
    rec.hover = 0;
    rec.texReady = false;
    this.pool.push(rec);
    const idx = this.list.indexOf(rec);
    if (idx >= 0) this.list.splice(idx, 1);
    this.list.forEach((c, i) => (c.index = i));
  }

  // ---- texture work: at most ONE paint+upload per frame -----------------

  private commitPaint(rec: CardRecord, image: HTMLImageElement | null, item: StageTitle): void {
    if (image) {
      paintPosterImage(rec.ctx, image);
      rec.hasRealPoster = true;
    } else {
      paintPosterPlaceholder(rec.ctx, item, rec.index);
      rec.hasRealPoster = false;
    }
    rec.tex.needsUpdate = true;
    this.initTexture?.(rec.tex);
    this.uploadsThisFrame += 1;
    this.paintedCount += 1;
    rec.awaitingPaint = false;
    // Only painted posters are clickable, so refresh the pick list now.
    this.rebuildActiveMeshes();
    rec.texReady = true;
  }

  private queuePaint(rec: CardRecord, image: HTMLImageElement | null): void {
    const existing = this.paintQueue.find((e) => e.rec === rec);
    if (existing) {
      if (image) existing.image = image; // upgrade placeholder -> real poster
      existing.key = rec.key;
      existing.token = rec.posterToken;
      return;
    }
    rec.paintQueued = true;
    this.paintQueue.push({ rec, key: rec.key, image, token: rec.posterToken });
  }

  private processPaintQueue(): void {
    while (this.uploadsThisFrame < 1 && this.paintQueue.length > 0) {
      const entry = this.paintQueue.shift()!;
      const rec = entry.rec;
      rec.paintQueued = false;
      if (this.disposed || !this.list.includes(rec)) continue;
      if (rec.key !== entry.key) continue;
      if (rec.hasRealPoster) continue; // never paint placeholder (or stale) over a real poster
      this.commitPaint(rec, entry.image, rec.item);
    }
  }

  /** Load (+decode) a poster for a survivor/new record, then queue its paint. */
  private ensurePoster(rec: CardRecord): void {
    const item = rec.item;
    if (!item) return;
    const url = toW342PosterUrl(item.posterUrl);
    if (!url) {
      if (!rec.texReady) this.queuePaint(rec, null);
      return;
    }
    if (rec.hasRealPoster && rec.posterUrlAttempted === url) return;
    if (rec.posterUrlAttempted === url && (rec.paintQueued || rec.texReady)) return;
    const token = ++rec.posterToken;
    const keyAtLoad = rec.key;
    const cached = this.posterLoader.getCached(item.posterUrl);
    if (cached) {
      rec.posterUrlAttempted = url;
      void cached
        .decode()
        .catch(() => undefined)
        .then(() => {
          if (this.disposed || rec.posterToken !== token || rec.key !== keyAtLoad) return;
          if (!this.list.includes(rec)) return;
          this.queuePaint(rec, cached);
        });
      return;
    }
    if (!rec.texReady) this.queuePaint(rec, null);
    rec.posterUrlAttempted = url;
    const priority = Math.cos(rec.localPos.x / 9.6) + rec.localPos.z / 9.6;
    void this.posterLoader.load(rec.key, item.posterUrl, priority).then(async (res) => {
      if (this.disposed || rec.posterToken !== token || rec.key !== keyAtLoad) return;
      if (res.status !== 'loaded') return;
      try {
        await res.image.decode();
      } catch {
        // drawImage of a loaded image still works.
      }
      if (this.disposed || rec.posterToken !== token || rec.key !== keyAtLoad) return;
      if (!this.list.includes(rec)) return;
      this.queuePaint(rec, res.image);
    });
  }

  // ---- the one shared set-change path -----------------------------------

  syncCards(titles: StageTitle[], mode: SceneViewMode, compY: number): void {
    this.beginSetChange(titles, mode, compY, { full: true, recomputePositions: true });
  }

  get hasPendingWave(): boolean {
    return this.pendingSwaps.length > 0 || this.paintQueue.length > 0;
  }

  get hasDeferredPendings(): boolean {
    return this.pendingSwaps.some((p) => p.rec.swapPhase === 'deferred');
  }

  /** True when what is on the globe differs from the desired set. */
  hasDivergenceFrom(titles: readonly StageTitle[]): boolean {
    const displayed = new Set(this.list.map((c) => c.key));
    const desired = new Set(titles.map((t) => t.key));
    if (displayed.size !== desired.size) return true;
    for (const k of desired) if (!displayed.has(k)) return true;
    return this.pendingSwaps.length > 0;
  }

  setProtectKey(key: string | null): void {
    if (key === this.protectKey) return;
    this.protectKey = key;
    if (!key) return;
    // A newly selected/open card must never be swapped away: cancel its
    // pending swap and fade it back from wherever it currently is.
    const rec = this.cards.get(key);
    if (rec) this.cancelSwapFor(rec, true);
  }

  releaseDeferredAfter(ms: number): void {
    this.deferredReleaseAt = performance.now() + ms;
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  private cancelSwapFor(rec: CardRecord, resumeIn: boolean): PendingSwap | null {
    for (const p of this.pendingSwaps) {
      if (p.rec === rec && p.loadKey) this.posterLoader.cancel(p.loadKey);
    }
    this.pendingSwaps = this.pendingSwaps.filter((p) => p.rec !== rec);
    rec.swapFlipping = false;
    if (
      resumeIn &&
      (rec.swapPhase === 'out' || rec.swapPhase === 'awaitPaint' || rec.swapPhase === 'in')
    ) {
      // Content still shows the old poster: ease back in from current factors.
      rec.swapPhase = 'in';
      rec.swapT = 0;
      rec.swapFromOpacity = rec.swapOpacityFactor;
      rec.swapFromScale = rec.swapScaleFactor;
      this.pendingSwaps.push({
        rec,
        item: rec.item,
        image: null,
        ready: true,
        requestedAt: performance.now(),
        token: ++this.swapSeq,
        gentle: rec.swapGentle,
        delaySec: 0,
        frontSeen: true,
        waitBack: false,
        loadKey: null,
        loadStarted: true,
      });
      return this.pendingSwaps[this.pendingSwaps.length - 1];
    } else {
      rec.swapPhase = 'idle';
      rec.swapScaleFactor = 1;
      rec.swapOpacityFactor = 1;
      rec.swapYawExtra = 0;
    }
    return null;
  }

  private backness(rec: CardRecord): number {
    return rec.haze * 2 + Math.max(0, -rec.mesh.position.z) / 9;
  }

  private startSwapLoad(pending: PendingSwap): void {
    pending.loadStarted = true;
    if (pending.loadKey) {
      this.posterLoader.cancel(pending.loadKey);
      pending.loadKey = null;
    }
    pending.image = null;
    pending.ready = false;
    pending.requestedAt = performance.now();
    pending.token = ++this.swapSeq;
    const item = pending.item;
    if (!item) {
      pending.ready = true;
      return;
    }
    const url = toW342PosterUrl(item.posterUrl);
    if (!url) {
      pending.ready = true;
      return;
    }
    const cached = this.posterLoader.getCached(item.posterUrl);
    if (cached) {
      const token = pending.token;
      void cached
        .decode()
        .catch(() => undefined)
        .then(() => {
          if (this.disposed || pending.token !== token) return;
          pending.image = cached;
          pending.ready = true;
        });
      return;
    }
    const token = pending.token;
    pending.loadKey = `swap:${token}`;
    void this.posterLoader
      .load(`swap:${token}`, item.posterUrl, 0)
      .then(async (res) => {
        if (this.disposed || pending.token !== token) return;
        if (res.status === 'loaded') {
          try {
            await res.image.decode();
          } catch {
            // drawImage of a loaded image still works.
          }
          if (this.disposed || pending.token !== token) return;
          pending.image = res.image;
          pending.ready = true;
        } else {
          pending.ready = true;
        }
      })
      .catch(() => {
        pending.ready = true;
      });
  }

  /**
   * Stable-slot set change. Titles that stay keep their exact slot and are
   * not touched; a new title takes the slot of a title that leaves. Used by
   * reaction refresh, chat memory refresh, library edits, spin refresh,
   * previous picks, Galaxy/vault, person and category changes.
   */
  beginSetChange(
    titles: StageTitle[],
    mode: SceneViewMode,
    compY: number,
    opts: SetChangeOptions = {},
  ): void {
    if (opts.protectKey !== undefined) this.protectKey = opts.protectKey;
    if (opts.releaseAt !== undefined) this.deferredReleaseAt = opts.releaseAt;
    if (opts.onDone) this.onSetChangeDone = opts.onDone;
    void opts.compY;

    const protectKey = this.protectKey;
    const desiredKeys = new Set(titles.map((t) => t.key));
    const keepUrls = new Set<string>();
    for (const t of titles) {
      const u = toW342PosterUrl(t.posterUrl);
      if (u) keepUrls.add(u);
    }
    for (const c of this.list) {
      const u = toW342PosterUrl(c.item?.posterUrl);
      if (u) keepUrls.add(u);
    }

    // --- plan final slots -------------------------------------------------
    type PlanEntry = { rec: CardRecord; item: StageTitle | null; isNewRec: boolean };
    const bySlot = new Map<number, PlanEntry>();
    const assigned = new Set<CardRecord>();
    const protectedRec =
      protectKey && !desiredKeys.has(protectKey) ? this.cards.get(protectKey) : undefined;

    // Survivors (and the protected card) keep their exact slot/index.
    this.list.forEach((rec, slot) => {
      const isProtected = protectedRec === rec;
      const incoming = titles.find((t) => t.key === rec.key);
      if (isProtected) {
        bySlot.set(slot, { rec, item: rec.item, isNewRec: false });
        assigned.add(rec);
      } else if (incoming) {
        bySlot.set(slot, { rec, item: incoming, isNewRec: false });
        assigned.add(rec);
      }
    });

    // New titles take the slots of titles that leave, in slot order.
    const newTitles = titles.filter((t) => {
      const rec = this.cards.get(t.key);
      return !rec || !assigned.has(rec);
    });
    const freeSlots: number[] = [];
    this.list.forEach((rec, slot) => {
      if (!assigned.has(rec)) freeSlots.push(slot);
    });
    let newCursor = 0;
    for (const slot of freeSlots) {
      const rec = this.list[slot];
      if (newCursor < newTitles.length) {
        bySlot.set(slot, { rec, item: newTitles[newCursor], isNewRec: false });
        newCursor += 1;
      } else {
        bySlot.set(slot, { rec, item: null, isNewRec: false }); // retire
      }
      assigned.add(rec);
    }
    // Grow: acquire pooled/new records for leftover titles. When the
    // protected (open) card is retained it occupies a slot beyond the
    // desired set, so leftover titles are held over (applied when that
    // slot frees on close) instead of growing the globe past its count.
    const grown: PlanEntry[] = [];
    while (newCursor < newTitles.length) {
      if (protectedRec) break;
      const rec = this.createRecord(compY);
      const entry: PlanEntry = { rec, item: newTitles[newCursor], isNewRec: true };
      grown.push(entry);
      newCursor += 1;
    }

    const plan: PlanEntry[] = [];
    for (let slot = 0; slot < this.list.length; slot++) {
      const e = bySlot.get(slot);
      if (e) plan.push(e);
    }
    plan.push(...grown);
    const finalCount = plan.filter((e) => e.item).length;

    // --- apply plan -------------------------------------------------------
    const changed: Array<{ entry: PlanEntry; gentle: boolean }> = [];
    const keptSurvivorPendings: PendingSwap[] = [];
    let rank = 0;
    for (const entry of plan) {
      const { rec, item } = entry;
      if (entry.isNewRec) {
        rec.index = this.list.length; // provisional; fixed below
        this.list.push(rec);
        rec.bobPhase = seeded(rank * 43 + 8) * 6.283;
        rec.bobSpeed = 0.32 + seeded(rank * 41 + 6) * 0.35;
        assignCardPosition(rec, rank, Math.max(finalCount, 1), mode, compY);
        if (opts.globeQuat) {
          rec.mesh.position.copy(rec.localPos).applyQuaternion(opts.globeQuat);
          rec.mesh.position.y += compY;
          rec.vel.set(0, 0, 0);
        } else {
          rec.mesh.position.copy(rec.introStart);
        }
        rec.op = 0;
        rec.scale = 0.85;
        changed.push({ entry, gentle: false });
      } else if (opts.recomputePositions && item) {
        assignCardPosition(rec, rank, Math.max(finalCount, 1), mode, compY);
      }
      if (item) {
        rank += 1;
        const stays = rec.key === item.key && !entry.isNewRec;
        const displayedBefore = rec.key;
        rec.index = this.list.indexOf(rec);
        if (!stays) {
          const gentle =
            item.key === opts.priorityKey ||
            displayedBefore === opts.priorityKey ||
            displayedBefore === protectKey;
          if (entry.isNewRec) {
            // Brand-new slot: identity is known up front; the poster itself
            // arrives through the paint queue / swap load below.
            rec.key = item.key;
            rec.item = item;
            rec.mesh.userData.key = item.key;
            this.cards.set(item.key, rec);
          }
          // Existing slot: keep displaying the old item until the swap lands.
          changed.push({ entry, gentle });
        } else {
          rec.item = item;
          // Survivor: untouched slot/content; only refresh its poster if the
          // URL changed, and drop any now-obsolete pending swap for it.
          const existing = this.pendingSwaps.find((p) => p.rec === rec);
          if (existing && existing.item?.key === item.key) {
            // In-flight swap already heading to this exact title: keep it
            // (and its progress) instead of cancelling into a freeze.
            keptSurvivorPendings.push(existing);
          } else if (existing) {
            const resume = this.cancelSwapFor(rec, true);
            if (resume) keptSurvivorPendings.push(resume);
          }
          this.ensurePoster(rec);
        }
      } else if (!entry.isNewRec) {
        // Slot with no incoming title: schedule it to ease out and retire
        // to the pool (Galaxy 24 -> Vault 14 -> person 8 must shrink).
        changed.push({ entry, gentle: false });
      }
    }
    this.list.forEach((c, i) => (c.index = i));

    // --- schedule swaps for changed slots ---------------------------------
    const priorityOf = (c: { entry: PlanEntry }): number => {
      if (c.entry.item?.key === opts.priorityKey) return 3;
      return 0;
    };
    const sorted = [...changed].sort((a, b) => {
      const pa = priorityOf(a);
      const pb = priorityOf(b);
      if (pa !== pb) return pb - pa;
      return this.backness(b.entry.rec) - this.backness(a.entry.rec);
    });

    const immediateBudget = opts.limited ? 6 : Number.POSITIVE_INFINITY;
    let immediateUsed = 0;
    const ordered: Array<{ c: (typeof changed)[number]; waitBack: boolean }> = [];
    for (const c of sorted) {
      if (opts.limited && immediateUsed >= immediateBudget) {
        ordered.push({ c, waitBack: true });
      } else {
        ordered.push({ c, waitBack: false });
        immediateUsed += 1;
      }
    }

    const freshPendings: PendingSwap[] = [];
    const handled = new Set<CardRecord>();
    let seq = 0;
    for (const { c, waitBack } of ordered) {
      const { entry, gentle } = c;
      const rec = entry.rec;
      handled.add(rec);
      const targetItem = entry.item;
      const delaySec = waitBack ? 0 : seq * STAGGER;
      seq += 1;

      const existing = this.pendingSwaps.find((p) => p.rec === rec);
      if (existing && existing.item?.key === targetItem?.key) {
        // Same target already in flight: keep its progress (interruptible).
        existing.gentle = gentle;
        existing.waitBack = waitBack;
        if (!opts.deferred && rec.swapPhase === 'deferred') rec.swapPhase = 'wait';
        if (!waitBack && rec.swapPhase === 'waitBack') rec.swapPhase = 'wait';
        existing.delaySec = Math.max(existing.delaySec, 0);
        freshPendings.push(existing);
        continue;
      }
      if (existing) {
        // Retarget from the current visual state: no jump in any factor.
        const wasIn = rec.swapPhase === 'in' || rec.swapPhase === 'awaitPaint';
        existing.item = targetItem;
        existing.gentle = gentle;
        existing.waitBack = waitBack;
        rec.swapGentle = gentle;
        if (opts.deferred) {
          rec.swapPhase = 'deferred';
        } else if (wasIn) {
          rec.swapPhase = 'out';
          rec.swapT = 0;
          rec.swapFromOpacity = rec.swapOpacityFactor;
          rec.swapFromScale = rec.swapScaleFactor;
          rec.swapYawExtra = driftStart(rec);
        } else if (rec.swapPhase === 'idle') {
          rec.swapPhase = waitBack ? 'waitBack' : 'wait';
        } else if (!opts.deferred && rec.swapPhase === 'deferred') {
          rec.swapPhase = waitBack ? 'waitBack' : 'wait';
        }
        existing.delaySec = delaySec;
        if (opts.deferred) {
          if (existing.loadKey) {
            this.posterLoader.cancel(existing.loadKey);
            existing.loadKey = null;
          }
          existing.loadStarted = false;
          existing.ready = false;
          existing.image = null;
        } else {
          this.startSwapLoad(existing);
        }
        freshPendings.push(existing);
        continue;
      }
      const pending: PendingSwap = {
        rec,
        item: targetItem,
        image: null,
        ready: false,
        requestedAt: performance.now(),
        token: 0,
        gentle,
        delaySec,
        frontSeen: false,
        waitBack,
        loadKey: null,
        loadStarted: false,
      };
      rec.swapGentle = gentle;
      rec.swapPhase = opts.deferred
        ? 'deferred'
        : entry.isNewRec
          ? 'awaitPaint' // fades in as soon as its first paint lands
          : waitBack
            ? 'waitBack'
            : 'wait';
      if (entry.isNewRec) {
        rec.swapOpacityFactor = 0;
        rec.swapScaleFactor = 0.85;
        rec.swapYawExtra = 0;
      }
      rec.swapT = 0;
      rec.swapFromOpacity = rec.swapOpacityFactor;
      rec.swapFromScale = rec.swapScaleFactor;
      rec.swapFlipping = true;
      if (!opts.deferred) this.startSwapLoad(pending);
      freshPendings.push(pending);
    }
    // Pendings for slots no longer changing (e.g. became survivors) were
    // cancelled above; pendings for slots absent from the plan are dropped
    // with their factors restored smoothly via cancelSwapFor.
    for (const p of [...this.pendingSwaps]) {
      if (
        !freshPendings.includes(p) &&
        !keptSurvivorPendings.includes(p) &&
        !handled.has(p.rec)
      ) {
        const resume = this.cancelSwapFor(p.rec, true);
        if (resume) freshPendings.push(resume);
      }
    }
    this.pendingSwaps = [...new Set([...freshPendings, ...keptSurvivorPendings])];

    // New records need their first paint queued (placeholder or real poster).
    for (const entry of grown) {
      this.ensurePoster(entry.rec);
    }

    this.posterLoader.evictUnused(keepUrls);
    this.badgeRects = this.list.map(() => ({ x: 0, y: 0, hw: 0, hh: 0 }));
    this.badgePayload = [];
    this.lastBadgeSignature = '';
    if (this.pendingSwaps.length === 0 && this.onSetChangeDone) {
      const done = this.onSetChangeDone;
      this.onSetChangeDone = null;
      done();
    }
  }

  private applySwapContent(pending: PendingSwap): void {
    const rec = pending.rec;
    const item = pending.item;
    if (!item) return; // retire handled by caller
    if (rec.key && this.cards.get(rec.key) === rec) this.cards.delete(rec.key);
    this.posterLoader.cancel(rec.key);
    rec.key = item.key;
    rec.item = item;
    rec.mesh.userData.key = item.key;
    this.cards.set(item.key, rec);
    const url = toW342PosterUrl(item.posterUrl);
    rec.posterUrlAttempted = pending.image ? url : null;
    rec.posterToken += 1;
    this.paintQueue = this.paintQueue.filter((e) => e.rec !== rec);
    rec.paintQueued = false;
    this.commitPaint(rec, pending.image, item);
    if (!pending.image) {
      // Placeholder shown after the timeout/failure; load the real poster.
      rec.posterUrlAttempted = null;
      this.ensurePoster(rec);
    }
  }

  private processSwaps(realDt: number): void {
    if (this.pendingSwaps.length === 0) return;
    const reduced = this.reducedMotion;
    const outDur = reduced ? SWAP_OUT_REDUCED : SWAP_OUT;
    const inDur = reduced ? SWAP_IN_REDUCED : SWAP_IN;
    const now = performance.now();
    const toRetire: CardRecord[] = [];

    for (const pending of [...this.pendingSwaps]) {
      const rec = pending.rec;
      if (!this.list.includes(rec)) {
        this.pendingSwaps = this.pendingSwaps.filter((p) => p !== pending);
        continue;
      }
      if (
        this.protectKey &&
        rec.key === this.protectKey &&
        rec.swapPhase !== 'deferred' &&
        pending.item?.key !== this.protectKey
      ) {
        // Open card: never swap its poster away.
        this.cancelSwapFor(rec, true);
        continue;
      }
      if (!pending.ready && now - pending.requestedAt > POSTER_TIMEOUT_MS) {
        pending.ready = true;
        pending.image = null; // placeholder after 1.5 s
      }

      switch (rec.swapPhase) {
        case 'deferred': {
          if (!this.protectKey && this.deferredReleaseAt > 0 && now >= this.deferredReleaseAt) {
            rec.swapPhase = pending.waitBack ? 'waitBack' : 'wait';
            if (!pending.loadStarted) this.startSwapLoad(pending);
          }
          break;
        }
        case 'waitBack': {
          // Reaction excess only swaps once it has turned to the back;
          // cards already at the back at plan time don't count toward the
          // ~6 immediate changes, so they must come front first. Bounded:
          // reduced motion has no auto-spin, so release by time instead of
          // depending on user rotation forever.
          if (rec.haze < 0.42 && rec.mesh.position.z > -2.5) pending.frontSeen = true;
          const backBudgetMs = reduced ? 1200 : 12000;
          const timedOut = now - pending.requestedAt > backBudgetMs;
          if (
            timedOut ||
            (pending.frontSeen && (rec.haze >= BACK_HAZE || rec.mesh.position.z < -2.5))
          ) {
            rec.swapPhase = 'wait';
            pending.delaySec = 0;
          }
          break;
        }
        case 'wait': {
          pending.delaySec -= realDt;
          if (pending.delaySec <= 0) {
            rec.swapPhase = 'out';
            rec.swapT = 0;
            rec.swapFromOpacity = rec.swapOpacityFactor;
            rec.swapFromScale = rec.swapScaleFactor;
          }
          break;
        }
        case 'out': {
          rec.swapT += realDt / outDur;
          const p = easeInOut(Math.min(1, rec.swapT));
          const scaleEnd = reduced ? rec.swapFromScale : pending.gentle ? 0.9 : 0.8;
          const yawEnd = reduced ? 0 : pending.gentle ? 0.12 : 0.22;
          rec.swapOpacityFactor = rec.swapFromOpacity * (1 - p);
          rec.swapScaleFactor = rec.swapFromScale + (scaleEnd - rec.swapFromScale) * p;
          rec.swapYawExtra = yawEnd * p;
          if (rec.swapT >= 1) {
            if (pending.item === null) {
              toRetire.push(rec);
              this.pendingSwaps = this.pendingSwaps.filter((p) => p !== pending);
            } else if (pending.ready) {
              if (this.uploadsThisFrame < 1) {
                this.applySwapContent(pending);
                rec.swapPhase = 'in';
                rec.swapT = 0;
                rec.swapFromOpacity = 0;
                rec.swapFromScale = reduced ? 1 : pending.gentle ? 0.9 : 0.8;
                rec.swapYawExtra = reduced ? 0 : pending.gentle ? 0.12 : 0.22;
              } else {
                rec.swapPhase = 'awaitPaint';
              }
            } else {
              rec.swapPhase = 'awaitPaint'; // hold faded out until poster ready
            }
          }
          break;
        }
        case 'awaitPaint': {
          if (pending.item === null) {
            toRetire.push(rec);
            this.pendingSwaps = this.pendingSwaps.filter((p) => p !== pending);
          } else if (rec.key === pending.item.key && rec.texReady) {
            // New slot whose first paint came through the paint queue.
            rec.swapPhase = 'in';
            rec.swapT = 0;
            rec.swapFromOpacity = rec.swapOpacityFactor;
            rec.swapFromScale = rec.swapScaleFactor;
          } else if (pending.ready && this.uploadsThisFrame < 1) {
            this.applySwapContent(pending);
            rec.swapPhase = 'in';
            rec.swapT = 0;
            rec.swapFromOpacity = 0;
            rec.swapFromScale = reduced ? 1 : pending.gentle ? 0.9 : 0.8;
            rec.swapYawExtra = reduced ? 0 : pending.gentle ? 0.12 : 0.22;
          }
          break;
        }
        case 'in': {
          const span = Math.max(0.05, 1 - rec.swapFromOpacity);
          rec.swapT += realDt / (inDur * span);
          const p = easeInOut(Math.min(1, rec.swapT));
          rec.swapOpacityFactor = rec.swapFromOpacity + (1 - rec.swapFromOpacity) * p;
          rec.swapScaleFactor = rec.swapFromScale + (1 - rec.swapFromScale) * p;
          rec.swapYawExtra *= 1 - p;
          if (rec.swapT >= 1) {
            rec.swapOpacityFactor = 1;
            rec.swapScaleFactor = 1;
            rec.swapYawExtra = 0;
            rec.swapPhase = 'idle';
            rec.swapFlipping = false;
            this.pendingSwaps = this.pendingSwaps.filter((p) => p !== pending);
          }
          break;
        }
        default:
          this.pendingSwaps = this.pendingSwaps.filter((p) => p !== pending);
          break;
      }
      rec.swapFlipping = rec.swapPhase !== 'idle';
    }

    for (const rec of toRetire) this.retireRecord(rec);
    if (toRetire.length > 0) this.rebuildActiveMeshes();
    if (this.pendingSwaps.length === 0 && this.onSetChangeDone) {
      const done = this.onSetChangeDone;
      this.onSetChangeDone = null;
      done();
    }
  }

  // Back-compat wrappers for the old wave API (scene now uses beginSetChange).
  cancelWaveSwap(): void {
    for (const p of [...this.pendingSwaps]) this.cancelSwapFor(p.rec, true);
    this.pendingSwaps = [];
    this.onSetChangeDone = null;
  }

  beginWaveSwap(
    titles: StageTitle[],
    mode: SceneViewMode,
    compY: number,
    reduced: boolean,
    onDone?: () => void,
  ): void {
    this.reducedMotion = reduced;
    this.beginSetChange(titles, mode, compY, { full: true, onDone });
  }

  refreshIntroStarts(compY: number): void {
    for (const c of this.list) {
      const m = 3.0 / Math.max(1, c.localPos.length());
      c.introStart.set(c.localPos.x * m, compY + c.localPos.y * m, c.localPos.z * m);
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
    if (this.hasPrevQuat) {
      const dot = Math.min(1, Math.abs(params.globeQuat.dot(this.prevQuat)));
      this.quatDelta = 2 * Math.acos(dot);
    } else {
      this.quatDelta = 1;
      this.hasPrevQuat = true;
    }
    // Rotate current mesh positions (and spring velocities) by this frame's
    // globe delta so the visual follows user rotation directly. The sphere
    // is a true sphere (no flattening), so this is a plain rigid rotation
    // about the centre: posters land exactly on target with no creep after
    // the spin ends, in every orientation.
    if (this.quatDelta > 0.00001) {
      this.dqInv.copy(this.prevQuat).invert();
      this.dqQuat.copy(params.globeQuat).multiply(this.dqInv);
      this.centreTmp.set(0, params.compY, 0);
      for (let i = 0; i < this.list.length; i++) {
        const c = this.list[i];
        c.mesh.position.sub(this.centreTmp);
        c.mesh.position.applyQuaternion(this.dqQuat);
        c.mesh.position.add(this.centreTmp);
        c.vel.applyQuaternion(this.dqQuat);
      }
    }
    this.prevQuat.copy(params.globeQuat);
    for (let i = 0; i < this.list.length; i++) {
      const c = this.list[i];
      const bob = Math.sin(params.elapsed * c.bobSpeed + c.bobPhase) * 0.045;
      const basePos = isVault && c.vaultLocalPos ? c.vaultLocalPos : c.localPos;
      this.scratch.copy(basePos).multiplyScalar(params.spread).applyQuaternion(params.globeQuat);
      this.scratch2.copy(this.scratch);
      const localLen = Math.max(0.001, this.scratch2.length());

      c.targetPos.set(this.scratch.x, params.compY + this.scratch.y + bob, this.scratch.z);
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
    if (this.badgeRects.length !== this.list.length) {
      this.badgeRects = this.list.map(() => ({ x: 0, y: 0, hw: 0, hh: 0 }));
    }
    for (let i = 0; i < this.list.length; i++) {
      const c = this.list[i];
      // Include not-yet-painted records so their posters are clickable
      // immediately after load (raycast ignores mesh.visible; the click
      // picker in controls decides what is acceptable).
      if ((c.targetOpacity > 0.02 || c.op > 0.02) && c.key) {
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
    reduced?: boolean;
  }): void {
    this.reducedMotion = params.reduced ?? this.reducedMotion;
    this.uploadsThisFrame = 0;
    this.processSwaps(params.realDt);
    this.processPaintQueue();
    const kVis = 1 - Math.exp(-6 * params.realDt);
    const kHover = 1 - Math.exp(-11 * params.realDt);
    // Critically damped spring toward the target: velocity starts at zero
    // on every re-layout (set/person/back changes) so posters glide with no
    // first-frame jump, integrated by real elapsed time (frame-rate
    // independent). Globe rotation itself was already applied directly to
    // position+velocity in computeTargets, so the spring only carries the
    // re-layout/bob residual.
    const omega = params.reduced ? 12 : 3.4;
    const springSteps = Math.max(1, Math.min(24, Math.ceil(params.realDt / 0.008)));
    const sh = params.realDt / springSteps;

    for (let i = 0; i < this.list.length; i++) {
      const c = this.list[i];
      let introEase = 1;
      if (params.introActive) {
        const lp = Math.min(1, Math.max(0, (params.introElapsed - (i % 6) * 0.05) / 1.05));
        introEase = 1 - Math.pow(1 - lp, 3);
        c.mesh.position.lerpVectors(c.introStart, c.targetPos, introEase);
        c.vel.set(0, 0, 0);
      } else {
        for (let s = 0; s < springSteps; s++) {
          this.posTmp.copy(c.targetPos).sub(c.mesh.position);
          c.vel.addScaledVector(this.posTmp, omega * omega * sh);
          c.vel.addScaledVector(c.vel, -2 * omega * sh);
          c.mesh.position.addScaledVector(c.vel, sh);
        }
      }
      c.op += (c.targetOpacity - c.op) * kVis;
      const isHovered =
        (params.hoveredKey === c.key || params.highlightKey === c.key) && c.targetOpacity > 0.16;
      c.hover += ((isHovered ? 1 : 0) - c.hover) * kHover;
      const ts =
        params.posterScaleBase *
        c.targetScale *
        (0.35 + 0.65 * introEase) *
        (1 + c.hover * 0.08) *
        (c.swapScaleFactor ?? 1);
      c.scale += (ts - c.scale) * kHover;
      c.mesh.scale.setScalar(Math.max(0.001, c.scale));
      const visOp = c.awaitingPaint ? 0 : c.op;
      c.mesh.visible = visOp > 0.01 && (c.swapOpacityFactor ?? 1) > 0.01;

      const yaw =
        c.targetYaw * (1 - c.hover * 0.85) +
        Math.sin(params.elapsed * 0.4 + c.bobPhase) * 0.02 * (1 - c.hover) +
        (isHovered ? params.pointerSmooth.x * 0.1 * c.hover : 0) +
        (c.swapYawExtra ?? 0);
      c.mesh.rotation.set(
        isHovered ? -params.pointerSmooth.y * 0.08 * c.hover : 0,
        yaw,
        Math.sin(params.elapsed * 0.35 + c.bobPhase) * 0.015,
      );
      c.material.opacity = visOp * (c.swapOpacityFactor ?? 1);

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
      c.shadowMaterial.opacity = visOp * (c.swapOpacityFactor ?? 1) * 0.38;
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
      if (this.badgeRects.length !== this.list.length) {
        this.badgeRects = this.list.map(() => ({ x: 0, y: 0, hw: 0, hh: 0 }));
      }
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
    for (const rec of new Set([...this.cards.values(), ...this.pool, ...this.list])) {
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

function driftStart(rec: CardRecord): number {
  return rec.swapYawExtra;
}
