/**
 * M2.10 gameplay event bus. The simulation never touches a sprite: whenever something happens that a player should SEE or HEAR
 * it emits one of these events; renderers / HUD / audio subscribe. Delivery is synchronous and in emit order, so a listener runs
 * inside the same simulation step that caused it (the 2D view relies on that to stay frame-identical with the pre-M2.10 build).
 *
 * Positions are world units (px on the 800x480 room plane, y down); `z` is height above the floor (0 today) for a 2.5D/3D view.
 * Entity ids: 0 = the player, >0 = enemies (Enemy.id).
 */
import type { StatusId } from '../tuning';

export type EntityEvent =
  /** An entity took damage (after shields / god mode). style picks the damage-number look. */
  | { type: 'hit'; id: number; x: number; y: number; z: number; amount: number; style: 'hit' | 'big' | 'dot' | 'player'; color: string; tag: string; squash: number }
  /** Player swing / shot started (aim angle in radians, 0 = +x). */
  | { type: 'attack'; id: number; angle: number; weapon: string; stretch: number }
  /** Player roll started (direction unit vector). */
  | { type: 'dodge'; id: number; dx: number; dy: number }
  /** Entity died / was removed by a kill. */
  | { type: 'death'; id: number; x: number; y: number; kind: string }
  /** A status was added, refreshed or removed on an entity. */
  | { type: 'statusChanged'; id: number; status: StatusId; on: boolean }
  /** Enemy wind-up hop (charger lunge etc.): squash kick on the actor. */
  | { type: 'squash'; id: number; amount: number }
  /** Mid-step tick for visual springs (emitted after enemies moved, before enemy bolts) - views may ignore it. */
  | { type: 'feelTick'; dtMs: number };

export type FxEvent =
  | { type: 'floatText'; x: number; y: number; text: string; color: string }
  | { type: 'spark'; x: number; y: number }
  | { type: 'burst'; x: number; y: number; r: number; color: number }
  | { type: 'ring'; x: number; y: number; r0: number; r1: number; ms: number; color: number }
  | { type: 'slash'; a: number; arc: number; r0: number; r1: number; ms: number; color: number; w: number }
  | { type: 'fan'; a: number; spread: number; len: number }
  | { type: 'shake'; ms: number; intensity: number }
  | { type: 'sound'; freq: number; ms: number; wave: OscillatorType; vol: number; slideTo?: number };

export type UiEvent =
  | { type: 'banner'; text: string }
  /** The room / floor changed: redraw the backdrop + minimap. */
  | { type: 'roomChanged' }
  | { type: 'minimapChanged' }
  | { type: 'doorsChanged' }
  | { type: 'heartsChanged' }
  | { type: 'cardsChanged' }
  | { type: 'pocketChanged' }
  | { type: 'bagChanged' }
  | { type: 'choiceOpened' }
  | { type: 'choiceClosed' }
  | { type: 'runReset' }
  /** Room left / reset: every entity view and pending damage number goes away. */
  | { type: 'entitiesCleared' }
  | { type: 'panelsClosed' }
  | { type: 'victory' }
  | { type: 'died' };

export type SimEvent = EntityEvent | FxEvent | UiEvent;
export type SimEventType = SimEvent['type'];

type Handler = (e: SimEvent) => void;

export class EventBus {
  private handlers: Handler[] = [];
  /** Count per event type since construction (tests + debugging). */
  readonly counts: Partial<Record<SimEventType, number>> = {};

  on(h: Handler): () => void {
    this.handlers.push(h);
    return () => { this.handlers = this.handlers.filter((x) => x !== h); };
  }

  emit(e: SimEvent): void {
    this.counts[e.type] = (this.counts[e.type] ?? 0) + 1;
    for (const h of this.handlers) h(e);
  }
}
