import Phaser from 'phaser';
import { RES } from './res';

type RenderFn = (...args: any[]) => void;
type UIObject = Phaser.GameObjects.GameObject & {
  depth: number; visible: boolean; list?: Phaser.GameObjects.GameObject[];
  _renderSteps: RenderFn[]; renderWebGL: RenderFn;
};
type Cache = {
  commands: unknown[];
  texture: Phaser.Textures.CanvasTexture | null;
  image: Phaser.GameObjects.Image | null;
  original: RenderFn;
  left: number; top: number;
  supported: boolean;
};

/** Phaser 4 tessellates Graphics again on every rendered frame. Bake UI graphics at the current resolution. */
function bounds(c: any[]): { left: number; top: number; w: number; h: number } | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, maxLine = 1;
  const add = (x: number, y: number, r = 0) => {
    x0 = Math.min(x0, x - r); y0 = Math.min(y0, y - r);
    x1 = Math.max(x1, x + r); y1 = Math.max(y1, y + r);
  };
  // Canvas-style transform stack (save/restore/translate/rotate) so tilted sticker pieces stay cacheable.
  type M = [number, number, number, number, number, number];
  let m: M = [1, 0, 0, 1, 0, 0];
  const stack: M[] = [];
  const mul = (n: M) => {
    m = [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  };
  const sc = () => Math.max(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3]));
  const pt = (x: number, y: number, r = 0) => add(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5], r * sc());
  for (let i = 0; i < c.length;) {
    const cmd = c[i++];
    switch (cmd) {
      case 0: pt(c[i], c[i + 1], Math.abs(c[i + 2])); i += 7; break;
      case 1: case 2: case 8: case 9: break;
      case 3:
        pt(c[i], c[i + 1]); pt(c[i] + c[i + 2], c[i + 1]); pt(c[i], c[i + 1] + c[i + 3]); pt(c[i] + c[i + 2], c[i + 1] + c[i + 3]); i += 4; break;
      case 4: case 5: pt(c[i], c[i + 1]); i += 2; break;
      case 6: maxLine = Math.max(maxLine, c[i] * sc()); i += 3; break;
      case 7: i += 2; break;
      case 10: case 11:
        pt(c[i], c[i + 1]); pt(c[i + 2], c[i + 3]); pt(c[i + 4], c[i + 5]); i += 6; break;
      case 14: stack.push([...m] as M); break;
      case 15: { const s = stack.pop(); if (!s) return null; m = s; break; }
      case 16: mul([1, 0, 0, 1, c[i], c[i + 1]]); i += 2; break;
      case 17: mul([c[i], 0, 0, c[i + 1], 0, 0]); i += 2; break;
      case 18: { const co = Math.cos(c[i]), si = Math.sin(c[i]); mul([co, si, -si, co, 0, 0]); i += 1; break; }
      default: return null;
    }
  }
  if (![x0, y0, x1, y1].every(Number.isFinite)) return null;
  const pad = maxLine * 2 + 3;
  const left = Math.floor(x0 - pad), top = Math.floor(y0 - pad);
  const w = Math.ceil((x1 + pad - left) / 2) * 2;
  const h = Math.ceil((y1 + pad - top) / 2) * 2;
  if (w > 2400 || h > 2400) return null;
  return { left, top, w, h };
}


const SHADOW = 0x18100a;
const rgba = (c: number, a: number) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;

/**
 * 2027-01-02: Phaser WebGL Graphics rasterise fills/strokes without antialiasing, so tilted sticker edges and
 * rounded corners stair-stepped. Replay the Graphics command buffer onto a Canvas2D texture instead, which
 * antialiases every path. Paper drop shadows (fill colour 0x18100a) get a soft blur so stacked sheets read as
 * cut paper separated by shadow rather than by outlines.
 */
