/**
 * M2.8 "game feel" helpers (pure, no Phaser). Concepts adapted from Game DNA (MIT, github.com/lucemia/game-dna):
 * squash & stretch about the feet, draining HP bar (loss segment that holds then drains), and a damage-number format.
 * Our own TypeScript re-implementation; no code copied. See CREDITS.md.
 */
import type { FeelTuning } from './tuning';

/** A damped spring on the vertical scale of one actor. Visual only: hitboxes and positions never read it. */
export class Squash {
  s = 0;      // deviation of scale-y from 1 (negative = flattened)
  v = 0;
  crouch = 0; // held crouch (enemy wind-up), 0..1

  /** Positive = stretch tall, negative = squash flat. */
  kick(amount: number): void { this.v += amount * 18; this.s += amount * 0.35; }

  update(dtMs: number, t: FeelTuning['squash']): void {
    const dt = Math.min(0.05, dtMs / 1000);
    const a = -t.stiffness * this.s - t.damping * this.v;
    this.v += a * dt;
    this.s += this.v * dt;
    if (Math.abs(this.s) < 1e-4 && Math.abs(this.v) < 1e-3) { this.s = 0; this.v = 0; }
    this.s = Math.max(-0.45, Math.min(0.45, this.s));
  }

  /** Scale y for drawing; scale x = 1 / sy (area preserved, reads as soft mass). */
  sy(t: FeelTuning['squash'], nowMs: number, phase: number, moving: boolean): number {
    if (!t.enabled) return 1;
    const breath = moving ? 0 : Math.sin((nowMs / t.breathMs) * Math.PI * 2 + phase) * t.breathAmp;
    return Math.max(0.55, 1 + this.s + breath - this.crouch * t.windupCrouch);
  }
}

/** Boss bar fill + pale loss segment: drops at once, the loss holds, then drains. Hits during the hold merge into one chunk. */
export class DrainBar {
  loss = -1;
  hold = 0;
  flash = 0;
  update(hp: number, maxHp: number, dtMs: number, t: FeelTuning['boss']): void {
    if (this.loss < 0 || hp > this.loss) { this.loss = hp; return; }
    this.flash = Math.max(0, this.flash - dtMs);
    if (this.hold > 0) { this.hold -= dtMs; return; }
    this.loss = Math.max(hp, this.loss - maxHp * t.lossDrainPerSec * (dtMs / 1000));
  }
  hit(t: FeelTuning['boss']): void { this.hold = t.lossHoldMs; this.flash = 120; }
}

/** Damage number text: 0.65 -> "0.7", 1.95 -> "2", 12.4 -> "12". */
export function fmtDamage(v: number): string {
  if (v >= 9.95) return String(Math.round(v));
  const r = Math.round(v * 10) / 10;
  return r % 1 === 0 ? String(r) : r.toFixed(1);
}
