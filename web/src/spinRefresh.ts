// Spin-to-refresh charge: all tuning lives here.
// The charge accumulates ONLY from direct user input angle (wheel / drag /
// touch / held keys) while the recent angular speed stays high. Auto-spin
// and post-release inertia never feed this tracker.
export const SPIN = {
  /** Full turns of continuous fast spinning needed for one refresh. */
  FULL_TURNS: 2.5,
  /** A pause longer than this breaks continuity and starts the drain. */
  MAX_PAUSE_MS: 350,
  /** Recent angular speed (rad/s, over SPEED_WINDOW_MS) needed to charge. */
  MIN_SPEED_RAD_PER_SEC: 0.95,
  /** Rolling window used to estimate recent angular speed. */
  SPEED_WINDOW_MS: 300,
  /** Blob glow/stretch + progress ring appear from this charge. */
  FEEDBACK_THRESHOLD: 0.35,
  /** Fresh picks are prefetched from this charge. */
  PREFETCH_THRESHOLD: 0.5,
  /** After one refresh, this long before charging may resume. */
  COOLDOWN_MS: 1500,
  /** Exponential drain rate (1/s) once input pauses past MAX_PAUSE_MS. */
  DRAIN_RATE_PER_SEC: 2.0,
} as const;

export const SPIN_FULL_ANGLE_RAD = SPIN.FULL_TURNS * Math.PI * 2;
export const SPIN_EXCLUDE_CAP = 400;
export const SPIN_PREVIOUS_SETS_KEPT = 5;
export const SPIN_PREVIOUS_BUTTON_MS = 8000;

export type SpinTrackerCallbacks = {
  isEnabled: () => boolean;
  onCharge: (charge: number) => void;
  onPrefetch: () => void;
  onTrigger: () => void;
};

export class SpinChargeTracker {
  charge = 0;
  triggerCount = 0;
  prefetchCount = 0;
  /** Rad/s estimated over the rolling window (debug/telemetry). */
  speedRadPerSec = 0;

  private accumulatedRad = 0;
  private samples: { t: number; a: number }[] = [];
  private lastFeedAt = 0;
  private cooldownUntil = 0;
  private prefetchedThisCharge = false;
  private lastEmittedCharge = -1;
  private opts: SpinTrackerCallbacks;

  constructor(opts: SpinTrackerCallbacks) {
    this.opts = opts;
  }

  private emitCharge(): void {
    if (Math.abs(this.charge - this.lastEmittedCharge) < 0.0005) return;
    this.lastEmittedCharge = this.charge;
    this.opts.onCharge(this.charge);
  }

  /** Feed absolute angle travelled by one direct user-input step. */
  feed(angleAbsRad: number, nowMs: number): void {
    if (!Number.isFinite(angleAbsRad) || angleAbsRad <= 0) return;
    if (!this.opts.isEnabled()) {
      this.reset();
      return;
    }
    if (nowMs < this.cooldownUntil) return;

    const gapMs = this.lastFeedAt > 0 ? nowMs - this.lastFeedAt : 0;
    if (gapMs > 1200) {
      // Long pause (tick() could not drain meanwhile): continuity is gone.
      // Shorter pauses drain smoothly via tick() instead of a hard reset.
      this.samples = [];
      this.accumulatedRad = 0;
      this.charge = 0;
      this.prefetchedThisCharge = false;
      this.speedRadPerSec = 0;
    } else if (gapMs > SPIN.MAX_PAUSE_MS) {
      this.samples = [];
      this.speedRadPerSec = 0;
    }
    this.lastFeedAt = nowMs;

    this.samples.push({ t: nowMs, a: angleAbsRad });
    const windowStart = nowMs - SPIN.SPEED_WINDOW_MS;
    while (this.samples.length > 0 && this.samples[0].t < windowStart) this.samples.shift();
    let windowAngle = 0;
    for (const s of this.samples) windowAngle += s.a;
    const spanSec = Math.max(0.05, (nowMs - this.samples[0].t) / 1000);
    this.speedRadPerSec = windowAngle / spanSec;

    if (this.speedRadPerSec >= SPIN.MIN_SPEED_RAD_PER_SEC) {
      this.accumulatedRad += angleAbsRad;
    } else {
      this.accumulatedRad = Math.max(0, this.accumulatedRad - angleAbsRad * 0.5);
    }

    this.charge = Math.min(1, this.accumulatedRad / SPIN_FULL_ANGLE_RAD);

    if (this.charge >= SPIN.PREFETCH_THRESHOLD && !this.prefetchedThisCharge) {
      this.prefetchedThisCharge = true;
      this.prefetchCount += 1;
      this.opts.onPrefetch();
    }

    if (this.charge >= 1) {
      this.accumulatedRad = 0;
      this.charge = 0;
      this.samples = [];
      this.speedRadPerSec = 0;
      this.prefetchedThisCharge = false;
      this.cooldownUntil = nowMs + SPIN.COOLDOWN_MS;
      this.triggerCount += 1;
      this.emitCharge();
      this.opts.onTrigger();
      return;
    }
    this.emitCharge();
  }

  /** Per-frame housekeeping: drain smoothly when input slows or stops. */
  tick(nowMs: number, dtSec: number): void {
    if (dtSec <= 0) return;
    if (!this.opts.isEnabled()) {
      if (this.charge > 0) this.reset();
      return;
    }
    if (this.accumulatedRad <= 0) {
      if (this.charge !== 0) {
        this.charge = 0;
        this.emitCharge();
      }
      return;
    }
    const idleForMs = nowMs - this.lastFeedAt;
    // Drain only once the pause exceeds the continuity window; slow (but
    // continuous) input is handled by the speed gate in feed().
    const rate = idleForMs > SPIN.MAX_PAUSE_MS ? SPIN.DRAIN_RATE_PER_SEC : 0;
    if (rate > 0) {
      this.accumulatedRad *= Math.exp(-rate * dtSec);
      if (this.accumulatedRad < SPIN_FULL_ANGLE_RAD * 0.002) {
        this.accumulatedRad = 0;
        this.samples = [];
        this.speedRadPerSec = 0;
        this.prefetchedThisCharge = false;
      }
      this.charge = Math.min(1, this.accumulatedRad / SPIN_FULL_ANGLE_RAD);
      if (this.charge < SPIN.PREFETCH_THRESHOLD) this.prefetchedThisCharge = false;
      this.emitCharge();
    }
    // Prune stale speed samples even while idle.
    if (this.samples.length > 0 && nowMs - this.samples[0].t > SPIN.SPEED_WINDOW_MS) {
      const start = nowMs - SPIN.SPEED_WINDOW_MS;
      while (this.samples.length > 0 && this.samples[0].t < start) this.samples.shift();
      if (this.samples.length === 0) this.speedRadPerSec = 0;
    }
  }

  reset(): void {
    this.accumulatedRad = 0;
    this.charge = 0;
    this.samples = [];
    this.speedRadPerSec = 0;
    this.prefetchedThisCharge = false;
    this.emitCharge();
  }

  cooldownRemainingMs(nowMs: number): number {
    return Math.max(0, this.cooldownUntil - nowMs);
  }

  debugState(nowMs: number): {
    accumulatedRad: number;
    sampleCount: number;
    cooldownRemainingMs: number;
    lastFeedAgeMs: number;
  } {
    return {
      accumulatedRad: this.accumulatedRad,
      sampleCount: this.samples.length,
      cooldownRemainingMs: this.cooldownRemainingMs(nowMs),
      lastFeedAgeMs: this.lastFeedAt > 0 ? nowMs - this.lastFeedAt : -1,
    };
  }
}
