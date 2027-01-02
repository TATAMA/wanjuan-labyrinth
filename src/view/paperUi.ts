/**
 * Paper Mario papercraft UI toolkit (2027-01-01 full UI overhaul).
 * Matches the origami cat hero & enemies: bright layered cardstock stickers, thick clean even-width
 * off-white die-cut borders (#f8f3e6), crisp espresso ink outlines (#3a2518), warm honey-kraft &
 * cream surfaces, soft down-right drop shadows, folded corners, and origami ribbon headers.
 * HARD RULE: ZERO red anywhere (red is reserved exclusively for enemy telegraphs).
 */
import Phaser from 'phaser';
import { PC } from './papercraftProps';

type G = Phaser.GameObjects.Graphics;
const SDX = 0.65, SDY = 0.85;

export const UI = {
  // Warm craft desk & cardboard backing (matches hero + diorama chairs/bookshelves)
  desk: 0xb98d5c, deskLt: 0xcfa776, deskDk: 0x8f673e,
  board: 0x9b7044, boardLt: 0xb88b5a, boardIn: 0xfbf4e4,
  // Bright cream & parchment paper faces
  page: 0xfbf5e6, pageWarm: 0xf3e7cc, pageShade: 0xd8c59e,
  edge: 0xf8f3e6, edge2: 0xefe6d2,
  ink: 0x3a2518, inkSoft: 0x6b503b,
  // Accents (all strictly non-red)
  gold: 0xf2b63d, goldLt: 0xffd978, goldDk: 0xc2861c,
  brass: 0xd4a448, brassLt: 0xedd07e, stitch: 0xb59164,
  teal: 0x2ca69a, tealLt: 0x5fd1c5, tealDk: 0x1d756c,
  green: 0x58b368, greenLt: 0x88d994, greenDk: 0x3c8549,
  indigo: 0x4863a8, indigoLt: 0x6f8ad1, indigoDk: 0x31457d,
  violet: 0x6c5aa6, sky: 0x4a93c9, amber: 0xd99b38,
  // Slots & wells
  slot: 0xf5ebd6, slotIn: 0x5a4332, slotInLt: 0x705642, slotLight: 0xeadbc0,
  // Non-red HP tokens (teal-jade origami hearts; legacy names kept for compatibility)
  hp: 0x2ca69a, hpLt: 0x63d6ca, hpDk: 0x1d786f, hpEmpty: 0xd9cbb0,
  seal: 0x2ca69a, sealDk: 0x1d786f, sealEmpty: 0xd9cbb0,
  shadow: 0x18100a,
} as const;

export const CAT_COLOR: Record<string, { main: number; lt: number; css: string }> = {
  spell: { main: 0x4863a8, lt: 0x6e89cf, css: '#365094' },
  weapon: { main: 0xd99b38, lt: 0xf0bc5c, css: '#9c6614' },
  item: { main: 0x4ca366, lt: 0x78c98f, css: '#2f7846' },
  buff: { main: 0x2ca69a, lt: 0x5fd1c5, css: '#1c786f' },
  event: { main: 0x4a93c9, lt: 0x7ab8e6, css: '#2b6c9e' },
  designated: { main: 0xe6a92e, lt: 0xffd36e, css: '#94620a' },
};

