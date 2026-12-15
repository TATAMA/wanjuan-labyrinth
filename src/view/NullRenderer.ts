/** M2.10 null renderer: views that draw nothing. Used by tests to prove the simulation does not depend on presentation. */
import type { EntityEvent } from '../sim/events';
import type { EntityState } from '../sim/snapshot';
import { EMPTY_MANIFEST, type AssetManifest } from './manifest';
import type { EntityView, Renderer } from './types';

class NullEntityView implements EntityView {
  events = 0;
  constructor(readonly id: number) {}
  update(_s: EntityState): void { /* nothing to draw */ }
  tick(_s: EntityState, _dt: number): void { /* no springs */ }
  playEvent(_e: EntityEvent): void { this.events++; }
  info() { return { sy: 1, spring: 0, events: this.events }; }
  destroy(): void { /* nothing */ }
}

export class NullRenderer implements Renderer {
  readonly mode = 'null' as const;
  constructor(readonly manifest: AssetManifest = EMPTY_MANIFEST) {}
  createView(s: EntityState): EntityView { return new NullEntityView(s.id); }
}
