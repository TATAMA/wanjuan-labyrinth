/**
 * M2.10 2D player view: the M2.9 cutout hero puppet (HeroSprite) over the unchanged hitbox, or the M0 cream square placeholder.
 * Moved out of GameScene.render()/renderHero() unchanged in look; reads art data from the manifest and pose from EntityState.
 */
import Phaser from 'phaser';
import { Squash } from '../../feel';
import { HeroSprite, type HeroMeta, type HeroPropMeta } from '../../hero';
import type { EntityEvent } from '../../sim/events';
import type { EntityState } from '../../sim/snapshot';
import { statusDef } from '../../status';
import type { StatusId, Tuning } from '../../tuning';
import { hex, type ManifestEntity } from '../manifest';
import type { EntityView, ViewContext } from '../types';

const lerpColor = (a: number, b: number, t: number): number => {
  const r = ((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t, g = ((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t, bl = (a & 255) * (1 - t) + (b & 255) * t;
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
};

export interface PlayerViewOpts { tuning: () => Tuning; heroOverride: boolean | null; heroTextures: boolean }

export class PlayerView2D implements EntityView {
  readonly id = 0;
  readonly rect: Phaser.GameObjects.Rectangle;
  readonly hero: HeroSprite | null = null;
  readonly shadow: Phaser.GameObjects.Ellipse | null = null;
  readonly sq = new Squash();
  heroActive = false;
  flip: 1 | -1 = 1;
  private lastSy = 1;

  constructor(private scene: Phaser.Scene, private m: ManifestEntity, private o: PlayerViewOpts) {
    const t = o.tuning(), ph = m.placeholder;
    this.rect = scene.add.rectangle(0, 0, t.player.size, t.player.size, hex(ph.fill, 0xe8d9a8)).setStrokeStyle(ph.strokeW ?? 2, hex(ph.stroke, 0x3a2a14)).setDepth(6).setData('vp', 'body');
    if (o.heroTextures && m.render === 'puppet' && m.layers && m.texture && m.anchor) {
      const pv = (n: string) => (m.layers!.find((l) => l.name === n)?.pivot ?? m.anchor!) as [number, number];
      const props: Record<string, HeroPropMeta> = {};
      for (const [id, p] of Object.entries(m.props ?? {})) props[id] = { key: `hero-prop-${id}`, pivot: p.pivot, texture: p.texture, texScale: p.texScale, restDeg: p.restDeg };
      const hasHand = m.layers.some((l) => l.name === 'hand');
      const meta: HeroMeta = { texture: m.texture, feet: m.anchor, weaponPivot: pv('weapon'), headPivot: pv('head'), hand: hasHand ? 'hero-hand' : undefined, props: hasHand ? props : undefined };
      const sh = m.shadow ?? { w: 26, h: 8, alpha: 0.42 };
      this.shadow = scene.add.ellipse(0, 0, sh.w, sh.h, 0x000000, sh.alpha).setDepth(4.9).setVisible(false).setData('vp', 'shadow');
      this.hero = new HeroSprite(scene, { ...t.hero, displayH: t.hero.displayH ?? m.displayH ?? 42 }, meta);
    }
  }

  tick(_s: EntityState, dtMs: number): void { this.sq.update(dtMs, this.o.tuning().feel.squash); }

  playEvent(e: EntityEvent): void {
    const q = this.o.tuning().feel.squash;
    if (e.type === 'hit') this.sq.kick(e.squash);
    else if (e.type === 'attack') this.sq.kick(e.stretch);
    else if (e.type === 'squash') this.sq.kick(e.amount);
    void q;
  }

  info() { return { sy: this.lastSy, spring: this.sq.s, heroActive: this.heroActive, flip: this.flip, held: this.hero?.info.held ?? 'quill' }; }

  update(s: EntityState, _dtMs: number, ctx: ViewContext): void {
    const t = this.o.tuning(), r = this.rect, f = s.f, P = this.m.palette ?? {};
    const has = (id: StatusId) => s.statuses.includes(id);
    const heroOn = !!this.hero && (this.o.heroOverride ?? t.hero.sprite);
    r.setPosition(s.x, s.y);
    r.setAlpha(f.dead ? 0.8 : f.iframe ? 0.45 : f.flicker ? 0.3 : 1);
    r.setFillStyle(f.dead ? 0x1a1224 : s.state === 'dodge' ? 0x6ec1e4 : s.state === 'hurt' ? 0xff8a7a : f.exhausted ? 0xb5a58a : hex(this.m.placeholder.fill, 0xe8d9a8));
    if (!f.dead && s.state !== 'dodge') {
      if (has('stun')) r.setFillStyle(0xfff09a);
      else if (f.dotFlash) r.setFillStyle(has('burn') ? 0xff9a4a : has('poison') ? 0x9adf6a : 0xe05a6a);
    }
    const pcol = f.dead ? 0x2a0d0a : has('stun') ? 0xffe04a : has('burn') ? 0xff7a1a : has('poison') ? 0x7ad33a : has('bleed') ? 0xd0243c : has('slow') ? 0x3a8cff : has('weaken') ? 0xa48ad0 : has('fatigue') ? 0x4fd8c0 : 0x2a0d0a;
    r.setStrokeStyle(s.statuses.length ? 3 : 2, pcol);
    const q = t.feel.squash, now = ctx.nowMs;
    const psy = f.dead ? 1 : this.sq.sy(q, now, 0, s.state === 'move' || s.state === 'dodge');
    this.lastSy = psy;
    const half = s.size.h / 2;
    r.setScale(1 / psy, psy).setPosition(s.x, s.y + half * (1 - psy));
    const lean = q.enabled && !f.dead ? Phaser.Math.Clamp(s.vx / t.player.maxSpeed, -1, 1) * q.leanDeg : 0;
    r.setAngle(f.dead ? 45 : lean);

    this.heroActive = !!this.hero && heroOn;
    if (!this.hero || !heroOn) { this.hero?.setVisible(false); this.shadow?.setVisible(false); r.setVisible(true); return; }
    // contact shadow on the hitbox's feet line: grounds the sprite and separates it from dark floors (no light outline)
    this.shadow?.setVisible(!f.dead).setPosition(s.x, s.y + half + t.hero.feetDropPx - 1).setScale(f.dodging ? 0.8 : 1, 1);
    // facing: the aim side (mouse or last move); while rolling, the roll direction
    const fx = Math.cos(s.facing);
    if (Math.abs(fx) > 0.2) this.flip = fx < 0 ? -1 : 1;
    let tint: { color: number; mode: 'mul' | 'add' | 'fill' } | null = null;
    const pulse = Math.floor(now / 90) % 2 === 0;
    if (f.dead) tint = { color: hex(P.dead, 0x383048), mode: 'mul' };
    else if (f.hurtFlash) tint = { color: hex(P.hurt, 0xb04838), mode: 'add' };   // first 160 ms of a hit: the hero lights up red
    else if (has('stun')) tint = pulse ? { color: hex(P.stunA, 0x9a9020), mode: 'add' } : { color: hex(P.stunB, 0xffe9a0), mode: 'mul' };
    else if (f.dotFlash) tint = { color: has('burn') ? 0x9a4a10 : has('poison') ? 0x3a7a20 : 0x902030, mode: 'add' };
    else if (f.dodging) tint = { color: hex(P.dodge, 0x8fd4ff), mode: 'mul' };
    else if (f.exhausted) tint = { color: hex(P.exhausted, 0xb5a58a), mode: 'mul' };
    else {
      const sid = (['burn', 'poison', 'bleed', 'slow', 'weaken', 'fatigue'] as StatusId[]).find((id) => has(id));
      if (sid) tint = { color: lerpColor(0xffffff, statusDef(sid).color, 0.4), mode: 'mul' };
    }
    const sp = Math.hypot(s.vx, s.vy);
    this.hero.setVisible(true);
    this.hero.update({
      x: s.x, y: s.y, half, flip: this.flip, nowMs: now,
      moving: (s.state === 'move' || s.state === 'dodge') && sp > 8, speedFrac: sp / t.player.maxSpeed, sy: psy, leanDeg: lean,
      dodging: f.dodging, dodgeDirX: f.dodging ? Math.cos(s.facing) : 0, swing: s.swing, aimY: s.aim.y, dead: f.dead,
      alpha: f.dead ? 0.85 : f.iframe ? 0.5 : f.flicker ? 0.3 : 1, tint, hurt: f.hurt, held: s.held,
    });
    // the hitbox marker: invisible in play, a thin outline in F3 debug so you can see the real (unchanged) collision box
    r.setVisible(ctx.debug && t.hero.showHitboxInDebug).setFillStyle(0xe8d9a8, 0.18);
  }

  destroy(): void { this.rect.destroy(); this.hero?.destroy(); this.shadow?.destroy(); }
}