function replayCanvas(ctx: CanvasRenderingContext2D, c: any[], res: number, dx: number, dy: number): boolean {
  ctx.save();
  ctx.setTransform(res, 0, 0, res, dx * res, dy * res);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'butt';
  let fill = '#000', fillA = 1, fillCol = 0, stroke = '#000';
  let path = new Path2D();
  let cx = 0, cy = 0, started = false;
  const stack: Array<[string, number, number, string]> = [];
  for (let i = 0; i < c.length;) {
    const cmd = c[i++];
    switch (cmd) {
      case 0: {
        const [x, y, r, a0, a1, ccw] = [c[i], c[i + 1], Math.abs(c[i + 2]), c[i + 3], c[i + 4], !!c[i + 5]];
        i += 7;
        if (!started) { path.moveTo(x + Math.cos(a0) * r, y + Math.sin(a0) * r); started = true; }
        path.arc(x, y, r, a0, a1, ccw);
        const end = ccw && a1 > a0 ? a1 - Math.PI * 2 : (!ccw && a1 < a0 ? a1 + Math.PI * 2 : a1);
        cx = x + Math.cos(end) * r; cy = y + Math.sin(end) * r;
        break;
      }
      case 1: path = new Path2D(); started = false; break;
      case 2: path.closePath(); break;
      case 3: { // FILL_RECT draws immediately (not part of the current path)
        const q = new Path2D(); q.rect(c[i], c[i + 1], c[i + 2], c[i + 3]);
        ctx.fillStyle = fill; ctx.fill(q); i += 4; break;
      }
      case 4: if (!started) { path.moveTo(c[i], c[i + 1]); started = true; } else path.lineTo(c[i], c[i + 1]); cx = c[i]; cy = c[i + 1]; i += 2; break;
      case 5: path.moveTo(c[i], c[i + 1]); started = true; cx = c[i]; cy = c[i + 1]; i += 2; break;
      case 6: ctx.lineWidth = c[i]; stroke = rgba(c[i + 1], c[i + 2]); i += 3; break;
      case 7: fillCol = c[i]; fillA = c[i + 1]; fill = rgba(fillCol, fillA); i += 2; break;
      case 8:
        if (fillCol === SHADOW && fillA < 0.6) {
          ctx.save();
          ctx.shadowColor = rgba(SHADOW, Math.min(1, fillA * 1.6));
          ctx.shadowBlur = 2.2 * res;
          ctx.shadowOffsetX = 0.6 * res; ctx.shadowOffsetY = 0.8 * res;
          ctx.fillStyle = fill;
          ctx.fill(path);
          ctx.restore();
        } else { ctx.fillStyle = fill; ctx.fill(path); }
        break;
      case 9: ctx.strokeStyle = stroke; ctx.stroke(path); break;
      case 10: {
        const t = new Path2D(); t.moveTo(c[i], c[i + 1]); t.lineTo(c[i + 2], c[i + 3]); t.lineTo(c[i + 4], c[i + 5]); t.closePath();
        ctx.fillStyle = fill; ctx.fill(t); i += 6; break;
      }
      case 11: {
        const t = new Path2D(); t.moveTo(c[i], c[i + 1]); t.lineTo(c[i + 2], c[i + 3]); t.lineTo(c[i + 4], c[i + 5]); t.closePath();
        ctx.strokeStyle = stroke; ctx.stroke(t); i += 6; break;
      }
      case 14: stack.push([fill, fillCol, fillA, stroke]); ctx.save(); break;
      case 15: { const st = stack.pop(); if (st) { [fill, fillCol, fillA, stroke] = st; } ctx.restore(); break; }
      case 16: ctx.translate(c[i], c[i + 1]); i += 2; break;
      case 17: ctx.scale(c[i], c[i + 1]); i += 2; break;
      case 18: ctx.rotate(c[i]); i += 1; break;
      default: ctx.restore(); return false;
    }
  }
  ctx.restore();
  return true;
}

let serial = 0;