/** Layered Paper Mario cardstock sticker: soft down-right shadow, thick even off-white die-cut edge, crisp espresso outline, face, lower-right bevel, optional stitching & folded corner. */
export function paperSheet(
  g: G, x: number, y: number, w: number, h: number, face: number,
  o: { r?: number; border?: number; shadow?: number; fold?: number; alpha?: number; faceAlpha?: number; stitch?: boolean; outline?: number } = {},
): void {
  const r = o.r ?? 6, b = o.border ?? 3, a = o.alpha ?? 1, sh = o.shadow ?? 4;
  // 2027-01-02 cut-paper pass: no dark outlines. Stacked paper layers; depth comes only from the soft
  // shadow the upper sheet casts down-right onto the sheet below (blurred when baked, see paperUiCache).
  const ox = Math.max(1.6, sh * SDX), oy = Math.max(2.0, sh * SDY);
  g.fillStyle(UI.shadow, 0.30 * a).fillRoundedRect(x - b + ox, y - b + oy, w + 2 * b, h + 2 * b, r + 2);
  // Off-white cut-paper rim (the sheet's own paper edge)
  g.fillStyle(UI.edge, a).fillRoundedRect(x - b, y - b, w + 2 * b, h + 2 * b, r + 2);
  // Inner face is a second sheet laid on the rim: its own soft down-right shadow separates the two papers
  if (b > 0.5) g.fillStyle(UI.shadow, 0.22 * a).fillRoundedRect(x + 1.1, y + 1.4, w, h, r);
  g.fillStyle(face, (o.faceAlpha ?? 1) * a).fillRoundedRect(x, y, w, h, r);
  if (o.stitch) {
    g.lineStyle(1.1, UI.stitch, 0.75 * a);
    const m = 7;
    for (let sx = x + m; sx < x + w - m; sx += 8) {
      g.lineBetween(sx, y + m, Math.min(sx + 4, x + w - m), y + m);
      g.lineBetween(sx, y + h - m, Math.min(sx + 4, x + w - m), y + h - m);
    }
    for (let sy = y + m; sy < y + h - m; sy += 8) {
      g.lineBetween(x + m, sy, x + m, Math.min(sy + 4, y + h - m));
      g.lineBetween(x + w - m, sy, x + w - m, Math.min(sy + 4, y + h - m));
    }
  }
  if (o.fold) foldedCorner(g, x + w + b, y + h + b, o.fold, face, a);
}

/** Folded page corner at the bottom-right (cx, cy) = outer corner of the sheet. */
export function foldedCorner(g: G, cx: number, cy: number, s: number, _face: number, a = 1): void {
  g.fillStyle(UI.shadow, 0.2 * a).fillTriangle(cx - s + 2, cy + 1.5, cx + 1.5, cy - s + 2, cx - s + 2, cy - s + 2);
  g.fillStyle(UI.edge, a).fillTriangle(cx - s, cy, cx, cy - s, cx, cy);
  g.fillStyle(UI.pageWarm, a).fillTriangle(cx - s + 1.5, cy - 0.5, cx - 0.5, cy - s + 1.5, cx - 0.5, cy - 0.5);
  // fold crease: a soft shadow line of the folded flap onto the sheet (no ink stroke)
  g.lineStyle(1.2, UI.shadow, 0.22 * a).lineBetween(cx - s + 1.2, cy + 1.2, cx + 1.2, cy - s + 1.2);
}

/** Paper Mario folded header ribbon banner with swallowtail ends & thick die-cut border. */
export function paperRibbon(g: G, cx: number, cy: number, w: number, h: number, face: number = UI.indigo, a = 1): void {
  const x = cx - w / 2, y = cy - h / 2, tail = 14, b = 3;
  // Shadow
  g.fillStyle(UI.shadow, 0.26 * a).fillRoundedRect(x - b + 3, y - b + 3.5, w + 2 * b, h + 2 * b, 6);
  // Left & right swallowtail ribbon flaps
  const v2 = (arr: Array<[number, number]>) => arr.map(([px, py]) => new Phaser.Math.Vector2(px, py));
  const drawTail = (sx: number, dir: number) => {
    g.fillStyle(UI.edge, a).fillPoints(v2([
      [sx, y - b + 4], [sx + dir * (tail + b), y - b + 4],
      [sx + dir * (tail - 4), cy + 2], [sx + dir * (tail + b), y + h + b + 2],
      [sx, y + h + b + 2],
    ]), true);
    g.fillStyle(UI.deskDk, a).fillPoints(v2([
      [sx, y + 5], [sx + dir * tail, y + 5],
      [sx + dir * (tail - 6), cy + 2], [sx + dir * tail, y + h + 1],
      [sx, y + h + 1],
    ]), true);
  };
  drawTail(x + 2, -1);
  drawTail(x + w - 2, 1);
  // Main ribbon plaque
  paperSheet(g, x, y, w, h, face, { r: 6, border: b, shadow: 0, alpha: a, outline: 2 });
  // Highlight strip along top
  g.fillStyle(0xffffff, 0.16 * a).fillRoundedRect(x + 3, y + 2, w - 6, h * 0.34, 3);
}

