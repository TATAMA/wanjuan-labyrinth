/**
 * M2.10 view interfaces. A renderer turns simulation state into pixels; it never changes the simulation.
 *   - EntityView: one actor (player / enemy / boss). Created when the actor appears, update()d every rendered frame with a fresh
 *     EntityState, told about one-off moments (hit, attack, dodge, death, statusChanged, squash) through playEvent(), destroyed
 *     when the actor is gone.
 *   - Renderer: a factory for EntityViews plus the mode name. '2d' = Phaser sprites (today), 'null' = draws nothing (tests,
 *     headless), 'billboard' / '3d' = future (see docs/ARCHITECTURE.md for the contract they must fulfil).
 */
import type { EntityEvent } from '../sim/events';
import type { EntityState } from '../sim/snapshot';
import type { AssetManifest } from './manifest';

export type RenderMode = '2d' | 'null' | 'billboard' | '3d';

export interface ViewContext {
  nowMs: number;     // presentation clock (ms) for idle breathing, blinking etc. - never fed back into the sim
  debug: boolean;    // F3 overlay on (show true hitboxes)
  softHitFlash?: boolean;  // 巨型書 (2026-12-24): warm parchment hurt tint instead of the solid white fill flash
}

export interface EntityView {
  readonly id: number;
  update(s: EntityState, dtMs: number, ctx: ViewContext): void;
  /** Visual springs etc. advanced at the sim's mid-step feel tick (frozen during hit-stop / pauses). */
  tick(s: EntityState, dtMs: number): void;
  playEvent(e: EntityEvent): void;
  /** Debug / test readout (e.g. squash scale). */
  info(): { sy: number; spring: number; [k: string]: unknown };
  destroy(): void;
  /** M2.12 optional death ghost: called once when the sim has removed this actor after a 'death' event. Return true to keep the view
   *  alive as a purely visual ghost (it is then driven by updateDeath until that returns true = finished, and destroyed). The ghost never
   *  touches the sim: no collision, no input lock, no timing. */
  startDeath?(last: EntityState, ctx: ViewContext): boolean;
  updateDeath?(dtMs: number, ctx: ViewContext): boolean;
}

export interface Renderer {
  readonly mode: RenderMode;
  readonly manifest: AssetManifest;
  createView(s: EntityState): EntityView;
}
