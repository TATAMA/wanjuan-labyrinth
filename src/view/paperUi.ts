/**
 * M3 2026-12-26: smooth papercraft / origami styling for UI surfaces (bottom HUD tray, dialogs & panels, floating
 * combat UI, doors). View only. Same language as papercraftProps / dioramaStage: layered cardstock, clean off-white
 * paper edges (#f4efe2 / #ede4ce), paper-thickness bevel on the lower-right rim, soft upper-left -> lower-right
 * shadow, folded page corners, stitched binding lines. No red.
 */
import Phaser from 'phaser';
import { PC } from './papercraftProps';

type G = Phaser.GameObjects.Graphics;
const SDX = 0.68, SDY = 0.36;

export const UI = {
  desk: 0x2a1d14, deskLt: 0x3b2a1d, deskDk: 0x1c130d,
  board: 0x3a281b, boardLt: 0x4a3424, boardIn: 0x2e2016,
  page: 0xf1e8d4, pageShade: 0xdcc9a2, edge: PC.paper, edge2: PC.paper2,
  brass: 0xc9a24a, brassLt: 0xe2c77a, stitch: 0xb89a6a,
  slot: 0xefe6d0, slotIn: 0x3a2c22, slotInLt: 0x4a382a,
  seal: 0xb5563a, sealDk: 0x7a3a26, sealEmpty: 0x4a3a2e,
  shadow: 0x07040a,
} as const;

/** Layered cardstock sheet: shadow, off-white paper edge, face, lower-right thickness bevel, optional folded corner. */
export function paperSheet(g: G, x: number, y: number, w: number, h: number, face: number, o: { r?: number; border?: number; shadow?: number; fold?: number; alpha?: number; faceAlpha?: number; stitch?: boolean } = {}): void {
  const r = o.r ?? 4, b = o.border ?? 2.5, a = o.alpha ?? 1, sh = o.shadow ?? 4;
  if (sh > 0) {
    g.fillStyle(UI.shadow, 0.28 * a).fillRoundedRect(x - b + sh * SDX, y - b + sh * SDY + 1, w + 2 * b, h + 2 * b, r + 1);
    g.fillStyle(UI.shadow, 0.16 * a).fillRoundedRect(x - b + sh * SDX * 1.8, y - b + sh * SDY * 1.8 + 2, w + 2 * b, h + 2 * b, r + 1);
  }
  g.fillStyle(UI.edge, a).fillRoundedRect(x - b, y - b, w + 2 * b, h + 2 * b, r + 1);
  g.fillStyle(face, (o.faceAlpha ?? 1) * a).fillRoundedRect(x, y, w, h, r);
  // paper thickness: darker cardstock edge along the lower and right rim
  g.lineStyle(1.2, PC.pageShade, 0.9 * a).beginPath();
  g.moveTo(x + r, y + h + b - 0.6); g.lineTo(x + w - r, y + h + b - 0.6);
  g.moveTo(x + w + b - 0.6, y + r); g.lineTo(x + w + b - 0.6, y + h - r);
  g.strokePath();
  // lit upper-left rim highlight
  g.lineStyle(1, 0xffffff, 0.35 * a).beginPath();
  g.moveTo(x + r, y - b + 0.6); g.lineTo(x + w - r, y - b + 0.6);
  g.moveTo(x - b + 0.6, y + r); g.lineTo(x - b + 0.6, y + h - r);
  g.strokePath();
  if (o.stitch) {
    g.lineStyle(1, UI.stitch, 0.75 * a);
    const m = 6;
    for (let sx = x + m; sx < x + w - m; sx += 7) { g.lineBetween(sx, y + m, Math.min(sx + 3.5, x + w - m), y + m); g.lineBetween(sx, y + h - m, Math.min(sx + 3.5, x + w - m), y + h - m); }
    for (let sy = y + m; sy < y + h - m; sy += 7) { g.lineBetween(x + m, sy, x + m, Math.min(sy + 3.5, y + h - m)); g.lineBetween(x + w - m, sy, x + w - m, Math.min(sy + 3.5, y + h - m)); }
  }
  if (o.fold) foldedCorner(g, x + w + b, y + h + b, o.fold, face, a);
}

/** Folded page corner at the bottom-right (cx, cy) = outer corner of the sheet. */
export function foldedCorner(g: G, cx: number, cy: number, s: number, face: number, a = 1): void {
  // shadow of the lifted flap on the page
  g.fillStyle(UI.shadow, 0.22 * a).fillTriangle(cx - s + 2.5, cy + 1.5, cx + 1.5, cy - s + 2.5, cx - s + 2.5, cy - s + 2.5);
  // the flap: underside of the page (lighter), with a crease
  g.fillStyle(UI.edge, a).fillTriangle(cx - s, cy, cx, cy - s, cx, cy);
  g.fillStyle(PC.parchment2, a).fillTriangle(cx - s + 1.5, cy - 0.5, cx - 0.5, cy - s + 1.5, cx - 0.5, cy - 0.5);
  g.lineStyle(1, PC.pageShade, 0.9 * a).lineBetween(cx - s, cy, cx, cy - s);
  void face;
}

