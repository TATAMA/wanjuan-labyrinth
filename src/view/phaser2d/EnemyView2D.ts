/**
 * 2D enemy / boss view.
 *  - M2.11 art mode (manifest render 'sprite' + textures loaded + tuning.render.art !== false): the ink cut-out sprite standing on
 *    the hitbox's feet line (shared anchor = ground contact), a soft dark contact shadow, optional authored pose swap (bosses:
 *    'windup'), and code-driven per-state motion (breathe / waddle / float, wind-up crouch + shake = the tell, act stretch,
 *    recover sag, hurt flash). Telegraph colours are tints; status / phase-2 colour is a ring at the feet.
 *  - Placeholder mode (M2.8/M2.10): the coloured square with squash & stretch.
 * The hitbox never changes: in art mode the square is hidden (drawn as an outline with F3).
 */
import Phaser from 'phaser';
import { Squash } from '../../feel';
import type { EntityEvent } from '../../sim/events';
import type { EntityState } from '../../sim/snapshot';
import type { Tuning } from '../../tuning';
import { artKey, hex, type ManifestEntity } from '../manifest';
import type { EntityView, ViewContext } from '../types';

export class EnemyView2D implements EntityView {
  readonly rect: Phaser.GameObjects.Rectangle;
  readonly sq = new Squash();
  private lastSy = 1;
  private boss: boolean;
  /** art mode objects (null = placeholder square) */
  private root: Phaser.GameObjects.Container | null = null;
  private poses = new Map<string, Phaser.GameObjects.Image>();
  private shadow: Phaser.GameObjects.Ellipse | null = null;
  private ring: Phaser.GameObjects.Ellipse | null = null;
  private hurtMs = 0;
  private pose = 'idle';
  private flipX: 1 | -1 = 1;
  private lastInfo = { art: false, pose: 'idle', flip: 1, angle: 0, tint: -1, x: 0, y: 0, w: 0, h: 0 };

  constructor(scene: Phaser.Scene, readonly id: number, s: EntityState, private m: ManifestEntity, private tuning: () => Tuning, art: boolean) {
    this.boss = s.kind === 'boss';
    const ph = m.placeholder;
    this.rect = scene.add.rectangle(s.x, s.y, s.size.w, s.size.h, hex(ph.fill)).setStrokeStyle(ph.strokeW ?? 2, hex(ph.stroke, 0x2a0d0a)).setDepth(5);
    const files = m.poses ?? (m.layers?.[0] ? { idle: m.layers[0].file } : {});
    if (art && m.render === 'sprite' && m.texture && m.anchor && files.idle && Object.values(files).every((f) => scene.textures.exists(artKey(f)))) {
      const k = (m.displayH ?? s.size.h) / m.texture[1];
      const imgs: Phaser.GameObjects.Image[] = [];
      for (const [name, f] of Object.entries(files)) {
        const im = scene.add.image(0, 0, artKey(f)).setOrigin(m.anchor[0] / m.texture[0], m.anchor[1] / m.texture[1]).setScale(k).setVisible(name === 'idle');
        this.poses.set(name, im); imgs.push(im);
      }
      const sh = m.shadow ?? { w: s.size.w, h: Math.max(6, s.size.w * 0.3), alpha: 0.4 };
      this.shadow = scene.add.ellipse(s.x, s.y, sh.w, sh.h, 0x000000, sh.alpha).setDepth(4.9);
      this.ring = scene.add.ellipse(s.x, s.y, sh.w + 6, sh.h + 4).setStrokeStyle(2, 0xffffff, 1).setFillStyle(0, 0).setDepth(4.95).setVisible(false);
      this.root = scene.add.container(s.x, s.y, imgs).setDepth(5);
      this.rect.setFillStyle(0, 0).setVisible(false);
      this.lastInfo.art = true;
      this.lastInfo.w = m.texture[0] * k; this.lastInfo.h = m.texture[1] * k;
    }
  }

  tick(s: EntityState, dtMs: number): void {
    const q = this.tuning().feel.squash, c = s.f.crouch;
    if (c === 0 && this.sq.crouch > 0.4) this.sq.kick(q.releasePop); // the attack comes out: pop tall
    this.sq.crouch = c;
    this.sq.update(dtMs, q);
    if (this.hurtMs > 0) this.hurtMs = Math.max(0, this.hurtMs - dtMs);
  }

  playEvent(e: EntityEvent): void {
    if (e.type === 'hit') { this.sq.kick(e.squash); this.hurtMs = 90; }
    else if (e.type === 'squash') this.sq.kick(e.amount);
  }

  info() { return { sy: this.lastSy, spring: this.sq.s, ...this.lastInfo }; }