/** Tactile cut-paper sticker button with thick white border, espresso ink outline, and 3D bottom paper lip. */
export function paperButton(g: G, x: number, y: number, w: number, h: number, face: number = UI.gold, o: { r?: number; border?: number; shadow?: number; alpha?: number } = {}): void {
  const r = o.r ?? 8, b = o.border ?? 3, a = o.alpha ?? 1, sh = o.shadow ?? 3.5;
  paperSheet(g, x, y, w, h, face, { r, border: b, shadow: sh, alpha: a, outline: 2 });
  // Bottom 3D cardstock lip inside button
  g.fillStyle(UI.ink, 0.14 * a).fillRoundedRect(x + 1, y + h - 5, w - 2, 4, 2);
  g.fillStyle(0xffffff, 0.25 * a).fillRoundedRect(x + 3, y + 2, w - 6, Math.max(4, h * 0.28), 3);
}

/** Cut-paper origami heart token for player HP (teal-jade when full, recessed cream when empty — ZERO RED). */
export function paperHeart(g: G, cx: number, cy: number, size = 14, filled = true): void {
  const r = size * 0.5;
  const pts = (dx: number, dy: number, s: number) => [
    new Phaser.Math.Vector2(cx + dx, cy + dy + s * 0.88),
    new Phaser.Math.Vector2(cx + dx - s * 0.96, cy + dy - s * 0.05),
    new Phaser.Math.Vector2(cx + dx - s * 0.72, cy + dy - s * 0.74),
    new Phaser.Math.Vector2(cx + dx - s * 0.18, cy + dy - s * 0.74),
    new Phaser.Math.Vector2(cx + dx, cy + dy - s * 0.38),
    new Phaser.Math.Vector2(cx + dx + s * 0.18, cy + dy - s * 0.74),
    new Phaser.Math.Vector2(cx + dx + s * 0.72, cy + dy - s * 0.74),
    new Phaser.Math.Vector2(cx + dx + s * 0.96, cy + dy - s * 0.05),
  ];
  // Soft drop shadow
  g.fillStyle(UI.shadow, 0.3).fillPoints(pts(1.8, 2.4, r + 2.6), true);
  // Thick off-white die-cut sticker border
  g.fillStyle(UI.edge, 1).fillPoints(pts(0, 0, r + 2.8), true);
  if (filled) {
    // Full origami heart: left bright teal-jade facet, right slightly deeper teal-jade facet (origami crease!)
    g.fillStyle(UI.hpLt, 1).fillPoints(pts(0, 0, r), true);
    g.fillStyle(UI.hp, 1).fillPoints([
      new Phaser.Math.Vector2(cx, cy + r * 0.88),
      new Phaser.Math.Vector2(cx, cy - r * 0.38),
      new Phaser.Math.Vector2(cx + r * 0.18, cy - r * 0.74),
      new Phaser.Math.Vector2(cx + r * 0.72, cy - r * 0.74),
      new Phaser.Math.Vector2(cx + r * 0.96, cy - r * 0.05),
    ], true);
    // Tiny cream highlight dot on top-left facet
    g.fillStyle(0xffffff, 0.55).fillCircle(cx - r * 0.42, cy - r * 0.35, Math.max(1.3, r * 0.18));
    // Crisp espresso outline + center crease
    // (no outline: the off-white die-cut border + shadow separate the heart from the sheet)
    g.lineStyle(0.9, UI.hpDk, 0.55).lineBetween(cx, cy - r * 0.36, cx, cy + r * 0.84);
  } else {
    g.fillStyle(UI.hpEmpty, 1).fillPoints(pts(0, 0, r), true);
    g.fillStyle(UI.shadow, 0.16).fillPoints(pts(0.8, 1.0, r), true);
    g.fillStyle(UI.hpEmpty, 1).fillPoints(pts(0, 0, r * 0.9), true);
  }
}

