/**
 * 2D enemy / boss view.
 *  - M2.12: DRAWN FRAMES. The manifest lists per-state clips (`states.<idle|move|windup|act|hurt|dead>.frames` = keys of `poses`, all on
 *    one canvas / one feet anchor). The view plays them from the presentation clock; the code rig (breathe / lean / tell shake) rides on
 *    top. A tell frame is held for the whole sim telegraph (never shortened); the release frame after a tell is shown for `holdMs`;
 *    on death the sim removes the entity and the view keeps a presentation-only GHOST that plays `states.dead` (ink dissolve / page
 *    tear) - it has no collision, takes no input and cannot change combat.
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
  private wasTell = false;
  private releaseMs = 0;
  /** presentation-side movement estimate (EntityState.vx/vy is only knockback; walking is a position change) */
  private lastPos: { x: number; y: number } | null = null;
  private moveUntil = 0;
  private lastInfo = { art: false, pose: 'idle', flip: 1, angle: 0, tint: -1, x: 0, y: 0, w: 0, h: 0, clip: 'idle', frames: 0 };
  // death ghost (M2.12)
  private ghost: Phaser.GameObjects.Image | null = null;
  private deathT0 = 0;
  private deathFiles: string[] = [];
  private deathFrame = -1;
  private deathFps = 11;
  private dead = false;
  /** 方案三 tier 2/3 hit pulse (presentation only): extra squash + a small paper tilt for a few frames */
  private pulseMs = 0; private pulseTier = 0;
  hitPulse(tier: number): void { this.pulseMs = tier >= 3 ? 150 : 120; this.pulseTier = tier; }

  constructor(private scene: Phaser.Scene, readonly id: number, s: EntityState, private m: ManifestEntity, private tuning: () => Tuning, art: boolean) {
    this.boss = s.kind === 'boss';
    const ph = m.placeholder;
    this.rect = scene.add.rectangle(s.x, s.y, s.size.w, s.size.h, hex(ph.fill)).setStrokeStyle(ph.strokeW ?? 2, hex(ph.stroke, 0x2a0d0a)).setDepth(5).setData('vp', 'body');
    const files = m.poses ?? (m.layers?.[0] ? { idle: m.layers[0].file } : {});
    if (art && m.render === 'sprite' && m.texture && m.anchor && files.idle && Object.values(files).every((f) => scene.textures.exists(artKey(f)))) {
      const k = (m.displayH ?? s.size.h) / m.texture[1];
      const imgs: Phaser.GameObjects.Image[] = [];
      for (const [name, f] of Object.entries(files)) {
        if (name.startsWith('dead')) continue;          // death frames live on the ghost, not on every living enemy
        const im = scene.add.image(0, 0, artKey(f)).setOrigin(m.anchor[0] / m.texture[0], m.anchor[1] / m.texture[1]).setScale(k).setVisible(name === 'idle');
        this.poses.set(name, im); imgs.push(im);
      }
      const sh = m.shadow ?? { w: s.size.w, h: Math.max(6, s.size.w * 0.3), alpha: 0.4 };
      this.shadow = scene.add.ellipse(s.x, s.y, sh.w, sh.h, 0x000000, sh.alpha).setDepth(4.9).setData('vp', 'shadow');
      this.ring = scene.add.ellipse(s.x, s.y, sh.w + 6, sh.h + 4).setStrokeStyle(2, 0xffffff, 1).setFillStyle(0, 0).setDepth(4.95).setVisible(false).setData('vp', 'shadow');
      this.root = scene.add.container(s.x, s.y, imgs).setDepth(5).setData('vp', 'feet');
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
    if (this.releaseMs > 0) this.releaseMs = Math.max(0, this.releaseMs - dtMs);
    if (this.pulseMs > 0) this.pulseMs = Math.max(0, this.pulseMs - dtMs);
  }

  playEvent(e: EntityEvent): void {
    if (e.type === 'hit') { this.sq.kick(e.squash); this.hurtMs = this.m.states?.hurt?.holdMs ?? 90; }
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
      this.rect.setFillStyle(f.flash ? (ctx.softHitFlash ? 0xf1e3c4 : hex(ph.flash, 0xf1e3c4)) : f.winding ? hex(ph.winding, 0xffd0a0) : f.recovering && s.type === 'enemy:charger' ? hex(ph.recover, 0x806040) : hex(ph.fill));
      this.rect.setStrokeStyle(s.statuses.length ? 3 : this.boss ? 4 : 2, sc >= 0 ? sc : f.phase2 ? 0xff3a5a : hex(ph.stroke, this.boss ? 0xf4d35e : 0x2a0d0a));
      return;
    }
    // ---- art mode (the tell is steady here; the placeholder's 90 ms blink comes from f.winding)
    const tell = f.winding || s.state === 'wind';
    const t = ctx.nowMs / 1000, phase = s.id * 1.7;
    const feetY = s.y + s.size.h / 2 + (this.m.feetDropPx ?? 2);
    if (this.lastPos) {
      const dd = Math.hypot(s.x - this.lastPos.x, s.y - this.lastPos.y);
      if (dd > 0.08 && dd < 24) this.moveUntil = ctx.nowMs + 130;      // walking / sliding; bigger jumps are teleports and spawns, not steps
    }
    this.lastPos = { x: s.x, y: s.y };
    const moving = ctx.nowMs < this.moveUntil && !tell && !f.acting && this.hurtMs <= 0;
    const floats = this.m.states?.idle?.layerMotion === 'float';
    const ST = this.m.states ?? {};
    // facing: art faces right; mirror when the enemy faces left (small dead zone so it does not flicker when straight above/below)
    const cx = Math.cos(s.facing);
    if (cx < -0.15) this.flipX = -1; else if (cx > 0.15) this.flipX = 1;
    // release frame: the moment a tell ends WITHOUT the enemy being hit / stunned (the shot or the strike leaves) shows the attack frame briefly
    if (this.wasTell && !tell && !f.acting && this.hurtMs <= 0 && !f.stunned && !f.flash && ST.act?.frames?.length && ST.act.holdMs) this.releaseMs = ST.act.holdMs;
    this.wasTell = tell;
    // ---- pick the clip + frame from the manifest (presentation clock; state comes from the sim snapshot)
    const clipOf = (name: string): { frames: string[]; fps: number; loop: string } | null => {
      const c = ST[name]; if (!c?.frames?.length) return null;
      const fr = c.frames.filter((n) => this.poses.has(n)); if (!fr.length) return null;
      return { frames: fr, fps: c.fps ?? 8, loop: String(c.loop ?? 'cycle') };
    };
    let clipName = moving ? 'move' : 'idle';
    if (this.hurtMs > 0 && clipOf('hurt')) clipName = 'hurt';
    else if (tell && clipOf('windup')) clipName = 'windup';
    else if (f.acting && clipOf('act')) clipName = 'act';
    else if (this.releaseMs > 0 && clipOf('act')) clipName = 'act';
    else if (f.recovering && !moving) clipName = 'recover';
    const clip = clipOf(clipName) ?? clipOf('idle') ?? { frames: ['idle'], fps: 1, loop: 'hold' };
    const want = clip.loop === 'hold' || clip.frames.length === 1 ? clip.frames[0] : clip.frames[Math.floor((t * clip.fps) + (clipName === 'idle' || clipName === 'move' ? phase : 0)) % clip.frames.length];
    const framed = clipName !== 'idle' && clipName !== 'move' || clip.frames.length > 1;
    // per-state motion on the shared anchor (feet); drawn walk frames carry most of the walk, so the code waddle is small
    let dy = 0, ang = 0, dx = 0;
    const walkFrames = (ST.move?.frames?.length ?? 0) > 1;
    if (floats) dy = -2 - Math.sin(t * 3 + phase) * 2;
    if (moving) {
      if (floats) ang = Math.sin(t * 6 + phase) * 4;
      else if (walkFrames) { ang = Math.sin(t * 9 + phase) * 1.5; dy -= Math.abs(Math.sin(t * 9 + phase)) * 0.8; }
      else { ang = Math.sin(t * 14 + phase) * 6; dy -= Math.abs(Math.sin(t * 14 + phase)) * 1.6; }
    }
    if (tell) { dx = Math.sin(ctx.nowMs / 28) * (0.6 + 1.4 * f.crouch); ang = -6 * f.crouch * this.flipX; }   // the tell: crouch + shake
    else if (f.acting) ang = (clipName === 'act' && clip.frames.length ? 4 : 8) * this.flipX;                  // lunge forward
    else if (f.recovering) { ang = -3 * this.flipX; dy += 1; }                                                 // sag
    if (this.hurtMs > 0) dx += (this.hurtMs / 90) * 2 * -this.flipX;
    let pulseSy = 1;
    if (this.pulseMs > 0) { const k = this.pulseMs / (this.pulseTier >= 3 ? 150 : 120); ang += (this.pulseTier >= 3 ? 7 : 5) * k * this.flipX; pulseSy = 1 - (this.pulseTier >= 3 ? 0.1 : 0.07) * k; }
    if (want !== this.pose) { this.poses.get(this.pose)?.setVisible(false); this.poses.get(want)!.setVisible(true); this.pose = want; }
    void framed;
    const r = this.root;
    r.setPosition(s.x + dx, feetY + dy).setScale(this.flipX / (esy * pulseSy), esy * pulseSy).setAngle(ang).setAlpha(f.spawning ? 0.35 : 1);
    // telegraph / state tints (multiply keeps the ink lines; flashes fill)
    const img = this.poses.get(this.pose)!;
    let tint = -1;
    if (f.flash && ctx.softHitFlash) { img.setTint(0xf1e3c4).setTintMode(Phaser.TintModes.MULTIPLY); tint = 0xf1e3c4; }
    else if (f.flash) { img.setTint(0xf1e3c4).setTintMode(Phaser.TintModes.MULTIPLY); tint = 0xf1e3c4; }   // 2026-12-25 方案一: warm parchment, never a solid white fill
    else if (this.hurtMs > 50) { img.setTint(0xf1e3c4).setTintMode(Phaser.TintModes.MULTIPLY); tint = 0xf1e3c4; }   // 方案一: soft warm hurt tint instead of a bright fill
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
    this.lastInfo = { ...this.lastInfo, pose: this.pose, flip: this.flipX, angle: ang, tint, x: r.x, y: r.y, clip: clipName, frames: clip.frames.length };
  }

  /** M2.12: the sim removed this enemy after a 'death' event. Swap to a presentation-only ghost that plays states.dead. */
  startDeath(last: EntityState, ctx: ViewContext): boolean {
    const st = this.m.states?.dead, poses = this.m.poses;
    if (!this.root || !st?.frames?.length || !poses || !this.m.anchor || !this.m.texture) return false;
    const files = st.frames.map((n) => poses[n]).filter((f): f is string => !!f && this.scene.textures.exists(artKey(f)));
    if (!files.length) return false;
    const k = (this.m.displayH ?? last.size.h) / this.m.texture[1];
    const feetY = last.y + last.size.h / 2 + (this.m.feetDropPx ?? 2);
    this.deathFiles = files; this.deathFps = st.fps ?? 10; this.deathT0 = ctx.nowMs; this.deathFrame = -1; this.dead = true;
    this.ghost = this.scene.add.image(last.x, feetY, artKey(files[0])).setOrigin(this.m.anchor[0] / this.m.texture[0], this.m.anchor[1] / this.m.texture[1])
      .setScale(this.flipX * k, k).setDepth(5).setData('vp', 'feet');
    this.root.setVisible(false); this.ring?.setVisible(false); this.rect.setVisible(false);
    this.shadow?.setPosition(last.x, feetY);
    return true;
  }

  /** advance the ghost by the presentation clock; true when it has finished (the reconciler then destroys the view) */
  updateDeath(_dtMs: number, ctx: ViewContext): boolean {
    if (!this.ghost) return true;
    const el = ctx.nowMs - this.deathT0, n = this.deathFiles.length, dur = (n / this.deathFps) * 1000, tail = 160;
    const idx = Math.min(n - 1, Math.floor((el / 1000) * this.deathFps));
    if (idx !== this.deathFrame) { this.ghost.setTexture(artKey(this.deathFiles[idx])); this.deathFrame = idx; }
    const fade = el > dur ? Math.max(0, 1 - (el - dur) / tail) : 1;
    this.ghost.setAlpha(fade);
    this.shadow?.setAlpha(fade * Math.max(0, 1 - el / dur) * 0.9);
    this.lastInfo = { ...this.lastInfo, clip: 'dead', pose: `dead${idx + 1}`, frames: n };
    return el > dur + tail;
  }

  destroy(): void {
    this.rect.destroy();
    this.root?.destroy(); this.shadow?.destroy(); this.ring?.destroy(); this.ghost?.destroy();
  }
}

function lerp(a: number, b: number, t: number): number {
  const r = ((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t, g = ((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t, bl = (a & 255) * (1 - t) + (b & 255) * t;
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
}