export function cachePaperUi(scene: Phaser.Scene): void {
  if (scene.game.renderer.type !== Phaser.WEBGL) return;
  const caches = new Map<Phaser.GameObjects.Graphics, Cache>();

  const release = (g: Phaser.GameObjects.Graphics) => {
    const c = caches.get(g);
    if (!c) return;
    caches.delete(g);
    c.image?.destroy();
    if (c.texture) scene.textures.remove(c.texture.key);
  };

  const bake = (g: Phaser.GameObjects.Graphics) => {
    let c = caches.get(g);
    if (!c) {
      const o = g as unknown as UIObject;
      if (!o._renderSteps || o._renderSteps.length !== 1) return;
      c = { commands: [], texture: null, image: null, original: o._renderSteps[0], left: 0, top: 0, supported: true };
      caches.set(g, c);
      const cache = c;
      o._renderSteps[0] = (...args: any[]) => {
        const im = cache.image;
        if (!im || !cache.texture || !cache.supported) { cache.original(...args); return; }
        const lx = cache.left * g.scaleX, ly = cache.top * g.scaleY;
        const cos = Math.cos(g.rotation), sin = Math.sin(g.rotation);
        im.setPosition(g.x + lx * cos - ly * sin, g.y + lx * sin + ly * cos);
        im.setRotation(g.rotation).setScale(g.scaleX / RES, g.scaleY / RES);
        im.setAlpha(g.alpha).setScrollFactor(g.scrollFactorX, g.scrollFactorY).setBlendMode(g.blendMode);
        (im as unknown as UIObject).renderWebGL(args[0], im, args[2], args[3]);
      };
      g.once(Phaser.GameObjects.Events.DESTROY, () => release(g));
    }
    const cmd = g.commandBuffer;
    if (c.commands.length === cmd.length && cmd.every((v: unknown, i: number) => v === c!.commands[i])) return;
    c.commands = cmd.slice();
    const b = bounds(cmd);
    c.supported = !!b;
    if (!b) return;
    const w = b.w * RES, h = b.h * RES;
    if (c.texture && (c.texture.width !== w || c.texture.height !== h)) {
      c.texture.setSize(w, h);
      c.image?.setTexture(c.texture.key);
    }
    if (!c.texture) {
      c.texture = scene.textures.createCanvas('wj-paper-ui-' + (++serial), w, h);
      if (!c.texture) { c.supported = false; return; }
      c.texture.setFilter(Phaser.Textures.FilterMode.LINEAR);
      c.image = scene.make.image({}, false);
      c.image.setTexture(c.texture.key).setOrigin(0, 0);
    }
    c.left = b.left; c.top = b.top;
    const ctx = c.texture.getContext();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!replayCanvas(ctx, cmd, RES, -b.left, -b.top)) {
      // Unknown command: fall back to the WebGL bake for this object.
      c.supported = false;
      return;
    }
    c.texture.refresh();
    c.texture.setFilter(Phaser.Textures.FilterMode.LINEAR);
  };

  const visit = (list: Phaser.GameObjects.GameObject[], ui: boolean) => {
    for (const obj of list) {
      const o = obj as UIObject;
      if (!o.active || !o.visible) continue;
      const isUi = ui || o.depth >= 19;
      if (isUi && obj.type === 'Graphics') bake(obj as Phaser.GameObjects.Graphics);
      else if (o.list) visit(o.list, isUi);
    }
  };
  const prepare = () => visit(scene.children.list, false);
  scene.events.on(Phaser.Scenes.Events.PRE_RENDER, prepare);
  const cleanup = () => {
    scene.events.off(Phaser.Scenes.Events.PRE_RENDER, prepare);
    scene.events.off(Phaser.Scenes.Events.SHUTDOWN, cleanup);
    scene.events.off(Phaser.Scenes.Events.DESTROY, cleanup);
    for (const g of [...caches.keys()]) release(g);
  };
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, cleanup);
}

/** Phaser text redraws its canvas even when the same colour is assigned again. */
export function cacheTextColors(t: Phaser.GameObjects.Text): Phaser.GameObjects.Text {
  const setColor = t.setColor.bind(t);
  const setBackground = t.setBackgroundColor.bind(t);
  t.setColor = (color: string) => t.style.color === color ? t : setColor(color);
  t.setBackgroundColor = (color: string) => t.style.backgroundColor === color ? t : setBackground(color);
  return t;
}
