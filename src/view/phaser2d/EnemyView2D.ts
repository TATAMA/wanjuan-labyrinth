/** M2.10 2D enemy / boss view: the placeholder square with squash & stretch (M2.8). Colours come from the manifest entry. */
import Phaser from 'phaser';
import { Squash } from '../../feel';
import type { EntityEvent } from '../../sim/events';
import type { EntityState } from '../../sim/snapshot';
import type { Tuning } from '../../tuning';
import { hex, type ManifestEntity } from '../manifest';
import type { EntityView, ViewContext } from '../types';

export class EnemyView2D implements EntityView {
  readonly rect: Phaser.GameObjects.Rectangle;
  readonly sq = new Squash();
  private lastSy = 1;
  private boss: boolean;

  constructor(scene: Phaser.Scene, readonly id: number, s: EntityState, private m: ManifestEntity, private tuning: () => Tuning) {
    this.boss = s.kind === 'boss';
    const ph = m.placeholder;
    this.rect = scene.add.rectangle(s.x, s.y, s.size.w, s.size.h, hex(ph.fill)).setStrokeStyle(ph.strokeW ?? 2, hex(ph.stroke, 0x2a0d0a)).setDepth(5);
  }

  tick(s: EntityState, dtMs: number): void {
    const q = this.tuning().feel.squash, c = s.f.crouch;
    if (c === 0 && this.sq.crouch > 0.4) this.sq.kick(q.releasePop); // the attack comes out: pop tall
    this.sq.crouch = c;
    this.sq.update(dtMs, q);
  }

  playEvent(e: EntityEvent): void {
    if (e.type === 'hit') this.sq.kick(e.squash);
    else if (e.type === 'squash') this.sq.kick(e.amount);
  }

  info() { return { sy: this.lastSy, spring: this.sq.s }; }

  update(s: EntityState, _dtMs: number, ctx: ViewContext): void {
    const q = this.tuning().feel.squash, ph = this.m.placeholder, f = s.f;
    const esy = this.sq.sy(q, ctx.nowMs, s.id * 1.7, f.acting);
    this.lastSy = esy;
    this.rect.setScale(1 / esy, esy).setPosition(s.x, s.y + (s.size.h / 2) * (1 - esy));
    this.rect.setAlpha(f.spawning ? 0.35 : 1);
    this.rect.setFillStyle(f.flash ? hex(ph.flash, 0xffffff) : f.winding ? hex(ph.winding, 0xffd0a0) : f.recovering && s.type === 'enemy:charger' ? hex(ph.recover, 0x806040) : hex(ph.fill));
    const sc = s.statusColor;
    this.rect.setStrokeStyle(s.statuses.length ? 3 : this.boss ? 4 : 2, sc >= 0 ? sc : f.phase2 ? 0xff3a5a : hex(ph.stroke, this.boss ? 0xf4d35e : 0x2a0d0a));
  }

  destroy(): void { this.rect.destroy(); }
}