/** Bookmark-tab / card slot: off-white paper frame around a warm dark cardstock well. */
export function paperSlot(g: G, cx: number, cy: number, w: number, h: number, o: { tab?: boolean; alpha?: number } = {}): void {
  const a = o.alpha ?? 1, x = cx - w / 2, y = cy - h / 2;
  if (o.tab) {   // bookmark tab sticking out above the slot
    g.fillStyle(UI.shadow, 0.22 * a).fillRect(x + 4 + 1.5, y - 5 + 1, w - 8, 6);
    g.fillStyle(UI.edge2, a).fillRect(x + 3, y - 6, w - 6, 7);
    g.fillStyle(UI.brass, 0.85 * a).fillRect(x + 5, y - 5, w - 10, 2);
  }
  paperSheet(g, x, y, w, h, UI.slotIn, { r: 3, border: 2, shadow: 2.5, alpha: a });
  g.fillStyle(UI.slotInLt, 0.55 * a).fillRect(x + 1.5, y + 1.5, w - 3, 2.2);   // inner top bevel
}

/** Paper ribbon bar track (HP hearts backing / stamina): parchment strip with a darker groove. */
export function paperRibbonTrack(g: G, x: number, y: number, w: number, h: number): void {
  paperSheet(g, x, y - h / 2, w, h, 0x241a12, { r: 2, border: 1.8, shadow: 2 });
}

/** Small paper tag used behind floating labels. */
export function paperTag(g: G, x: number, y: number, w: number, h: number, face: number = UI.page, a = 1): void {
  paperSheet(g, x, y, w, h, face, { r: 3, border: 2, shadow: 2.5, alpha: a });
}

const DARK_FILLS = new Set([0x0c0814, 0x120c1c, 0x1c1528, 0x15101f, 0x2a2238, 0x2a2040, 0x3a3248, 0x0a0610, 0x07040c]);
const PURPLE_STROKES = new Set([0x6b5a8a, 0x5a4a6a, 0x3a2f4a, 0x4a3f5a, 0x5a5070, 0x3a3248]);

/**
 * Dress an existing dialog / panel container as an unfolded parchment page or hardcover book card, without moving
 * any text or hit rectangle: large dark backings become dark-walnut book boards with an off-white paper edge;
 * large parchment backings get a layered backing sheet, stitched binding and a folded corner; small flat boxes
 * (rows, buttons, tabs) get paper edges instead of purple digital strokes.
 */
export function dressPaperPanels(scene: Phaser.Scene, c: Phaser.GameObjects.Container): void {
  const under = scene.add.graphics();
  const over = scene.add.graphics();
  c.addAt(under, 0);
  c.add(over);
  for (const o of c.list as Phaser.GameObjects.GameObject[]) {
    if (o.type !== 'Rectangle') continue;
    const rc = o as Phaser.GameObjects.Rectangle;
    const w = rc.width, h = rc.height;
    const b = rc.getBounds();
    const full = w >= 790 && h >= 470;
    if (full) continue;
    const fill = rc.fillColor, fa = rc.fillAlpha;
    const stroke = rc.isStroked ? rc.strokeColor : -1;
    const big = w >= 420 && h >= 150;
    if (big) {
      const light = !DARK_FILLS.has(fill) && fa > 0.5;
      if (light) {
        // parchment page: walnut backing board peeking out, layered sheet, stitching, folded corner
        under.fillStyle(UI.shadow, 0.35).fillRoundedRect(b.x - 8 + 5, b.y - 8 + 4, w + 16, h + 16, 8);
        under.fillStyle(UI.board, 1).fillRoundedRect(b.x - 8, b.y - 8, w + 16, h + 16, 7);
        under.lineStyle(2, UI.edge2, 1).strokeRoundedRect(b.x - 8, b.y - 8, w + 16, h + 16, 7);
        under.fillStyle(PC.paper2, 1).fillRoundedRect(b.x - 3.5, b.y - 3.5, w + 7, h + 7, 5);
        rc.setStrokeStyle(1.5, PC.pageShade, 0.9);
        // binding: stitched line near the left edge + ruled header line under the title
        over.lineStyle(1, UI.stitch, 0.8);
        for (let sy = b.y + 12; sy < b.y + h - 12; sy += 8) over.lineBetween(b.x + 9, sy, b.x + 9, sy + 4);
        over.lineStyle(1, PC.pageShade, 0.8).lineBetween(b.x + 22, b.y + 50, b.x + w - 18, b.y + 50);
        foldedCorner(over, b.x + w + 3, b.y + h + 3, 22, fill);
      } else {
        // dark hardcover book board
        under.fillStyle(UI.shadow, 0.4).fillRoundedRect(b.x - 6 + 5, b.y - 6 + 4, w + 12, h + 12, 8);
        under.fillStyle(UI.edge, 1).fillRoundedRect(b.x - 5, b.y - 5, w + 10, h + 10, 7);
        under.fillStyle(UI.board, 1).fillRoundedRect(b.x - 2.5, b.y - 2.5, w + 5, h + 5, 6);
        rc.setFillStyle(UI.boardIn, Math.max(fa, 0.97));
        rc.setStrokeStyle(1.5, UI.brass, 0.55);
        over.lineStyle(1, UI.stitch, 0.7);
        for (let sy = b.y + 12; sy < b.y + h - 12; sy += 8) over.lineBetween(b.x + 8, sy, b.x + 8, sy + 4);
        // thickness bevel on lower-right of the paper edge
        over.lineStyle(1.2, PC.pageShade, 0.9).lineBetween(b.x + 2, b.y + h + 4.4, b.x + w - 2, b.y + h + 4.4).lineBetween(b.x + w + 4.4, b.y + 2, b.x + w + 4.4, b.y + h - 2);
        foldedCorner(over, b.x + w + 5, b.y + h + 5, 20, UI.boardIn);
      }
      continue;
    }
    if (fa <= 0.05) continue;   // invisible hit / glow rings
    // small boxes: slots, rows, buttons, tabs
    if (DARK_FILLS.has(fill)) {
      rc.setFillStyle(UI.slotIn, fa);
      over.lineStyle(1.6, UI.edge2, 0.9).strokeRoundedRect(b.x - 1.5, b.y - 1.5, w + 3, h + 3, 3);
      over.fillStyle(UI.shadow, 0.22).fillRect(b.x + 2, b.y + h + 1.5, w, 2);
    } else if (stroke >= 0 && PURPLE_STROKES.has(stroke)) {
      rc.setStrokeStyle(rc.lineWidth, UI.edge2);
    }
    if (PURPLE_STROKES.has(stroke) && !DARK_FILLS.has(fill)) rc.setStrokeStyle(rc.lineWidth, UI.edge2);
  }
}

