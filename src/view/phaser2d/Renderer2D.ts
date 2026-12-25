/** M2.10 2D Phaser renderer: builds PlayerView2D / EnemyView2D from manifest entries, plus a pooled projectile layer. */
import Phaser from 'phaser';
import type { EntityState } from '../../sim/snapshot';
import type { Tuning } from '../../tuning';
import { entry, type AssetManifest } from '../manifest';
import type { EntityView, Renderer } from '../types';
import { EnemyView2D } from './EnemyView2D';
import { PlayerView2D } from './PlayerView2D';

export class Renderer2D implements Renderer {
  readonly mode = '2d' as const;
  player: PlayerView2D | null = null;
  constructor(private scene: Phaser.Scene, readonly manifest: AssetManifest, private tuning: () => Tuning, private opts: { heroOverride: boolean | null; heroTextures: boolean; art: boolean }) {}

  createView(s: EntityState): EntityView {
    if (s.kind === 'player') {
      this.player = new PlayerView2D(this.scene, entry(this.manifest, 'player', '#e8d9a8'), { tuning: this.tuning, heroOverride: this.opts.heroOverride, heroTextures: this.opts.heroTextures });
      return this.player;
    }
    const def = this.tuning().enemyTypes[s.type.replace('enemy:', '')];
    return new EnemyView2D(this.scene, s.id, s, entry(this.manifest, s.type, def?.color ?? '#c0c0c0'), this.tuning, this.opts.art);
  }
}

/** Ink bolts (enemy + player): one pooled circle per live projectile object, positioned every frame. */
export class ProjectileLayer2D {
  private objs = new Map<object, Phaser.GameObjects.Arc>();
  constructor(private scene: Phaser.Scene) {}
  /** hidden: projectiles drawn elsewhere as papercraft props (player ink darts); their pooled circle stays allocated but invisible. */
  sync(list: Array<{ x: number; y: number; r: number; fill: number; stroke: number }>, hidden?: ReadonlySet<object>): void {
    const live = new Set<object>();
    for (const b of list) {
      live.add(b);
      let o = this.objs.get(b);
      if (!o) { o = this.scene.add.circle(b.x, b.y, b.r, b.fill).setStrokeStyle(2, b.stroke).setDepth(8); this.objs.set(b, o); }
      o.setPosition(b.x, b.y).setVisible(!hidden?.has(b));
    }
    for (const [k, o] of this.objs) if (!live.has(k)) { o.destroy(); this.objs.delete(k); }
  }
  get count(): number { return this.objs.size; }
  /** live projectile circles (3/4 view projection) */
  objects(): Phaser.GameObjects.Arc[] { return [...this.objs.values()]; }
}