  update(s: EntityState, _dtMs: number, ctx: ViewContext): void {
    const q = this.tuning().feel.squash, ph = this.m.placeholder, f = s.f;
    const esy = this.sq.sy(q, ctx.nowMs, s.id * 1.7, f.acting);
    this.lastSy = esy;
    const sc = s.statusColor;
    if (!this.root) {
      this.rect.setScale(1 / esy, esy).setPosition(s.x, s.y + (s.size.h / 2) * (1 - esy));
      this.rect.setAlpha(f.spawning ? 0.35 : 1);
      this.rect.setFillStyle(f.flash ? hex(ph.flash, 0xffffff) : f.winding ? hex(ph.winding, 0xffd0a0) : f.recovering && s.type === 'enemy:charger' ? hex(ph.recover, 0x806040) : hex(ph.fill));
      this.rect.setStrokeStyle(s.statuses.length ? 3 : this.boss ? 4 : 2, sc >= 0 ? sc : f.phase2 ? 0xff3a5a : hex(ph.stroke, this.boss ? 0xf4d35e : 0x2a0d0a));
      return;
    }
    // ---- art mode (the tell is steady here; the placeholder's 90 ms blink comes from f.winding)
    const tell = f.winding || s.state === 'wind';
    const t = ctx.nowMs / 1000, phase = s.id * 1.7;
    const feetY = s.y + s.size.h / 2 + (this.m.feetDropPx ?? 2);
    const speed = Math.hypot(s.vx, s.vy);
    const moving = speed > 12 && !tell && !f.acting;
    const floats = this.m.states?.idle?.layerMotion === 'float';
    // facing: art faces right; mirror when the enemy faces left (small dead zone so it does not flicker when straight above/below)
    const cx = Math.cos(s.facing);
    if (cx < -0.15) this.flipX = -1; else if (cx > 0.15) this.flipX = 1;
    // per-state motion on the shared anchor (feet)
    let dy = 0, ang = 0, dx = 0;
    if (floats) dy = -2 - Math.sin(t * 3 + phase) * 2;
    if (moving) {
      if (floats) ang = Math.sin(t * 6 + phase) * 4;
      else { ang = Math.sin(t * 14 + phase) * 6; dy -= Math.abs(Math.sin(t * 14 + phase)) * 1.6; }
    }
    if (tell) { dx = Math.sin(ctx.nowMs / 28) * (0.6 + 1.4 * f.crouch); ang = -6 * f.crouch * this.flipX; }   // the tell: crouch + shake
    else if (f.acting) ang = 8 * this.flipX;                                                                         // lunge forward
    else if (f.recovering) { ang = -3 * this.flipX; dy += 1; }                                                       // sag
    if (this.hurtMs > 0) dx += (this.hurtMs / 90) * 2 * -this.flipX;
    // pose swap (authored per-action pose, same canvas + anchor)
    const want = (tell || f.acting) && this.poses.has('windup') ? 'windup' : 'idle';
    if (want !== this.pose) { this.poses.get(this.pose)!.setVisible(false); this.poses.get(want)!.setVisible(true); this.pose = want; }
    const r = this.root;
    r.setPosition(s.x + dx, feetY + dy).setScale(this.flipX / esy, esy).setAngle(ang).setAlpha(f.spawning ? 0.35 : 1);
    // telegraph / state tints (multiply keeps the ink lines; flashes fill)
    const img = this.poses.get(this.pose)!;
    let tint = -1;
    if (f.flash) { img.setTint(hex(ph.flash, 0xffffff)).setTintMode(Phaser.TintModes.FILL); tint = hex(ph.flash, 0xffffff); }
    else if (this.hurtMs > 0) { img.setTint(0xffd8c8).setTintMode(Phaser.TintModes.FILL); tint = 0xffd8c8; }
    else if (tell) { const k = 0.55 + 0.45 * Math.abs(Math.sin(ctx.nowMs / 70)); img.setTint(lerp(0xffffff, 0xff7a4a, k * (0.4 + 0.6 * f.crouch))); img.setTintMode(Phaser.TintModes.MULTIPLY); tint = 0xff7a4a; }
    else if (f.recovering && s.type === 'enemy:charger') { img.setTint(0x9a8a7a).setTintMode(Phaser.TintModes.MULTIPLY); tint = 0x9a8a7a; }
    else img.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
    // shadow + status / phase ring at the feet (never a light outline on the sprite)
    this.shadow!.setPosition(s.x, feetY).setAlpha(f.spawning ? 0.4 : 1).setScale(floats ? 0.8 + 0.1 * Math.sin(t * 3 + phase) : 1, 1);
    const ringCol = sc >= 0 ? sc : f.phase2 ? 0xff3a5a : -1;
    this.ring!.setPosition(s.x, feetY).setVisible(ringCol >= 0);
    if (ringCol >= 0) this.ring!.setStrokeStyle(s.statuses.length ? 3 : 2, ringCol, 0.95);
    // F3: the true hitbox, outline only
    this.rect.setVisible(ctx.debug).setPosition(s.x, s.y).setScale(1, 1).setStrokeStyle(1, 0x7fffd4);
    this.lastInfo = { ...this.lastInfo, pose: this.pose, flip: this.flipX, angle: ang, tint, x: r.x, y: r.y };
  }

  destroy(): void {
    this.rect.destroy();
    this.root?.destroy(); this.shadow?.destroy(); this.ring?.destroy();
  }
}

function lerp(a: number, b: number, t: number): number {
  const r = ((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t, g = ((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t, bl = (a & 255) * (1 - t) + (b & 255) * t;
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
}