/** Bookmark-tab / card slot: thick off-white paper sticker frame around a warm cardstock well. */
export function paperSlot(g: G, cx: number, cy: number, w: number, h: number, o: { tab?: boolean; tabColor?: number; alpha?: number; face?: number } = {}): void {
  const a = o.alpha ?? 1, x = cx - w / 2, y = cy - h / 2;
  if (o.tab) {
    g.fillStyle(UI.shadow, 0.24 * a).fillRoundedRect(x + 4 + 1.8, y - 7 + 2, w - 8, 8, 2);
    g.fillStyle(UI.edge, a).fillRoundedRect(x + 2.5, y - 8.5, w - 5, 10, 3);
    g.fillStyle(o.tabColor ?? UI.gold, a).fillRoundedRect(x + 5, y - 6.5, w - 10, 6, 2);
    g.fillStyle(UI.shadow, 0.18 * a).fillRoundedRect(x + 5.8, y - 5.6, w - 10, 6, 2);
    g.fillStyle(o.tabColor ?? UI.gold, a).fillRoundedRect(x + 5, y - 6.5, w - 10, 6, 2);
  }
  // Little cream paper card: thick off-white die-cut border, bold ink outline, soft down-right shadow
  paperSheet(g, x, y, w, h, o.face ?? UI.pageWarm, { r: 4, border: 3, shadow: 3.2, alpha: a, outline: 1.9 });
  // recessed well: inner shadow along the top-left of the inset paper
  g.fillStyle(UI.shadow, 0.10 * a).fillRoundedRect(x + 2, y + 2, w - 4, h - 4, 2.5);
  g.fillStyle(o.face ?? UI.pageWarm, a).fillRoundedRect(x + 2.8, y + 3, w - 5.2, h - 5.2, 2.2);
}

/** Procedural Paper Mario collectible card frame (for 38 cards across 6 categories, ZERO RED). */
export function paperCardFace(
  g: G, cx: number, cy: number, w: number, h: number,
  cat: string, designated = false, selected = false,
): void {
  const x = cx - w / 2, y = cy - h / 2;
  const pal = CAT_COLOR[designated ? 'designated' : cat] ?? CAT_COLOR.buff;
  // Thick die-cut cream sticker card with warm parchment face
  paperSheet(g, x, y, w, h, UI.page, { r: 8, border: 3.5, shadow: selected ? 6 : 4, fold: 16, outline: 2 });
  if (designated) {
    // designated card: gold foil paper rim laid under the cream face (no gold frame line)
    g.fillStyle(UI.gold, 0.95).fillRoundedRect(x + 1.5, y + 1.5, w - 3, h - 3, 7);
    g.fillStyle(UI.shadow, 0.18).fillRoundedRect(x + 5, y + 5.2, w - 8, h - 8, 5);
    g.fillStyle(UI.page, 1).fillRoundedRect(x + 4, y + 4, w - 8, h - 8, 5);
  }
  // Colored origami header band inside top of card
  g.fillStyle(pal.main, 1).fillRoundedRect(x + 4, y + 4, w - 8, 26, { tl: 5, tr: 5, bl: 2, br: 2 });
  g.fillStyle(pal.lt, 0.45).fillRect(x + 6, y + 5, w - 12, 8);
  g.fillStyle(UI.shadow, 0.22).fillRect(x + 4, y + 30, w - 8, 1.6);
  // Subtle cream inner rule frame
  g.fillStyle(UI.pageShade, 0.55).fillRoundedRect(x + 6, y + 34.8, w - 12, h - 42, 4);
  g.fillStyle(UI.page, 1).fillRoundedRect(x + 6.8, y + 34.8, w - 13.6, h - 43.6, 3.4);
  // Optional golden foil corner accent for 指定卡
  if (designated) {
  }
}

/** Paper ribbon bar track: cream die-cut strip with a warm recessed groove. */
export function paperRibbonTrack(g: G, x: number, y: number, w: number, h: number): void {
  paperSheet(g, x, y - h / 2, w, h, UI.slotIn, { r: 4, border: 2, shadow: 2, outline: 1.5 });
}

