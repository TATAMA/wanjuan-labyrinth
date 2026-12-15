/**
 * M2.9 hero sprite: a 3-layer cutout puppet (body / head / weapon arm) driven by code. ART ONLY: the hitbox, physics and every
 * gameplay number still belong to GameScene's px/py + tuning.player.size; this class only draws.
 * Layers come from art/hero (generated image -> chroma key -> art/hero/build_hero.py) and live in public/art/hero.
 */
import Phaser from 'phaser';
import type { HeroTuning } from './tuning';

export interface HeroMeta { texture: [number, number]; feet: [number, number]; weaponPivot: [number, number]; headPivot: [number, number] }

export interface HeroPose {
  x: number; y: number;            // hitbox centre (px, py)
  half: number;                    // half of tuning.player.size
  flip: 1 | -1;                    // art faces right; -1 mirrors
  nowMs: number;
  moving: boolean; speedFrac: number;
  sy: number;                      // squash spring scale-y from the feel system (scale-x = 1 / sy)
  leanDeg: number;
  dodging: boolean; dodgeDirX: number;
  swing: number;                   // 0..1 progress of the visible attack swing, or -1 when not attacking
  aimY: number;                    // -1..1, vertical aim (weapon tilts a little toward it)
  dead: boolean;
  alpha: number;
  tint: { color: number; mode: 'mul' | 'add' | 'fill' } | null;
  hurt: number;                    // 0..1 recoil
}

export class HeroSprite {
  readonly root: Phaser.GameObjects.Container;
  private body: Phaser.GameObjects.Image;
  private head: Phaser.GameObjects.Image;
  private weapon: Phaser.GameObjects.Image;
  private k: number;                // display px per texture px
  private meta: HeroMeta;
  /** last applied pose, for tests / screenshots */
  info = { flip: 1, weaponDeg: 0, headDeg: 0, headDy: 0, bodyDy: 0, rootAngle: 0, fill: false, tint: -1, alpha: 1, w: 0, h: 0 };

  constructor(private scene: Phaser.Scene, private cfg: HeroTuning, meta: HeroMeta) {
    this.meta = meta;
    this.k = cfg.displayH / meta.texture[1];
    const [fx, fy] = meta.feet;
    const mk = (key: string, ox: number, oy: number) => scene.add.image((ox - fx) * this.k, (oy - fy) * this.k, key).setOrigin(ox / meta.texture[0], oy / meta.texture[1]).setScale(this.k);
    // every layer: origin = its pivot, positioned at that pivot (relative to the feet)
    this.body = mk('hero-body', meta.feet[0], meta.feet[1]);
    this.head = mk('hero-head', meta.headPivot[0], meta.headPivot[1]);
    this.weapon = mk('hero-weapon', meta.weaponPivot[0], meta.weaponPivot[1]);
    this.root = scene.add.container(0, 0, [this.body, this.head, this.weapon]).setDepth(6);
    this.info.w = meta.texture[0] * this.k; this.info.h = meta.texture[1] * this.k;
    // crisp downscale of a 2.5x texture
    for (const k of ['hero-body', 'hero-head', 'hero-weapon']) scene.textures.get(k).setFilter(Phaser.Textures.FilterMode.LINEAR);
  }

  setVisible(v: boolean): void { this.root.setVisible(v); }

  update(p: HeroPose): void {
    const c = this.cfg, t = p.nowMs / 1000;
    const walk = p.moving && !p.dead ? Math.max(0.35, p.speedFrac) : 0;
    const ph = t * c.walkHz * Math.PI * 2;
    // body: hop with each step (feet stay planted on the idle pose), tiny sway
    const bodyDy = -Math.abs(Math.sin(ph)) * c.bobPx * walk - p.hurt * 1.2;
    // head: follows with a lag (opposite phase) and a little lean delay -> reads as a separate piece
    const headDy = -Math.sin(ph - 0.9) * c.bobPx * 0.6 * walk + p.hurt * 1.6;
    const headDeg = -p.leanDeg * 0.6 + Math.sin(ph - 0.9) * 1.5 * walk - p.hurt * 6 * p.flip;
    // weapon arm: idle sway, walk swing, tilt toward the aim, and the attack swing (wind back -> sweep -> settle)
    let weaponDeg = Math.sin(t * 1.9) * 1.5 + Math.sin(ph) * c.walkSwingDeg * walk + p.aimY * 12;
    if (p.swing >= 0 && !p.dead) {
      const s = p.swing;
      const back = s < 0.22 ? -c.swingBackDeg * easeOut(s / 0.22) : 0;
      const fwd = s < 0.22 ? 0 : (s < 0.7 ? (c.swingFwdDeg + c.swingBackDeg) * easeOut((s - 0.22) / 0.48) - c.swingBackDeg : c.swingFwdDeg * (1 - easeOut((s - 0.7) / 0.3)));
      weaponDeg += back + fwd;
    }
    if (p.dodging) weaponDeg = -25;
    this.body.setY(this.yOf(this.meta.feet) + bodyDy);
    this.head.setPosition(this.xOf(this.meta.headPivot), this.yOf(this.meta.headPivot) + bodyDy + headDy).setAngle(headDeg);
    this.weapon.setPosition(this.xOf(this.meta.weaponPivot), this.yOf(this.meta.weaponPivot) + bodyDy).setAngle(weaponDeg);
    // root: stands on the hitbox's feet line; squash/stretch about the feet (hitbox untouched)
    const dodgeTilt = p.dodging ? 16 * p.dodgeDirX : 0;
    const rootAngle = p.dead ? 82 * p.flip : p.leanDeg + dodgeTilt;
    this.root.setPosition(p.x, p.y + p.half + c.feetDropPx).setScale(p.flip / p.sy, p.sy).setAngle(rootAngle).setAlpha(p.alpha);
    for (const im of [this.body, this.head, this.weapon]) {
      if (p.tint) im.setTint(p.tint.color).setTintMode(p.tint.mode === 'fill' ? Phaser.TintModes.FILL : p.tint.mode === 'add' ? Phaser.TintModes.ADD : Phaser.TintModes.MULTIPLY);
      else im.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
    }
    this.info = { ...this.info, flip: p.flip, weaponDeg, headDeg, headDy, bodyDy, rootAngle, fill: p.tint?.mode === 'add' || p.tint?.mode === 'fill', tint: p.tint ? p.tint.color : -1, alpha: p.alpha };
  }

  private xOf(pv: [number, number]): number { return (pv[0] - this.meta.feet[0]) * this.k; }
  private yOf(pv: [number, number]): number { return (pv[1] - this.meta.feet[1]) * this.k; }

  destroy(): void { this.root.destroy(); }
}

function easeOut(x: number): number { const c = Math.max(0, Math.min(1, x)); return 1 - (1 - c) * (1 - c); }
