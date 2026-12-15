/**
 * M2.10 renderer-agnostic bookkeeping: keeps exactly one EntityView per live entity id (reconciled from the snapshot every
 * rendered frame) and routes entity events to the right view. Works with any Renderer (2D, null, future 2.5D/3D).
 */
import type { EntityEvent } from '../sim/events';
import type { EntityState } from '../sim/snapshot';
import type { EntityView, Renderer, ViewContext } from './types';

export class EntityViews {
  private views = new Map<number, EntityView>();
  private last = new Map<number, EntityState>();
  created = 0;
  destroyed = 0;

  constructor(public renderer: Renderer) {}

  private ensure(s: EntityState): EntityView {
    let v = this.views.get(s.id);
    if (!v) { v = this.renderer.createView(s); this.views.set(s.id, v); this.created++; }
    this.last.set(s.id, s);
    return v;
  }

  /** Create / update / destroy views so they match `states` exactly. */
  sync(states: EntityState[], dtMs: number, ctx: ViewContext): void {
    const live = new Set<number>();
    for (const s of states) { live.add(s.id); this.ensure(s).update(s, dtMs, ctx); }
    for (const [id, v] of this.views) if (!live.has(id)) { v.destroy(); this.views.delete(id); this.last.delete(id); this.destroyed++; }
  }

  /** Feel tick: advance springs of every live entity (views are created on demand so a hit on a fresh enemy still springs). */
  tick(states: EntityState[], dtMs: number): void {
    for (const s of states) this.ensure(s).tick(s, dtMs);
  }

  event(e: EntityEvent): void {
    if (!('id' in e)) return;
    this.views.get(e.id)?.playEvent(e);
  }

  /** Make sure a view exists before an event for a brand-new entity is delivered. */
  touch(s: EntityState): void { this.ensure(s); }

  get(id: number): EntityView | undefined { return this.views.get(id); }

  clearEnemies(): void {
    for (const [id, v] of this.views) if (id !== 0) { v.destroy(); this.views.delete(id); this.last.delete(id); this.destroyed++; }
  }

  get size(): number { return this.views.size; }
}