/** Small cut-paper sticker tag used behind floating labels / status badges. */
export function paperTag(g: G, x: number, y: number, w: number, h: number, face: number = UI.page, a = 1): void {
  paperSheet(g, x, y, w, h, face, { r: 5, border: 2.2, shadow: 2.5, alpha: a, outline: 1.6 });
}

const DARK_FILLS = new Set([0x0c0814, 0x120c1c, 0x1c1528, 0x15101f, 0x2a2238, 0x2a2040, 0x3a3248, 0x0a0610, 0x07040c]);
const PURPLE_STROKES = new Set([0x6b5a8a, 0x5a4a6a, 0x3a2f4a, 0x4a3f5a, 0x5a5070, 0x3a3248]);

/**
 * Dress an existing dialog / panel container in the bright Paper Mario cardstock style without shifting
 * any hit rectangles: large panels become layered honey-kraft book boards topped with bright cream
 * cardstock, thick off-white die-cut edges, crisp espresso ink outlines, stitching & folded corners;
 * small boxes get clean paper sticker edges instead of dark purple digital outlines.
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
    if (big && fa <= 0.05) continue;   // invisible outline-only frames (e.g. 禁書令 inner rule) must not become dark panels
    if (big) {
      const light = !DARK_FILLS.has(fill) && fa > 0.5;
      // Outer drop shadow + thick off-white die-cut border + warm kraft cardboard backing frame
      under.fillStyle(UI.shadow, 0.34).fillRoundedRect(b.x - 10 + 5, b.y - 10 + 6, w + 20, h + 20, 12);
      under.fillStyle(UI.edge, 1).fillRoundedRect(b.x - 10, b.y - 10, w + 20, h + 20, 11);
      under.fillStyle(UI.desk, 1).fillRoundedRect(b.x - 6, b.y - 6, w + 12, h + 12, 9);
      // kraft board casts a soft shadow onto the off-white rim sheet (no ink outline)
      under.fillStyle(UI.shadow, 0.22).fillRoundedRect(b.x - 6 + 1.4, b.y - 6 + 1.8, w + 12, h + 12, 9);
      under.fillStyle(UI.desk, 1).fillRoundedRect(b.x - 6, b.y - 6, w + 12, h + 12, 9);
      if (light) {
        // Bright cream cardstock sheet on top of kraft backing
        rc.setFillStyle(UI.page, Math.max(fa, 0.98));
        rc.setStrokeStyle(1.8, UI.ink, 0);
        over.lineStyle(1.1, UI.stitch, 0.8);
        for (let sy = b.y + 14; sy < b.y + h - 14; sy += 8) over.lineBetween(b.x + 10, sy, b.x + 10, sy + 4);
        foldedCorner(over, b.x + w + 4, b.y + h + 4, 22, UI.page);
      } else {
        // Panels that still use light text: warm rich espresso-kraft cardstock (never pitch-black/purple)
        rc.setFillStyle(0x4a3626, Math.max(fa, 0.97));
        rc.setStrokeStyle(1.8, UI.edge2, 0);
        over.lineStyle(1.1, UI.gold, 0.55);
        for (let sy = b.y + 14; sy < b.y + h - 14; sy += 8) over.lineBetween(b.x + 10, sy, b.x + 10, sy + 4);
        foldedCorner(over, b.x + w + 4, b.y + h + 4, 20, 0x4a3626);
      }
      continue;
    }
    if (fa <= 0.05) continue;
    if (DARK_FILLS.has(fill)) {
      rc.setFillStyle(UI.slotIn, fa);
      over.fillStyle(UI.edge, 0.95).fillRoundedRect(b.x - 2.5, b.y - 2.5, w + 5, h + 5, 5);
      over.fillStyle(UI.shadow, 0.2).fillRoundedRect(b.x + 1, b.y + 1.2, w, h, 4);
      rc.setStrokeStyle(rc.lineWidth, rc.strokeColor, 0);
      over.fillStyle(rc.fillColor, fa).fillRoundedRect(b.x, b.y, w, h, 4);
      over.fillStyle(UI.shadow, 0.18).fillRect(b.x + 2, b.y + h + 2, w, 2);
    } else if (stroke >= 0 && PURPLE_STROKES.has(stroke)) {
      rc.setStrokeStyle(rc.lineWidth, UI.edge);
    }
  }
}

/** Bold tilted cut-paper sticker (2027-01-02 HUD boost): draws paperSheet rotated by `deg` around the rect centre. */
export function tiltedSticker(
  g: G, x: number, y: number, w: number, h: number, face: number, deg: number,
  o: { r?: number; border?: number; shadow?: number; fold?: number; alpha?: number; outline?: number } = {},
): void {
  const cx = x + w / 2, cy = y + h / 2;
  g.save();
  g.translateCanvas(cx, cy);
  g.rotateCanvas(Phaser.Math.DegToRad(deg));
  g.translateCanvas(-cx, -cy);
  paperSheet(g, x, y, w, h, face, { border: 4, shadow: 5, outline: 2.3, r: 8, ...o });
  g.restore();
}

