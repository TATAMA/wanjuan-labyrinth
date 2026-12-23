/** M2.11: per-frame pooled images for manifest art that is redrawn every frame (pickups, traps). begin() -> put()* -> end(). */
import Phaser from 'phaser';
import { artKey } from '../manifest';

export class SpritePool {
  private pool: Phaser.GameObjects.Image[] = [];
  private used = 0;
  constructor(private scene: Phaser.Scene, private depth: number) {}
  begin(): void { this.used = 0; }
  /** Draw `file` centred at (x, y) with its longest side = size px. Returns the image for extra styling. */
  put(file: string, x: number, y: number, size: number, alpha = 1, angle = 0): Phaser.GameObjects.Image | null {
    const key = artKey(file);
    if (!this.scene.textures.exists(key)) return null;
    let im = this.pool[this.used];
    if (!im) { im = this.scene.add.image(0, 0, key).setDepth(this.depth); this.pool.push(im); }
    this.used++;
    if (im.texture.key !== key) im.setTexture(key);
    const s = size / Math.max(im.width, im.height);
    return im.setVisible(true).setPosition(x, y).setScale(s).setAlpha(alpha).setAngle(angle).clearTint();
  }
  /** images drawn this frame (3/4 view projection) */
  usedImages(): Phaser.GameObjects.Image[] { return this.pool.slice(0, this.used); }
  end(): void { for (let i = this.used; i < this.pool.length; i++) this.pool[i].setVisible(false); }
  get count(): number { return this.used; }
}