/** Bottom HUD tray (y 480..568): dark-walnut book desk with a layered parchment card tray, off-white paper lip at the
 *  room edge, embossed brass divider lines and grouped paper wells. Static; drawn once under the HUD controls. */
export function drawHudTray(g: G, stripH: number): void {
  const y0 = 480;
  // desk surface: walnut planks with subtle grain
  g.fillStyle(UI.desk, 1).fillRect(0, y0, 800, stripH);
  g.fillStyle(UI.deskLt, 0.55).fillRect(0, y0 + 3, 800, stripH - 6);
  for (let i = 0; i < 5; i++) { const y = y0 + 12 + i * 16; g.lineStyle(1, UI.deskDk, 0.35).lineBetween(0, y, 800, y + (i % 2 ? 1 : -1)); }
  for (let x = 60; x < 800; x += 140) g.lineStyle(1, UI.deskDk, 0.25).lineBetween(x + (x % 3) * 7, y0 + 4, x + (x % 3) * 7, y0 + stripH - 3);
  // top lip: off-white paper edge of the stage, with a brass inlay line and a soft shadow cast down onto the desk
  g.fillStyle(UI.shadow, 0.35).fillRect(0, y0 + 4, 800, 4);
  g.fillStyle(UI.edge, 1).fillRect(0, y0, 800, 3);
  g.fillStyle(UI.brass, 0.85).fillRect(0, y0 + 3, 800, 1.2);
  g.fillStyle(PC.pageShade, 0.8).fillRect(0, y0 + 4.2, 800, 0.8);
  // layered parchment card tray inset
  paperSheet(g, 6, y0 + 9, 788, stripH - 15, UI.boardIn, { r: 5, border: 2, shadow: 0 });
  g.lineStyle(1, UI.brass, 0.35).strokeRoundedRect(9, y0 + 12, 782, stripH - 21, 4);
  // group wells: owned cards / binder (left), wheel + hotkey cards (middle), Q/E + items (right)
  const well = (x: number, y: number, w: number, h: number) => {
    g.fillStyle(UI.deskDk, 0.55).fillRoundedRect(x, y, w, h, 4);
    g.lineStyle(1, UI.boardLt, 0.8).strokeRoundedRect(x, y, w, h, 4);
    g.lineStyle(1, UI.deskLt, 0.5).lineBetween(x + 3, y + h - 1, x + w - 3, y + h - 1);
  };
  well(6, y0 + 12, 330, 34);
  well(344, y0 + 12, 300, 34);
  well(348, y0 + 48, 300, 34);
  well(6, y0 + 48, 330, 34);
  // embossed brass dividers between groups
  for (const x of [340, 652]) {
    g.lineStyle(1.2, UI.deskDk, 0.8).lineBetween(x, y0 + 14, x, y0 + stripH - 10);
    g.lineStyle(1, UI.brass, 0.55).lineBetween(x + 1.2, y0 + 14, x + 1.2, y0 + stripH - 10);
  }
}