/** Bottom HUD strip (y 480..568): a warm kraft desk with separate chunky tilted paper stickers laid on it
 *  (binder, weapon / hotkey cards + potions + items, skill status) instead of one flat tray. */
export function drawHudTray(g: G, stripH: number): void {
  const y0 = 480;
  // Warm honey-kraft cardboard desk
  g.fillStyle(UI.desk, 1).fillRect(0, y0, 800, stripH);
  g.fillStyle(UI.deskLt, 0.55).fillRect(0, y0 + 6, 800, stripH - 10);
  g.lineStyle(1, UI.deskDk, 0.2);
  for (let x = -stripH; x < 800 + stripH; x += 18) g.lineBetween(x, y0 + 6, x + stripH, y0 + stripH);
  // Thick off-white cut-paper lip where the desk meets the room + crisp ink seam
  g.fillStyle(UI.shadow, 0.28).fillRect(0, y0 + 6, 800, 4);
  g.fillStyle(UI.edge, 1).fillRect(0, y0, 800, 5);
  g.fillStyle(UI.ink, 0.9).fillRect(0, y0 + 5, 800, 1.6);
  // Separate sticker pieces laid on the desk, each slightly tilted
  tiltedSticker(g, 12, y0 + 15, 318, 62, UI.page, -1.6, { fold: 14 });
  tiltedSticker(g, 344, y0 + 15, 312, 62, 0xfdf3dc, 1.4);
  tiltedSticker(g, 670, y0 + 15, 118, 62, UI.page, -2.2);
}

/**
 * View-only colour remap for UI text (floating combat text, codex labels): any reddish / salmon / coral colour is
 * swapped for a warm ink tone, because red is reserved for enemy telegraphs. Non-red colours pass through unchanged.
 */
const RED_TEXT_REMAP: Record<string, string> = {
  '#ff8a7a': '#74552c', '#ff5a4a': '#74552c', '#ff6a5a': '#74552c', '#ff7a6a': '#74552c',
  '#d0243c': '#8a5410', '#ffb070': '#74552c', '#ff9a7a': '#74552c',
};
export function paperTextColor(css: string): string {
  const k = css.toLowerCase();
  if (RED_TEXT_REMAP[k]) return RED_TEXT_REMAP[k];
  const m = /^#([0-9a-f]{6})$/.exec(k);
  if (!m) return css;
  const v = parseInt(m[1], 16), r = v >> 16, g = (v >> 8) & 255, b = v & 255;
  // strong red: red clearly dominates both green and blue
  if (r > 150 && r > g * 1.55 && r > b * 1.55) return '#74552c';
  return css;
}

/** Integer form of paperTextColor for UI strokes / tints (red item colours -> warm amber). */
export function paperUiInt(c: number): number {
  const css = paperTextColor('#' + c.toString(16).padStart(6, '0'));
  return css.toLowerCase() === '#' + c.toString(16).padStart(6, '0') ? c : parseInt(css.slice(1), 16);
}
