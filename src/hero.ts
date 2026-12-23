/**
 * M2.9 hero sprite: a 3-layer cutout puppet (body / head / weapon arm) driven by code. ART ONLY: the hitbox, physics and every
 * gameplay number still belong to GameScene's px/py + tuning.player.size; this class only draws.
 * Layers come from art/hero (generated image -> chroma key -> art/hero/build_hero.py) and live in public/art/hero.
 */
import Phaser from 'phaser';
import type { HeroTuning } from './tuning';
import { heroRigPose } from './view/rig';

/** M2.12: `hand` (just the fist) + `props` (one held-item layer per weapon, pivot = grip) make the held item match the equipped weapon;
 *  without them the hero keeps the single glove+feather 'weapon' layer for every weapon (M2.9 behaviour). */
export interface HeroPropMeta { key: string; pivot: [number, number]; texture: [number, number]; texScale: number; restDeg: number }
export interface HeroMeta { texture: [number, number]; feet: [number, number]; weaponPivot: [number, number]; headPivot: [number, number]; hand?: string; props?: Record<string, HeroPropMeta> }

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
  held?: string;                   // equipped weapon id (EntityState.held): picks the prop layer
}

export class HeroSprite {
  readonly root: Phaser.GameObjects.Container;
  private body: Phaser.GameObjects.Image;
  private head: Phaser.GameObjects.Image;
  private weapon: Phaser.GameObjects.Image;
  private hand: Phaser.GameObjects.Image | null = null;
  private props = new Map<string, { im: Phaser.GameObjects.Image; m: HeroPropMeta }>();
  private heldNow = 'quill';
  private k: number;                // display px per texture px
  private meta: HeroMeta;
  /** last applied pose, for tests / screenshots */
  info = { held: 'quill', flip: 1, weaponDeg: 0, headDeg: 0, headDy: 0, bodyDy: 0, rootAngle: 0, fill: false, tint: -1, alpha: 1, w: 0, h: 0 };

  constructor(private scene: Phaser.Scene, private cfg: HeroTuning, meta: HeroMeta) {
    this.meta = meta;
    this.k = cfg.displayH / meta.texture[1];
    const [fx, fy] = meta.feet;
    const mk = (key: string, ox: number, oy: number) => scene.add.image((ox - fx) * this.k, (oy - fy) * this.k, key).setOrigin(ox / meta.texture[0], oy / meta.texture[1]).setScale(this.k);
    // every layer: origin = its pivot, positioned at that pivot (relative to the feet)
    this.body = mk('hero-body', meta.feet[0], meta.feet[1]);
    this.head = mk('hero-head', meta.headPivot[0], meta.headPivot[1]);
    this.weapon = mk('hero-weapon', meta.weaponPivot[0], meta.weaponPivot[1]);
    const layers: Phaser.GameObjects.Image[] = [this.body, this.head];
    if (meta.hand && scene.textures.exists(meta.hand)) {
      for (const [id, pm] of Object.entries(meta.props ?? {})) {
        if (!scene.textures.exists(pm.key)) continue;
        const im = scene.add.image(this.xOf(meta.weaponPivot), this.yOf(meta.weaponPivot), pm.key).setOrigin(pm.pivot[0] / pm.texture[0], pm.pivot[1] / pm.texture[1]).setScale(this.k / pm.texScale).setVisible(false);
        this.props.set(id, { im, m: pm }); layers.push(im);
        scene.textures.get(pm.key).setFilter(Phaser.Textures.FilterMode.LINEAR);
      }
      this.hand = mk(meta.hand, meta.weaponPivot[0], meta.weaponPivot[1]).setVisible(false);
      layers.push(this.hand); scene.textures.get(meta.hand).setFilter(Phaser.Textures.FilterMode.LINEAR);
    }
    layers.push(this.weapon);
    this.root = scene.add.container(0, 0, layers).setDepth(6).setData('vp', 'feet');
    this.info.w = meta.texture[0] * this.k; this.info.h = meta.texture[1] * this.k;
    // crisp downscale of a 2.5x texture
    for (const k of ['hero-body', 'hero-head', 'hero-weapon']) scene.textures.get(k).setFilter(Phaser.Textures.FilterMode.LINEAR);
  }

  setVisible(v: boolean): void { this.root.setVisible(v); }

  update(p: HeroPose): void {
    const c = this.cfg;
    const { bodyDy, headDy, headDeg, weaponDeg, rootAngle } = heroRigPose(c, p);
    this.body.setY(this.yOf(this.meta.feet) + bodyDy);
    this.head.setPosition(this.xOf(this.meta.headPivot), this.yOf(this.meta.headPivot) + bodyDy + headDy).setAngle(headDeg);
    this.weapon.setPosition(this.xOf(this.meta.weaponPivot), this.yOf(this.meta.weaponPivot) + bodyDy).setAngle(weaponDeg);
    // held item: the quill keeps the original glove+feather layer; every other weapon = its own prop layer behind the fist layer
    const held = p.held ?? 'quill', prop = this.hand ? this.props.get(held) : undefined;
    if (held !== this.heldNow) { for (const o of this.props.values()) o.im.setVisible(false); this.heldNow = held; }
    this.weapon.setVisible(!prop); this.hand?.setVisible(!!prop);
    if (prop) {
      const px = this.xOf(this.meta.weaponPivot), py = this.yOf(this.meta.weaponPivot) + bodyDy;
      prop.im.setVisible(true).setPosition(px, py).setAngle(weaponDeg + prop.m.restDeg);
      this.hand!.setPosition(px, py).setAngle(weaponDeg);
    }
    // root: stands on the hitbox's feet line; squash/stretch about the feet (hitbox untouched)
    this.root.setPosition(p.x, p.y + p.half + c.feetDropPx).setScale(p.flip / p.sy, p.sy).setAngle(rootAngle).setAlpha(p.alpha);
    for (const im of [this.body, this.head, this.weapon, ...(this.hand ? [this.hand, ...[...this.props.values()].map((o) => o.im)] : [])]) {
      if (p.tint) im.setTint(p.tint.color).setTintMode(p.tint.mode === 'fill' ? Phaser.TintModes.FILL : p.tint.mode === 'add' ? Phaser.TintModes.ADD : Phaser.TintModes.MULTIPLY);
      else im.clearTint().setTintMode(Phaser.TintModes.MULTIPLY);
    }
    this.info = { ...this.info, held: prop ? held : 'quill', flip: p.flip, weaponDeg, headDeg, headDy, bodyDy, rootAngle, fill: p.tint?.mode === 'add' || p.tint?.mode === 'fill', tint: p.tint ? p.tint.color : -1, alpha: p.alpha };
  }

  private xOf(pv: [number, number]): number { return (pv[0] - this.meta.feet[0]) * this.k; }
  private yOf(pv: [number, number]): number { return (pv[1] - this.meta.feet[1]) * this.k; }

  destroy(): void { this.root.destroy(); }
}
