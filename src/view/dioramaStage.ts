/**
 * M3 3D Diorama Stage Renderer (AGD-31 Floor 1 prototype, designed to scale to Floors 2-5).
 * View-only: uses viewProj.ts proj()/scaleAt() without altering collision, footprints, doors, or HUD.
 *
 * Four depth pillars:
 *  1. Cutaway papercraft stage-box walls (3-tone planar shading, thick side walls, 4 corner columns,
 *     foreground bottom cutaway lip strictly <= 480 with clean south-door notch, recessed 3D door architraves).
 *  2. Multi-layered recessed back wall (5 architectural bays, projecting 3-tone pilasters, recessed bookshelves
 *     under shadowed cornice overhang, arched transom windows casting subtle warm diagonal light shafts).
 *  3. Wall-floor ambient occlusion (AO) creases, spatial floor light falloff, sconce light pools, and beveled
 *     dark-walnut / inlaid-brass floor relief.
 *  4. Unified directional cast shadows (upper-left -> lower-right) + tight contact shadows for interior obstacles
 *     and dynamic characters/enemies/bosses.
 *
 * Color rule: Floor 1 stays dark (espresso / dark walnut) and NEVER uses red in decor or lights so enemy red
 * telegraphs remain 100% distinct.
 */
import Phaser from 'phaser';
import { proj, projX, projY, scaleAt, ROOM_W, ROOM_H, BOTTOM } from './viewProj';
import type { Dir } from '../dungeon/templates';
import type { PieceSlot } from './roomDecor';

export interface DioramaPalette {
  surround: number;
  wallTop: number;        // lit cutaway top surface
  wallOuter: number;      // outer vertical cutaway cross-section
  wallInnerLit: number;   // right inner wall (facing upper-left light)
  wallInnerMid: number;   // back wall mid plane
  wallInnerDark: number;  // left inner wall (in shadow)
  recessDeep: number;     // deep shelf / archway cavity
  pilasterLit: number;
  pilasterMid: number;
  pilasterDark: number;
  brass: number;
  brassDim: number;
  wainscot: number;
  floorHighlight: number;
  floorGroove: number;
  lightWarm: number;      // candle / window warm gold (NEVER red)
  lightAmber: number;
  shadowInk: number;
  books: number[];
  floorBase: number;      // floor base under the floor texture
}

export const FLOOR1_DIORAMA: DioramaPalette = {
  surround: 0x09060d,
  wallTop: 0x4b3522,
  wallOuter: 0x1b110a,
  wallInnerLit: 0x352417,
  wallInnerMid: 0x2b1c12,
  wallInnerDark: 0x1e130b,
  recessDeep: 0x100906,
  pilasterLit: 0x523b26,
  pilasterMid: 0x3a2819,
  pilasterDark: 0x1f140c,
  brass: 0xc8a05c,
  brassDim: 0x7a5c30,
  wainscot: 0x26180f,
  floorHighlight: 0x4a3828,
  floorGroove: 0x090608,
  lightWarm: 0xf4d48a,
  lightAmber: 0xd9a452,
  shadowInk: 0x07040a,
  // Muted leather bindings (no bright red)
  books: [0x5c362a, 0x294a66, 0x36553b, 0x8d6c32, 0x4e3926, 0x3e324a],
  floorBase: 0x15100c,
};

export type DioramaMotif = 'library' | 'workshop' | 'archive' | 'scriptorium' | 'curator';
export interface DioramaTheme { motif: DioramaMotif; pal: DioramaPalette }

/**
 * Per-floor diorama themes (2026-12-26). Floor 1 = the approved reading-room prototype, byte-identical drawing.
 * Floors 2-5 reuse the same stage-box geometry with each floor's existing identity from floorThemes.ts / roomDecor.ts:
 *  2 墨水工坊 indigo blotting-paper + ink bottles, 3 檔案庫 sage ledger + manila boxes, 4 燭光抄本廳 plum + candle gold,
 *  5 館長的大圖書館 midnight indigo + ivory/old gold. Decor and lights never use red.
 */
export const DIORAMA_THEMES: Record<number, DioramaTheme> = {
  1: { motif: 'library', pal: FLOOR1_DIORAMA },
  2: { motif: 'workshop', pal: {
    surround: 0x060812, wallTop: 0x46547a, wallOuter: 0x0d1120, wallInnerLit: 0x303c5c, wallInnerMid: 0x27324e, wallInnerDark: 0x171e33,
    recessDeep: 0x0a0e1c, pilasterLit: 0x50608a, pilasterMid: 0x37456a, pilasterDark: 0x161d31, brass: 0xc8a878, brassDim: 0x7d6a48,
    wainscot: 0x1b2338, floorHighlight: 0x34406a, floorGroove: 0x070a14, lightWarm: 0xdfe6f4, lightAmber: 0xa9b8dc, shadowInk: 0x04060c,
    books: [0x2e4a8a, 0x4a6a9a, 0xb89a6a, 0x1e2a50, 0x8aa0c0, 0x3a4a70], floorBase: 0x0e1220 } },
  3: { motif: 'archive', pal: {
    surround: 0x060a08, wallTop: 0x4c6044, wallOuter: 0x0f150d, wallInnerLit: 0x384a32, wallInnerMid: 0x2e3e2a, wallInnerDark: 0x1c271a,
    recessDeep: 0x0b110a, pilasterLit: 0x586e4e, pilasterMid: 0x3c4e36, pilasterDark: 0x182214, brass: 0xd8c08a, brassDim: 0x8a7848,
    wainscot: 0x22301e, floorHighlight: 0x3c5644, floorGroove: 0x080d09, lightWarm: 0xeef0d2, lightAmber: 0xc6cfa0, shadowInk: 0x040805,
    books: [0x6a8a64, 0xc8b078, 0x4a6458, 0x8a9a7a, 0xa88a5a, 0x3e5648], floorBase: 0x101812 } },
  4: { motif: 'scriptorium', pal: {
    surround: 0x0a060c, wallTop: 0x5c3450, wallOuter: 0x180c16, wallInnerLit: 0x46283e, wallInnerMid: 0x3a2034, wallInnerDark: 0x261424,
    recessDeep: 0x140a12, pilasterLit: 0x68405a, pilasterMid: 0x4a2c42, pilasterDark: 0x22101e, brass: 0xe8b860, brassDim: 0x96703a,
    wainscot: 0x2c1828, floorHighlight: 0x5a2e46, floorGroove: 0x0c060b, lightWarm: 0xffd890, lightAmber: 0xe8a850, shadowInk: 0x070308,
    books: [0x5a2a5a, 0xd0a040, 0xe0c890, 0x3e2a5e, 0x6a4a7a, 0x8a6a30], floorBase: 0x180e16 } },
  5: { motif: 'curator', pal: {
    surround: 0x05060e, wallTop: 0x3e4678, wallOuter: 0x0a0c1c, wallInnerLit: 0x2c3460, wallInnerMid: 0x22284a, wallInnerDark: 0x141832,
    recessDeep: 0x080a18, pilasterLit: 0x4c5690, pilasterMid: 0x333c6c, pilasterDark: 0x12152c, brass: 0xe8cc80, brassDim: 0x9a8248,
    wainscot: 0x1a1f3c, floorHighlight: 0x5a5a3a, floorGroove: 0x06070f, lightWarm: 0xf6e6b0, lightAmber: 0xd8b868, shadowInk: 0x03040a,
    books: [0x2a3a7a, 0xc9a227, 0xe8dcc0, 0x3a5a8a, 0x4a4a7a, 0xb8a878], floorBase: 0x0c1020 } },
};

/** Theme for a dungeon floor (floors beyond 5 wrap like floorTheme()). */
export function dioramaTheme(floor: number): DioramaTheme {
  return DIORAMA_THEMES[((Math.max(1, floor) - 1) % 5) + 1];
}

/** Unified directional light vector in sim-space (upper-left -> lower-right). */
export const LIGHT_DX = 0.68;
export const LIGHT_DY = 0.36;

export interface DioramaRoomInfo {
  floor: number;
  roomId: number;
  tile: number;
  doors: Dir[];
  doorRects: Partial<Record<Dir, { x: number; y: number; w: number; h: number }>>;
  innerSlots: PieceSlot[];
}

export interface ShadowEntity {
  x: number;
  y: number;
  w: number;
  h: number;
  boss?: boolean;
  dodging?: boolean;
  alpha?: number;
}

const hash = (a: number, b: number, c = 0): number => {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

const poly = (g: Phaser.GameObjects.Graphics, pts: Array<{ x: number; y: number }>, color: number, alpha = 1): void => {
  g.fillStyle(color, alpha).fillPoints(pts as Phaser.Math.Vector2[], true);
};

const strokePoly = (g: Phaser.GameObjects.Graphics, pts: Array<{ x: number; y: number }>, width: number, color: number, alpha = 1, close = true): void => {
  g.lineStyle(width, color, alpha).strokePoints(pts as Phaser.Math.Vector2[], close);
};

/** Draw a perspective-projected rectangle on the ground plane. */
const groundQuad = (g: Phaser.GameObjects.Graphics, x0: number, y0: number, x1: number, y1: number, color: number, alpha: number): void => {
  poly(g, [proj(x0, y0), proj(x1, y0), proj(x1, y1), proj(x0, y1)], color, alpha);
};

/** Draw a silky multi-step radial light pool on the projected floor plane (no concentric banding). */
const floorLightPool = (g: Phaser.GameObjects.Graphics, simX: number, simY: number, rx: number, ry: number, color: number, alpha: number): void => {
  const c = proj(simX, simY);
  const sc = scaleAt(simY);
  const w = rx * 2 * sc, h = ry * 2 * 0.83;
  const steps = 8;
  for (let i = 0; i < steps; i++) {
    const t = 1 - i / steps;          // 1.0 -> 0.125
    const rScale = 0.35 + t * 1.15;   // outer 1.50 down to inner 0.49
    const stepAlpha = (alpha / steps) * (0.75 + (1 - t) * 0.65);
    g.fillStyle(color, stepAlpha).fillEllipse(c.x, c.y, w * rScale, h * rScale);
  }
};

/** Side-wall cutaway elevation above the projected ground plane at sim y. */
const sideElev = (simY: number): number => {
  const t = Math.max(0, Math.min(1, (simY - 32) / (448 - 32)));
  return 22 * (1 - t) + 10 * t;
};

// ===========================================================================
// Floors 2-5 themed motifs (2026-12-26). Only called when the floor's motif is not 'library',
// so the approved Floor 1 drawing path is untouched.
// ===========================================================================

/** Themed clerestory window: workshop grid panes, archive clerestory slits, scriptorium pointed candle arch, curator star arch. */
function drawThemedWindow(g: Phaser.GameObjects.Graphics, pal: DioramaPalette, motif: DioramaMotif, wx: number, wy: number, ww: number, wh: number): void {
  if (motif === 'workshop') {
    // Tall iron-framed workshop window, cool daylight
    g.fillStyle(pal.pilasterDark, 1).fillRect(wx - 3, wy - 3, ww + 6, wh + 5);
    g.fillStyle(pal.lightAmber, 0.3).fillRect(wx, wy, ww, wh);
    g.fillStyle(pal.lightWarm, 0.3).fillRect(wx + 2, wy + 2, ww - 4, wh - 4);
    g.lineStyle(1.3, pal.pilasterDark, 0.85);
    for (const k of [1, 2]) g.lineBetween(wx + (ww * k) / 3, wy, wx + (ww * k) / 3, wy + wh);
    g.lineBetween(wx, wy + wh * 0.5, wx + ww, wy + wh * 0.5);
    g.fillStyle(pal.pilasterLit, 1).fillRect(wx - 5, wy + wh + 1, ww + 10, 3);
    g.fillStyle(pal.brass, 0.5).fillRect(wx - 5, wy + wh + 1, ww + 10, 1);
  } else if (motif === 'archive') {
    // Pair of narrow high clerestory slits with sage-pale light
    const sw = ww * 0.36;
    for (const sx of [wx, wx + ww - sw]) {
      g.fillStyle(pal.pilasterDark, 1).fillRoundedRect(sx - 2, wy + 3, sw + 4, wh - 2, { tl: 6, tr: 6, bl: 1, br: 1 });
      g.fillStyle(pal.lightAmber, 0.3).fillRoundedRect(sx, wy + 5, sw, wh - 6, { tl: 5, tr: 5, bl: 1, br: 1 });
      g.fillStyle(pal.lightWarm, 0.32).fillRect(sx + 2, wy + 8, sw - 4, wh - 11);
      g.lineStyle(1.2, pal.pilasterDark, 0.8).lineBetween(sx + sw / 2, wy + 5, sx + sw / 2, wy + wh - 1);
    }
    g.fillStyle(pal.pilasterLit, 1).fillRect(wx - 4, wy + wh + 1, ww + 8, 3);
  } else if (motif === 'scriptorium') {
    // Pointed lancet arch, candle-gold glass
    const cx = wx + ww / 2, peak = wy - 4;
    g.fillStyle(pal.pilasterDark, 1).fillRoundedRect(wx - 3, wy + 4, ww + 6, wh - 2, 1);
    g.fillTriangle(wx - 3, wy + 6, wx + ww + 3, wy + 6, cx, peak - 3);
    g.fillStyle(pal.lightAmber, 0.34).fillRect(wx, wy + 6, ww, wh - 6);
    g.fillTriangle(wx, wy + 7, wx + ww, wy + 7, cx, peak);
    g.fillStyle(pal.lightWarm, 0.36).fillRect(wx + 3, wy + 8, ww - 6, wh - 10);
    g.lineStyle(1.4, pal.pilasterDark, 0.85).lineBetween(cx, peak + 2, cx, wy + wh);
    g.lineStyle(1.2, pal.brass, 0.55).lineBetween(wx - 3, wy + 6, cx, peak - 3).lineBetween(wx + ww + 3, wy + 6, cx, peak - 3);
    g.fillStyle(pal.pilasterLit, 1).fillRect(wx - 4, wy + wh + 1, ww + 8, 3);
  } else {
    // Curator: grand round arch with ivory/gold star tracery
    g.fillStyle(pal.brassDim, 1).fillRoundedRect(wx - 4, wy - 3, ww + 8, wh + 6, { tl: 16, tr: 16, bl: 1, br: 1 });
    g.fillStyle(pal.pilasterDark, 1).fillRoundedRect(wx - 2, wy - 1, ww + 4, wh + 3, { tl: 14, tr: 14, bl: 1, br: 1 });
    g.fillStyle(pal.lightAmber, 0.3).fillRoundedRect(wx, wy + 1, ww, wh - 1, { tl: 12, tr: 12, bl: 1, br: 1 });
    g.fillStyle(pal.lightWarm, 0.3).fillRoundedRect(wx + 3, wy + 4, ww - 6, wh - 6, { tl: 9, tr: 9, bl: 1, br: 1 });
    const cx = wx + ww / 2, cy = wy + wh * 0.42;
    g.lineStyle(1.2, pal.brass, 0.8).strokeCircle(cx, cy, 6);
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 4;
      g.lineBetween(cx - Math.cos(a) * 8, cy - Math.sin(a) * 8, cx + Math.cos(a) * 8, cy + Math.sin(a) * 8);
    }
    g.lineStyle(1.2, pal.pilasterDark, 0.8).lineBetween(cx, wy + 2, cx, wy + wh).lineBetween(wx, wy + wh * 0.72, wx + ww, wy + wh * 0.72);
    g.fillStyle(0xe8dcc0, 0.75).fillRect(wx - 5, wy + wh + 1, ww + 10, 3);
    g.fillStyle(pal.brass, 0.8).fillRect(wx - 5, wy + wh + 1, ww + 10, 1);
  }
}

/** Themed recessed bay contents below the window (or full height when the bay has no window). */
function drawThemedBayContents(g: Phaser.GameObjects.Graphics, pal: DioramaPalette, motif: DioramaMotif, rx: number, rw: number, y0: number, y1: number, bayIdx: number, seed: number): void {
  const h = y1 - y0;
  if (h < 12) return;
  if (motif === 'workshop') {
    // Printer's type cases: shallow compartment grids of lead type, with an ink bottle on the top shelf
    const rows = h > 44 ? 3 : 2;
    const rh = h / rows;
    for (let r = 0; r < rows; r++) {
      const ry = y0 + r * rh;
      g.fillStyle(pal.pilasterMid, 1).fillRect(rx + 2, ry + 1, rw - 4, rh - 3);
      g.fillStyle(pal.shadowInk, 0.35).fillRect(rx + 2, ry + rh - 3, rw - 4, 1.5);
      const cols = 6, cw = (rw - 8) / cols;
      for (let c = 0; c < cols; c++) {
        const hv = hash(bayIdx * 17 + r * 5 + c, 9, seed);
        g.fillStyle(pal.recessDeep, 0.85).fillRect(rx + 4 + c * cw + 0.6, ry + 3, cw - 1.2, rh - 7);
        if (hv > 0.35) g.fillStyle(hv > 0.7 ? pal.books[2] : pal.books[4], 0.55).fillRect(rx + 5 + c * cw, ry + 4 + (rh - 9) * 0.4, cw - 2.4, (rh - 9) * 0.6);
      }
      g.lineStyle(1, pal.brassDim, 0.45).strokeRect(rx + 2, ry + 1, rw - 4, rh - 3);
    }
    if (rows === 3) {   // ink bottle with paper label on the top case
      const bx = rx + rw * 0.5;
      g.fillStyle(0x0c1024, 1).fillRoundedRect(bx - 5, y0 + 3, 10, rh - 6, 2);
      g.fillStyle(0xe8dcc0, 0.9).fillRect(bx - 3, y0 + 6, 6, 3);
    }
  } else if (motif === 'archive') {
    // Filing cabinets: rows of sage drawers with manila label cards and brass handles
    const rows = h > 44 ? 4 : 2;
    const rh = h / rows;
    for (let r = 0; r < rows; r++) {
      const ry = y0 + r * rh;
      for (let c = 0; c < 2; c++) {
        const dx = rx + 3 + c * ((rw - 6) / 2), dw = (rw - 6) / 2 - 2;
        const hv = hash(bayIdx * 13 + r * 3 + c, 4, seed);
        g.fillStyle(hv > 0.5 ? pal.pilasterMid : pal.pilasterLit, 0.95).fillRect(dx, ry + 1.5, dw, rh - 3);
        g.fillStyle(pal.shadowInk, 0.4).fillRect(dx, ry + rh - 2, dw, 1.2);
        g.fillStyle(0xd8c08a, 0.7).fillRect(dx + dw * 0.3, ry + rh * 0.28, dw * 0.4, Math.max(2, rh * 0.2));   // manila label
        g.fillStyle(pal.brass, 0.85).fillRect(dx + dw * 0.4, ry + rh * 0.62, dw * 0.2, 1.4);               // handle
        g.lineStyle(1, pal.recessDeep, 0.7).strokeRect(dx, ry + 1.5, dw, rh - 3);
      }
    }
  } else if (motif === 'scriptorium') {
    // Hanging plum tapestries with candle-gold borders and a gold wax-seal medallion, candle shelf beneath when tall
    const tall = h > 44;
    const th = tall ? h * 0.66 : h - 2;
    const tx = rx + rw * 0.14, tw = rw * 0.72;
    g.fillStyle(pal.shadowInk, 0.4).fillRect(tx + 3, y0 + 3, tw, th);
    g.fillStyle(pal.books[0], 0.95).fillRect(tx, y0 + 1, tw, th);
    g.lineStyle(1.4, pal.brass, 0.75).strokeRect(tx + 2, y0 + 3, tw - 4, th - 4);
    const cx = tx + tw / 2, cy = y0 + 1 + th / 2, rr = Math.min(tw, th) * 0.24;
    poly(g, [{ x: cx, y: cy - rr }, { x: cx + rr, y: cy }, { x: cx, y: cy + rr }, { x: cx - rr, y: cy }], pal.brass, 0.7);
    poly(g, [{ x: cx, y: cy - rr * 0.5 }, { x: cx + rr * 0.5, y: cy }, { x: cx, y: cy + rr * 0.5 }, { x: cx - rr * 0.5, y: cy }], pal.books[2], 0.8);
    for (let fx = tx + 2; fx < tx + tw - 2; fx += 4) g.fillStyle(pal.brassDim, 0.8).fillRect(fx, y0 + 1 + th, 2, 3);   // fringe
    g.fillStyle(pal.brass, 0.9).fillRect(tx - 4, y0, tw + 8, 1.8);   // tapestry rod
    if (tall) {
      const sy = y0 + th + 6;
      g.fillStyle(pal.pilasterMid, 1).fillRect(rx + 2, y1 - 3, rw - 4, 2.5);
      for (const k of [0.22, 0.5, 0.78]) {
        const kx = rx + rw * k;
        g.fillStyle(0xf0e0c0, 0.95).fillRect(kx - 2, sy + 2, 4, y1 - 5 - sy);
        g.fillStyle(0xffc860, 0.95).fillEllipse(kx, sy, 3, 5);
        g.fillStyle(pal.lightWarm, 0.18).fillCircle(kx, sy, 7);
      }
    }
  } else {
    // Curator: tall ivory-and-gold bookcases with gilt spines, star medallion on the cornice band when tall
    const rows = h > 44 ? 3 : 2;
    const rh = h / rows;
    for (let r = 0; r < rows; r++) {
      const ry = y0 + r * rh;
      g.fillStyle(pal.pilasterMid, 1).fillRect(rx + 1, ry + rh - 3, rw - 2, 2.5);
      g.fillStyle(pal.brass, 0.55).fillRect(rx + 1, ry + rh - 3, rw - 2, 0.8);
      let cur = rx + 4, bi = bayIdx * 41 + r * 9 + seed;
      while (cur < rx + rw - 8) {
        const h1 = hash(bi, 3, seed), h2 = hash(bi, 5, seed);
        const wBook = 4 + Math.floor(h1 * 5), hBook = Math.min(rh - 5, 7 + Math.floor(h2 * 6));
        const col = pal.books[Math.floor(h2 * pal.books.length) % pal.books.length];
        g.fillStyle(col, 0.92).fillRect(cur, ry + rh - 3 - hBook, wBook, hBook);
        g.fillStyle(pal.brass, 0.45).fillRect(cur + 0.6, ry + rh - 3 - hBook + 2, wBook - 1.2, 0.9);
        cur += wBook + 1.3;
        bi++;
      }
    }
  }
}

/** Themed floor relief matching each floor's material (drawn under AO, lights and shadows). */
function drawThemedFloorRelief(g: Phaser.GameObjects.Graphics, pal: DioramaPalette, motif: DioramaMotif, T: number): void {
  const xL = T, xR = ROOM_W - T, yT = T, yB = ROOM_H - T;
  const hLine = (sy: number, col: number, a: number) => { const p0 = proj(xL + 2, sy), p1 = proj(xR - 2, sy); g.lineStyle(1, col, a).lineBetween(p0.x, p0.y, p1.x, p1.y); };
  const vLine = (sx: number, sy0: number, sy1: number, col: number, a: number) => { const p0 = proj(sx, sy0), p1 = proj(sx, sy1); g.lineStyle(1, col, a).lineBetween(p0.x, p0.y, p1.x, p1.y); };
  if (motif === 'workshop') {
    // Indigo blotting-paper tiles: 2x2 tile squares with a faint diagonal fold
    for (let sy = yT + 2 * T; sy < yB; sy += 2 * T) { hLine(sy, pal.floorGroove, 0.32); hLine(sy + 1, pal.floorHighlight, 0.12); }
    for (let sx = xL + 2 * T; sx < xR; sx += 2 * T) vLine(sx, yT + 2, yB - 2, pal.floorGroove, 0.26);
    for (let r = 1; r < 14; r += 2) for (let c = 1; c < 24; c += 2) {
      const a = proj(c * T + 6, r * T + 6), b = proj((c + 2) * T - 6, (r + 2) * T - 6);
      if ((c + 2) * T < xR && (r + 2) * T < yB) g.lineStyle(1, pal.floorHighlight, 0.08).lineBetween(a.x, a.y, b.x, b.y);
    }
  } else if (motif === 'archive') {
    // Sage ledger floor: fine ruled rows with a double margin line near the left wall
    for (let sy = yT + T; sy < yB; sy += T) { hLine(sy, pal.floorGroove, 0.22); hLine(sy + 1, pal.floorHighlight, 0.1); }
    vLine(xL + 40, yT + 2, yB - 2, pal.brassDim, 0.2);
    vLine(xL + 44, yT + 2, yB - 2, pal.brassDim, 0.14);
  } else if (motif === 'scriptorium') {
    // Plum tiles with candle-gold corner studs
    for (let sy = yT + T; sy < yB; sy += T) hLine(sy, pal.floorGroove, 0.3);
    for (let sx = xL + T; sx < xR; sx += T) vLine(sx, yT + 2, yB - 2, pal.floorGroove, 0.24);
    for (let sy = yT + 2 * T; sy < yB; sy += 2 * T) for (let sx = xL + 2 * T; sx < xR; sx += 2 * T) {
      const p = proj(sx, sy);
      g.fillStyle(pal.brass, 0.22).fillCircle(p.x, p.y, 1.6);
    }
  } else {
    // Midnight star-chart floor: faint constellation circles and crossing chart lines, old-gold inlay
    for (const [cx, cy, rr] of [[190, 150, 62], [610, 330, 70], [400, 250, 40]] as Array<[number, number, number]>) {
      const p = proj(cx, cy), sc = scaleAt(cy);
      g.lineStyle(1, pal.brass, 0.16).strokeEllipse(p.x, p.y, rr * 2 * sc, rr * 2 * 0.83);
      g.lineStyle(1, pal.brass, 0.1).strokeEllipse(p.x, p.y, rr * 1.2 * sc, rr * 1.2 * 0.83);
    }
    for (let k = -2; k <= 6; k++) {
      const a = proj(xL + k * 120, yT), b = proj(xL + k * 120 + (yB - yT), yB);
      g.lineStyle(1, pal.floorHighlight, 0.12).lineBetween(Math.max(proj(xL, yT).x, a.x), a.y, Math.min(proj(xR, yB).x, b.x), b.y);
    }
  }
}

/** Themed side-wall light: workshop hanging lamp, archive brass lantern, scriptorium paper candle, curator gilded lantern. */
function drawThemedSconce(g: Phaser.GameObjects.Graphics, pal: DioramaPalette, motif: DioramaMotif, sx: number, sy: number): void {
  g.fillStyle(pal.lightWarm, 0.16).fillCircle(sx, sy - 3, 12);
  g.fillStyle(pal.lightAmber, 0.25).fillCircle(sx, sy - 3, 6);
  if (motif === 'workshop') {
    g.lineStyle(1.2, pal.brass, 0.9).lineBetween(sx, sy - 16, sx, sy - 9);
    g.fillStyle(pal.brass, 0.95).fillTriangle(sx - 6, sy - 4, sx + 6, sy - 4, sx, sy - 10);
    g.fillStyle(0xf4f6ff, 0.95).fillCircle(sx, sy - 2, 2.2);
  } else if (motif === 'archive') {
    g.fillStyle(pal.brass, 0.92).fillRect(sx - 1.5, sy - 12, 3, 3);
    g.fillStyle(pal.brassDim, 0.95).fillRoundedRect(sx - 4, sy - 9, 8, 10, 2);
    g.fillStyle(pal.lightWarm, 0.9).fillRect(sx - 2.5, sy - 7.5, 5, 7);
  } else if (motif === 'scriptorium') {
    g.fillStyle(pal.brass, 0.92).fillRect(sx - 4, sy + 1, 8, 2);
    g.fillStyle(0xf0e0c0, 0.95).fillRect(sx - 2, sy - 8, 4, 9);
    g.fillStyle(0xffc860, 0.95).fillEllipse(sx, sy - 11, 3, 5.5);
  } else {
    g.fillStyle(pal.brass, 0.95).fillRect(sx - 1.5, sy - 14, 3, 4);
    g.fillStyle(pal.brass, 0.95).fillRoundedRect(sx - 4.5, sy - 10, 9, 11, 2);
    g.fillStyle(0xfff1c8, 0.95).fillRect(sx - 2.5, sy - 8, 5, 7);
    g.fillStyle(pal.brass, 0.95).fillTriangle(sx - 5.5, sy - 10, sx + 5.5, sy - 10, sx, sy - 14);
  }
}

/**
 * Layer 1 (depth -2): Dark theatrical surround & floor base under floorMesh.
 */
export function drawDioramaBackdrop(g: Phaser.GameObjects.Graphics, pal: DioramaPalette = FLOOR1_DIORAMA): void {
  g.clear();
  g.fillStyle(pal.surround, 1).fillRect(0, 0, ROOM_W, ROOM_H);
  // Subtle dark floor base inside room trapezoid (underneath Mesh2D floor texture)
  poly(g, [proj(0, 0), proj(ROOM_W, 0), proj(ROOM_W, ROOM_H), proj(0, ROOM_H)], pal.floorBase, 1);
}

/**
 * Layer 2 (depth 0.45, screen-space): Floor relief, wall-floor AO creases, spatial light falloff,
 * sconce floor pools, and obstacle directional cast shadows + contact shadows.
 * Sits above floorMesh (-1) and roomGfx (0), below propGfx (1), traps (1.95), doors (2), and entities (5+).
 */
export function drawDioramaFloorLayer(g: Phaser.GameObjects.Graphics, info: DioramaRoomInfo, pal: DioramaPalette = dioramaTheme(info.floor).pal): void {
  g.clear();
  const motif = dioramaTheme(info.floor).motif;
  const T = info.tile;
  const xL = T, xR = ROOM_W - T, yT = T, yB = ROOM_H - T;

  // 1. Subtle beveled floorboard relief + inlaid brass/walnut arena framing
  // Faint horizontal plank seams + subtle top highlight
  if (motif !== 'library') drawThemedFloorRelief(g, pal, motif, T);
  for (let sy = yT + T; motif === 'library' && sy < yB; sy += T) {
    const p0 = proj(xL + 2, sy), p1 = proj(xR - 2, sy);
    g.lineStyle(1, pal.floorGroove, 0.28).lineBetween(p0.x, p0.y, p1.x, p1.y);
    g.lineStyle(1, pal.floorHighlight, 0.09).lineBetween(p0.x, p0.y + 1, p1.x, p1.y + 1);
  }
  // Faint staggered vertical plank joints
  for (let r = 1; motif === 'library' && r < 14; r++) {
    const sy0 = r * T, sy1 = (r + 1) * T;
    const offset = (r % 2) * 1.5 * T;
    for (let sx = xL + T * 2 + offset; sx < xR - T; sx += T * 3) {
      const p0 = proj(sx, sy0), p1 = proj(sx, sy1);
      g.lineStyle(1, pal.floorGroove, 0.18).lineBetween(p0.x, p0.y, p1.x, p1.y);
    }
  }
  // Subtle inlaid dark-wood & dim-brass border framing the reading room floor (leaves doorway lanes open)
  const m1 = 18, m2 = 25;
  strokePoly(g, [proj(xL + m1, yT + m1), proj(xR - m1, yT + m1), proj(xR - m1, yB - m1), proj(xL + m1, yB - m1)], 1.5, pal.brassDim, 0.22);
  strokePoly(g, [proj(xL + m2, yT + m2), proj(xR - m2, yT + m2), proj(xR - m2, yB - m2), proj(xL + m2, yB - m2)], 1, pal.floorGroove, 0.35);

  // 2. Subtle spatial light falloff (keeps Floor 1 dark while gently lifting the center reading area)
  floorLightPool(g, ROOM_W / 2, ROOM_H * 0.52, 230, 155, pal.lightWarm, 0.055);

  // 3. Wall-Floor Ambient Occlusion (AO) creases — sinks the floor down inside the diorama box
  // Back wall AO (4 stepped gradient bands for smooth perspective falloff)
  const aoSteps = [
    { d: 10, a: 0.38 },
    { d: 22, a: 0.22 },
    { d: 38, a: 0.11 },
    { d: 56, a: 0.05 },
  ];
  for (const s of aoSteps) {
    groundQuad(g, xL, yT, xR, yT + s.d, pal.shadowInk, s.a);
  }
  // Left wall AO (stronger because light comes from upper-left, casting left wall shadow onto floor!)
  for (const s of [{ d: 12, a: 0.36 }, { d: 26, a: 0.20 }, { d: 44, a: 0.10 }, { d: 64, a: 0.04 }]) {
    groundQuad(g, xL, yT, xL + s.d, yB, pal.shadowInk, s.a);
  }
  // Right wall AO (softer because right wall faces the light)
  for (const s of [{ d: 9, a: 0.24 }, { d: 20, a: 0.13 }, { d: 34, a: 0.06 }]) {
    groundQuad(g, xR - s.d, yT, xR, yB, pal.shadowInk, s.a);
  }
  // Front wall AO (grounds the foreground cutaway lip)
  for (const s of [{ d: 10, a: 0.30 }, { d: 24, a: 0.14 }, { d: 40, a: 0.05 }]) {
    groundQuad(g, xL, yB - s.d, xR, yB, pal.shadowInk, s.a);
  }
  // Extra corner AO pockets in all 4 interior corners
  const cornerAO = (cx: number, cy: number, r: number) => {
    const p = proj(cx, cy), sc = scaleAt(cy);
    g.fillStyle(pal.shadowInk, 0.28).fillEllipse(p.x, p.y, r * 2 * sc, r * 1.6);
  };
  cornerAO(xL + 8, yT + 8, 34);
  cornerAO(xR - 8, yT + 8, 30);
  cornerAO(xL + 8, yB - 8, 30);
  cornerAO(xR - 8, yB - 8, 26);

  // 4. Diegetic warm radial light pools from side-wall sconces & back-wall arched windows
  const sideSconceYs = [132, 348];
  for (const sy of sideSconceYs) {
    floorLightPool(g, xL + 36, sy + 6, 56, 36, pal.lightWarm, 0.095);
    floorLightPool(g, xR - 36, sy + 6, 56, 36, pal.lightWarm, 0.095);
  }
  // Back-wall window floor glow pools (offset slightly right to match upper-left -> lower-right light angle)
  const hasNorth = info.doors.includes('n');
  const winXs = hasNorth ? [242, 558] : [242, 400, 558];
  for (const wx of winXs) {
    floorLightPool(g, wx + 34, yT + 56, 64, 38, pal.lightWarm, 0.085);
  }

  // 5. Consistent directional cast shadows + tight contact shadows for every interior obstacle
  for (const sl of info.innerSlots) {
    // Anchor shadows to the piece's grounded base band (pieces stand at sl.y + sl.h with ~24-30px footprint depth)
    const baseDepth = Math.min(sl.h - 4, Math.max(22, sl.w * 0.52));
    const hFactor = Math.min(40, Math.max(24, sl.w * 0.55 + 14));
    const dx = hFactor * LIGHT_DX;
    const dy = hFactor * LIGHT_DY;
    const fx0 = sl.x + 3, fx1 = sl.x + sl.w - 3;
    const fy0 = sl.y + sl.h - baseDepth, fy1 = sl.y + sl.h + 1;

    // Angled directional cast shadow polygon projecting lower-right from grounded footprint
    const castOuter = [
      proj(fx1, fy0 + 3),
      proj(fx1 + dx * 1.15, fy0 + 3 + dy * 1.15),
      proj(fx1 + dx * 1.15, fy1 + dy * 1.15),
      proj(fx0 + dx * 1.15, fy1 + dy * 1.15),
      proj(fx0, fy1),
    ];
    const castCore = [
      proj(fx1, fy0 + 5),
      proj(fx1 + dx * 0.82, fy0 + 5 + dy * 0.82),
      proj(fx1 + dx * 0.82, fy1 + dy * 0.82),
      proj(fx0 + dx * 0.82, fy1 + dy * 0.82),
      proj(fx0 + 2, fy1),
    ];
    poly(g, castOuter, pal.shadowInk, 0.16);
    poly(g, castCore, pal.shadowInk, 0.22);

    // Tight soft-edged contact shadow directly under the grounded base
    const cx = (fx0 + fx1) / 2, cy = fy1 - baseDepth * 0.35;
    const cp = proj(cx, cy), sc = scaleAt(cy);
    g.fillStyle(pal.shadowInk, 0.36).fillEllipse(cp.x, cp.y, (fx1 - fx0 + 6) * sc, baseDepth * 0.92 * 0.83);
    g.fillStyle(pal.shadowInk, 0.24).fillEllipse(cp.x, cp.y + 1, (fx1 - fx0) * sc, baseDepth * 0.62 * 0.83);
  }
}

/**
 * Layer 3 (depth 0.85, screen-space): Multi-layered recessed back wall, 3D thick cutaway side walls,
 * back corner pilasters, 3D recessed N/E/W door architraves, wall sconces, and subtle diagonal light shafts.
 * Sits behind doorGfx (depth 2) so open/locked door portals sit crisply inside the 3D architraves.
 */
export function drawDioramaWallLayer(g: Phaser.GameObjects.Graphics, info: DioramaRoomInfo, pal: DioramaPalette = dioramaTheme(info.floor).pal): void {
  g.clear();
  const motif = dioramaTheme(info.floor).motif;
  const T = info.tile;
  const seed = info.roomId * 31 + info.floor * 101;
  const hasN = info.doors.includes('n');
  const hasW = info.doors.includes('w');
  const hasE = info.doors.includes('e');

  const tl = proj(0, 0), tr = proj(ROOM_W, 0);
  const ilb = proj(T, T), irb = proj(ROOM_W - T, T);
  const backFloorY = ilb.y;   // ~96.56
  const innerL = ilb.x;       // ~66.35
  const innerR = irb.x;       // ~733.65
  const innerW = innerR - innerL;

  // =========================================================================
  // A. MULTI-LAYERED RECESSED BACK WALL (y = 0 .. 96.56)
  // =========================================================================
  // Top cutaway wall cap across back wall (y = 0 .. 10)
  g.fillStyle(pal.wallOuter, 1).fillRect(tl.x, 0, tr.x - tl.x, 10);
  g.fillStyle(pal.wallTop, 1).fillRect(tl.x + 2, 1, tr.x - tl.x - 4, 7);
  g.fillStyle(pal.brass, 0.65).fillRect(tl.x + 2, 8, tr.x - tl.x - 4, 1.5);

  // Back wall base plane (between innerL and innerR, y = 10 .. backFloorY)
  g.fillStyle(pal.wallInnerMid, 1).fillRect(innerL, 10, innerW, backFloorY - 10);

  // Projecting upper cornice overhang casting a crisp drop shadow onto the recessed bays
  g.fillStyle(pal.pilasterLit, 1).fillRect(innerL, 10, innerW, 5);
  g.fillStyle(pal.pilasterDark, 1).fillRect(innerL, 15, innerW, 3);
  g.fillStyle(pal.brass, 0.45).fillRect(innerL, 14, innerW, 1);
  g.fillStyle(pal.shadowInk, 0.45).fillRect(innerL, 18, innerW, 6);

  // Baseboard plinth along bottom of back wall
  g.fillStyle(pal.pilasterDark, 1).fillRect(innerL, backFloorY - 8, innerW, 8);
  g.fillStyle(pal.brassDim, 0.45).fillRect(innerL, backFloorY - 8, innerW, 1.2);

  // 5 architectural bays divided by 6 projecting 3D pilasters
  const bayCount = 5;
  const bayW = innerW / bayCount;
  const pilW = 13;

  const drawBookshelfBay = (bx: number, bw: number, bayIdx: number, withWindow: boolean): void => {
    const pad = 6;
    const rx = bx + pad, rw = bw - pad * 2;
    const topY = 20, botY = backFloorY - 9;

    // Deeply recessed alcove cavity
    g.fillStyle(pal.recessDeep, 0.96).fillRect(rx, topY, rw, botY - topY);
    // Inner alcove left-side shadow (upper-left light casts shadow from left pilaster into the alcove!)
    g.fillStyle(pal.shadowInk, 0.42).fillRect(rx, topY, 9, botY - topY);
    // Inner alcove right-side subtle catch light
    g.fillStyle(pal.wallInnerLit, 0.25).fillRect(rx + rw - 4, topY, 4, botY - topY);
    // Top overhang shadow inside cavity
    g.fillStyle(pal.shadowInk, 0.55).fillRect(rx, topY, rw, 6);

    if (motif !== 'library') {
      // Floors 2-5: themed clerestory window + themed recessed contents (same cavity, cornice shadow and trim)
      if (withWindow) {
        const wx = rx + rw * 0.16, ww = rw * 0.68;
        drawThemedWindow(g, pal, motif, wx, topY + 4, ww, 28);
        drawThemedBayContents(g, pal, motif, rx, rw, 56, botY - 1, bayIdx, seed);
      } else {
        drawThemedBayContents(g, pal, motif, rx, rw, topY + 3, botY - 1, bayIdx, seed);
      }
      g.lineStyle(1, pal.brassDim, 0.28).strokeRect(rx, topY, rw, botY - topY);
      return;
    }

    if (withWindow) {
      // High recessed arched transom window in upper half (y = 22 .. 52) + low bookshelf below (y = 55 .. 87)
      const wx = rx + rw * 0.16, ww = rw * 0.68;
      const wy = topY + 4, wh = 28;
      // Stone/wood arch frame
      g.fillStyle(pal.pilasterDark, 1).fillRoundedRect(wx - 3, wy - 2, ww + 6, wh + 4, { tl: 12, tr: 12, bl: 1, br: 1 });
      g.fillStyle(pal.lightAmber, 0.26).fillRoundedRect(wx, wy, ww, wh, { tl: 10, tr: 10, bl: 1, br: 1 });
      g.fillStyle(pal.lightWarm, 0.34).fillRoundedRect(wx + 3, wy + 3, ww - 6, wh - 5, { tl: 8, tr: 8, bl: 1, br: 1 });
      // Subtle leaded-glass mullion bars
      g.lineStyle(1.5, pal.pilasterDark, 0.85)
        .lineBetween(wx + ww / 2, wy, wx + ww / 2, wy + wh)
        .lineBetween(wx, wy + wh * 0.55, wx + ww, wy + wh * 0.55);
      // Window sill with warm catch-light
      g.fillStyle(pal.pilasterLit, 1).fillRect(wx - 4, wy + wh + 1, ww + 8, 3);
      g.fillStyle(pal.lightWarm, 0.32).fillRect(wx - 2, wy + wh + 1, ww + 4, 1);

      // Lower 2-tier recessed shelf below the window
      for (const sy of [58, 72]) {
        g.fillStyle(pal.pilasterMid, 1).fillRect(rx + 1, sy + 11, rw - 2, 2.5);
        g.fillStyle(pal.brassDim, 0.4).fillRect(rx + 1, sy + 11, rw - 2, 0.8);
        let cur = rx + 4, bi = bayIdx * 37 + sy * 11 + seed;
        while (cur < rx + rw - 8) {
          const h1 = hash(bi, 1, seed), h2 = hash(bi, 2, seed);
          const wBook = 4 + Math.floor(h1 * 5), hBook = 7 + Math.floor(h2 * 4);
          const col = pal.books[Math.floor(h2 * pal.books.length) % pal.books.length];
          g.fillStyle(col, 0.9).fillRect(cur, sy + 11 - hBook, wBook, hBook);
          g.fillStyle(pal.lightWarm, 0.14).fillRect(cur + 0.8, sy + 11 - hBook + 1.5, wBook - 1.6, 1);
          cur += wBook + 1.3;
          bi++;
        }
      }
    } else {
      // Full-height 3-tier recessed dark-wood archive bookshelves
      for (const sy of [24, 45, 66]) {
        g.fillStyle(pal.pilasterMid, 1).fillRect(rx + 1, sy + 16, rw - 2, 3);
        g.fillStyle(pal.shadowInk, 0.4).fillRect(rx + 1, sy + 19, rw - 2, 2);
        g.fillStyle(pal.brassDim, 0.35).fillRect(rx + 1, sy + 16, rw - 2, 0.8);
        let cur = rx + 4, bi = bayIdx * 53 + sy * 7 + seed;
        while (cur < rx + rw - 8) {
          const h1 = hash(bi, 3, seed), h2 = hash(bi, 5, seed);
          const wBook = 4 + Math.floor(h1 * 6), hBook = 9 + Math.floor(h2 * 6);
          const col = pal.books[Math.floor(h2 * pal.books.length) % pal.books.length];
          g.fillStyle(col, 0.92).fillRect(cur, sy + 16 - hBook, wBook, hBook);
          g.fillStyle(pal.lightWarm, 0.14).fillRect(cur + 0.8, sy + 16 - hBook + 2, wBook - 1.6, 1);
          cur += wBook + 1.4;
          bi++;
        }
      }
    }
    // Crisp architrave trim around bay recess
    g.lineStyle(1, pal.brassDim, 0.28).strokeRect(rx, topY, rw, botY - topY);
  };

  for (let i = 0; i < bayCount; i++) {
    const bx = innerL + i * bayW;
    if (i === 2 && hasN) {
      // Center bay with North Door: recessed 3D wooden archway framing the doorway
      const nDoor = info.doorRects.n;
      const dL = nDoor ? projX(nDoor.x, T) : bx + 14;
      const dR = nDoor ? projX(nDoor.x + nDoor.w, T) : bx + bayW - 14;
      const dw = dR - dL;
      // Outer wooden architrave surround
      g.fillStyle(pal.pilasterMid, 1).fillRoundedRect(dL - 10, 18, dw + 20, backFloorY - 18, { tl: 16, tr: 16, bl: 0, br: 0 });
      g.fillStyle(pal.pilasterLit, 1).fillRect(dL - 10, 28, 4, backFloorY - 28);
      g.fillStyle(pal.pilasterDark, 1).fillRect(dR + 6, 28, 4, backFloorY - 28);
      // Recessed deep doorway reveal
      g.fillStyle(pal.recessDeep, 1).fillRoundedRect(dL - 3, 25, dw + 6, backFloorY - 25, { tl: 12, tr: 12, bl: 0, br: 0 });
      g.lineStyle(1.5, pal.brass, 0.55).strokeRoundedRect(dL - 8, 20, dw + 16, backFloorY - 20, { tl: 14, tr: 14, bl: 0, br: 0 });
      // Brass keystone at arch crown
      g.fillStyle(pal.brass, 0.85).fillRect((dL + dR) / 2 - 4, 18, 8, 7);
    } else {
      const hasWin = i === 1 || i === 3 || (i === 2 && !hasN);
      drawBookshelfBay(bx, bayW, i, hasWin);
    }
  }

  // 6 Projecting 3-tone wooden pilasters (Monument Valley planar shading: lit left / mid front / dark right)
  for (let i = 0; i <= bayCount; i++) {
    const px = innerL + i * bayW - pilW / 2;
    const isCorner = i === 0 || i === bayCount;
    const w = isCorner ? pilW + 5 : pilW;
    const x = isCorner ? (i === 0 ? innerL - 4 : innerR - w + 4) : px;
    // Drop shadow cast to the right onto adjacent bay
    if (i < bayCount) g.fillStyle(pal.shadowInk, 0.36).fillRect(x + w, 14, 5, backFloorY - 14);
    // 3-tone faces
    g.fillStyle(pal.pilasterLit, 1).fillRect(x, 12, 3.5, backFloorY - 12);
    g.fillStyle(pal.pilasterMid, 1).fillRect(x + 3.5, 12, w - 7, backFloorY - 12);
    g.fillStyle(pal.pilasterDark, 1).fillRect(x + w - 3.5, 12, 3.5, backFloorY - 12);
    // Capital & base plinth with brass trim
    g.fillStyle(pal.pilasterLit, 1).fillRect(x - 2, 11, w + 4, 5);
    g.fillStyle(pal.brass, 0.65).fillRect(x - 2, 16, w + 4, 1.5);
    g.fillStyle(pal.pilasterDark, 1).fillRect(x - 2, backFloorY - 10, w + 4, 10);
    g.fillStyle(pal.brassDim, 0.55).fillRect(x - 2, backFloorY - 10, w + 4, 1.2);
  }

  // =========================================================================
  // B. CUTAWAY THICK SIDE WALLS (Left = shadowed, Right = softly lit)
  // =========================================================================
  const drawSideWall = (side: 'left' | 'right', hasDoor: boolean): void => {
    const isL = side === 'left';
    const xOut = isL ? 0 : ROOM_W;
    const xRimIn = isL ? 13 : ROOM_W - 13;
    const xFloor = isL ? T : ROOM_W - T;
    const door = isL ? info.doorRects.w : info.doorRects.e;
    const segs: Array<[number, number]> = hasDoor && door
      ? [[T, door.y], [door.y + door.h, ROOM_H - T]]
      : [[T, ROOM_H - T]];

    // Outer dark cutaway flank drop (below the top rim down to ground outer edge)
    const pOutTop0 = { x: projX(xOut, 0), y: 0 };
    const pOutTop1 = { x: projX(xOut, ROOM_H), y: BOTTOM - 10 };
    const pOutBot0 = proj(xOut, 0);
    const pOutBot1 = proj(xOut, ROOM_H);
    poly(g, [pOutTop0, pOutBot0, pOutBot1, pOutTop1], pal.wallOuter, 1);

    for (const [y0, y1] of segs) {
      const e0 = sideElev(y0), e1 = sideElev(y1);
      const topOut0 = { x: projX(xOut, y0), y: projY(y0) - e0 };
      const topOut1 = { x: projX(xOut, y1), y: projY(y1) - e1 };
      const topIn0 = { x: projX(xRimIn, y0), y: projY(y0) - e0 };
      const topIn1 = { x: projX(xRimIn, y1), y: projY(y1) - e1 };
      const fl0 = proj(xFloor, y0);
      const fl1 = proj(xFloor, y1);

      // 1. Recessed inner side-wall face (Monument Valley directional planar shading)
      poly(g, [topIn0, topIn1, fl1, fl0], isL ? pal.wallInnerDark : pal.wallInnerLit, 1);

      // Perspective-aligned wainscoting dado band along lower half of inner wall
      const midIn0 = { x: (topIn0.x + fl0.x) * 0.5, y: (topIn0.y + fl0.y) * 0.5 };
      const midIn1 = { x: (topIn1.x + fl1.x) * 0.5, y: (topIn1.y + fl1.y) * 0.5 };
      poly(g, [midIn0, midIn1, fl1, fl0], isL ? pal.recessDeep : pal.wainscot, 0.55);
      g.lineStyle(1.2, pal.brassDim, isL ? 0.32 : 0.48).lineBetween(midIn0.x, midIn0.y, midIn1.x, midIn1.y);
      // Baseboard crease line
      g.lineStyle(1.5, pal.shadowInk, 0.65).lineBetween(fl0.x, fl0.y, fl1.x, fl1.y);

      // 2. Top beveled cut-edge surface (wall thickness)
      poly(g, [topOut0, topIn0, topIn1, topOut1], pal.wallTop, 1);
      g.lineStyle(1.5, pal.brass, 0.65).lineBetween(topIn0.x, topIn0.y, topIn1.x, topIn1.y);
      g.lineStyle(1.2, pal.wallOuter, 0.9).lineBetween(topOut0.x, topOut0.y, topOut1.x, topOut1.y);
    }

    // Seamless mitered back-corner return connecting back wall top cap (y = 0..10) down to side cutaway rim
    const backTopOut = { x: projX(xOut, 0), y: 0 };
    const backTopIn = { x: projX(xFloor, T), y: 10 };
    const rimStartOut = { x: projX(xOut, T), y: projY(T) - sideElev(T) };
    const rimStartIn = { x: projX(xRimIn, T), y: projY(T) - sideElev(T) };
    const cornerFloor = proj(xFloor, T);
    // Vertical inner return face bridging back corner column to side inner wall
    poly(g, [backTopIn, rimStartIn, cornerFloor], isL ? pal.wallInnerDark : pal.wallInnerLit, 1);
    // Stepped mitered cutaway cap
    poly(g, [backTopOut, { x: projX(xRimIn, 0), y: 1 }, rimStartIn, rimStartOut], pal.wallTop, 1);
    g.lineStyle(1.5, pal.brass, 0.65).lineBetween(projX(xRimIn, 0), 8, rimStartIn.x, rimStartIn.y);

    // Side-wall vertical pilasters (skipping door bay)
    const pilYs = [100, 174, 306, 384];
    for (const py of pilYs) {
      if (hasDoor && door && py > door.y - 12 && py < door.y + door.h + 12) continue;
      const e = sideElev(py);
      const a0 = { x: projX(xRimIn, py - 5), y: projY(py - 5) - e };
      const a1 = { x: projX(xRimIn, py + 5), y: projY(py + 5) - e };
      const b1 = proj(xFloor, py + 5);
      const b0 = proj(xFloor, py - 5);
      poly(g, [a0, a1, b1, b0], isL ? pal.pilasterMid : pal.pilasterLit, 0.9);
      g.lineStyle(1, pal.shadowInk, 0.45).lineBetween(a1.x, a1.y, b1.x, b1.y);
    }

    // Brass wall sconces (2 per side wall, warm candle flame, NEVER red)
    for (const sy of [132, 348]) {
      const e = sideElev(sy) * 0.55;
      const sx = projX(isL ? 21 : ROOM_W - 21, sy);
      const syScreen = projY(sy) - e;
      // Soft halo around sconce flame
      g.fillStyle(pal.lightWarm, 0.16).fillCircle(sx, syScreen - 3, 12);
      g.fillStyle(pal.lightAmber, 0.25).fillCircle(sx, syScreen - 3, 6);
      if (motif !== 'library') {
        drawThemedSconce(g, pal, motif, sx, syScreen);
        continue;
      }
      // Brass bracket & candle
      g.fillStyle(pal.brass, 0.92).fillRect(sx - 2, syScreen, 4, 4);
      g.fillStyle(0xfff1c8, 0.95).fillCircle(sx, syScreen - 3, 2.1);
    }

    // 3D Recessed Door Architrave for West / East door
    if (hasDoor && door) {
      const d0 = door.y, d1 = door.y + door.h;
      const e0 = sideElev(d0), e1 = sideElev(d1);
      // Top & bottom wooden jamb end-caps showing real cutaway wall thickness
      for (const [dy, ev] of [[d0, e0], [d1, e1]] as Array<[number, number]>) {
        const pO = { x: projX(xOut, dy), y: projY(dy) - ev };
        const pI = { x: projX(xRimIn, dy), y: projY(dy) - ev };
        const pF = proj(xFloor, dy);
        const pOb = proj(xOut, dy);
        poly(g, [pO, pI, pF, pOb], pal.pilasterMid, 1);
        g.lineStyle(1.4, pal.brass, 0.7).lineBetween(pI.x, pI.y, pF.x, pF.y);
      }
      // Stepped dark threshold recess
      poly(g, [proj(xOut, d0), proj(xFloor, d0), proj(xFloor, d1), proj(xOut, d1)], pal.recessDeep, 0.85);
    }
  };

  drawSideWall('left', hasW);
  drawSideWall('right', hasE);

  // =========================================================================
  // C. SUBTLE DIAGONAL LIGHT SHAFTS FROM BACK HIGH WINDOWS (world-space, no red)
  // =========================================================================
  // Slants upper-left -> lower-right to match unified directional shadow angle!
  const winCenters = hasN ? [innerL + bayW * 1.5, innerL + bayW * 3.5] : [innerL + bayW * 1.5, innerL + bayW * 2.5, innerL + bayW * 3.5];
  for (const wx of winCenters) {
    const topL = { x: wx - 22, y: 26 }, topR = { x: wx + 22, y: 26 };
    const botL = { x: wx + 10, y: backFloorY + 62 }, botR = { x: wx + 74, y: backFloorY + 62 };
    poly(g, [topL, topR, botR, botL], pal.lightWarm, 0.055);
    const coreTL = { x: wx - 11, y: 28 }, coreTR = { x: wx + 11, y: 28 };
    const coreBL = { x: wx + 22, y: backFloorY + 46 }, coreBR = { x: wx + 56, y: backFloorY + 46 };
    poly(g, [coreTL, coreTR, coreBR, coreBL], pal.lightWarm, 0.045);
  }
}

/**
 * Layer 4 (depth 5.6, screen-space): Foreground cutaway wall lip along the bottom edge (strictly y <= 480,
 * never touching bottom HUD) + front-left and front-right 3D corner caps.
 * Cleanly notches open around the South door when present.
 */
export function drawDioramaFrontLip(g: Phaser.GameObjects.Graphics, info: DioramaRoomInfo, pal: DioramaPalette = dioramaTheme(info.floor).pal): void {
  g.clear();
  const T = info.tile;
  const hasS = info.doors.includes('s');
  const sDoor = info.doorRects.s;

  const yFloorFront = projY(ROOM_H - T);   // ~441.84
  const yCutTop = yFloorFront;             // top horizontal cutaway face: 441.84 .. 457
  const yCutMid = 457;                     // front vertical cross-section: 457 .. 480
  const yCutBot = ROOM_H;                  // strictly 480.0 (HUD begins below 480)

  const segs: Array<[number, number]> = hasS && sDoor
    ? [[0, sDoor.x], [sDoor.x + sDoor.w, ROOM_W]]
    : [[0, ROOM_W]];

  for (const [sx0, sx1] of segs) {
    const pTopL = proj(sx0, ROOM_H - T);
    const pTopR = proj(sx1, ROOM_H - T);
    const pOutL = proj(sx0, ROOM_H);
    const pOutR = proj(sx1, ROOM_H);
    // Clamp outer x strictly inside [0, ROOM_W]
    const xL0 = Math.max(0, pTopL.x), xR0 = Math.min(ROOM_W, pTopR.x);
    const xL1 = Math.max(0, pOutL.x), xR1 = Math.min(ROOM_W, pOutR.x);

    // 1. Top beveled horizontal cut-edge surface (lit dark walnut plane)
    poly(g, [
      { x: xL0, y: yCutTop },
      { x: xR0, y: yCutTop },
      { x: xR1, y: yCutMid },
      { x: xL1, y: yCutMid },
    ], pal.wallTop, 1);

    // Crisp brass inner bevel highlight along floor-wall ridge
    g.lineStyle(1.6, pal.brass, 0.72).lineBetween(xL0, yCutTop + 0.5, xR0, yCutTop + 0.5);
    // Subtle dark crease line on floor side of lip
    g.lineStyle(1.5, pal.shadowInk, 0.6).lineBetween(xL0, yCutTop - 1, xR0, yCutTop - 1);

    // 2. Front vertical cutaway cross-section face (deep espresso)
    g.fillStyle(pal.wallOuter, 1).fillRect(xL1, yCutMid, xR1 - xL1, yCutBot - yCutMid);
    // Subtle horizontal wood-layer moulding lines on the cutaway thickness
    g.lineStyle(1, pal.pilasterMid, 0.55).lineBetween(xL1, yCutMid + 0.5, xR1, yCutMid + 0.5);
    g.lineStyle(1, pal.brassDim, 0.35).lineBetween(xL1, yCutMid + 7, xR1, yCutMid + 7);
    g.lineStyle(1.5, pal.surround, 0.95).lineBetween(xL1, yCutBot - 0.8, xR1, yCutBot - 0.8);
  }

  // South door 3D jamb end-caps + recessed dark threshold framing the open notch
  if (hasS && sDoor) {
    const jL = projX(sDoor.x, ROOM_H - T);
    const jR = projX(sDoor.x + sDoor.w, ROOM_H - T);
    const oL = projX(sDoor.x, ROOM_H);
    const oR = projX(sDoor.x + sDoor.w, ROOM_H);
    // Recessed corridor threshold below door edge (468.4 .. 480)
    g.fillStyle(pal.recessDeep, 0.92).fillRect(oL, BOTTOM - 1, oR - oL, yCutBot - (BOTTOM - 1));
    g.lineStyle(1, pal.brassDim, 0.4).lineBetween(oL, yCutBot - 1, oR, yCutBot - 1);
    // Left jamb (inner face catches light slightly)
    g.fillStyle(pal.pilasterDark, 1).fillRect(jL - 5, yCutTop - 2, 6, yCutBot - yCutTop + 2);
    g.fillStyle(pal.brass, 0.75).fillRect(jL - 5, yCutTop - 2, 6, 2);
    // Right jamb (inner face catches light from upper-left)
    g.fillStyle(pal.pilasterLit, 1).fillRect(jR - 1, yCutTop - 2, 6, yCutBot - yCutTop + 2);
    g.fillStyle(pal.brass, 0.75).fillRect(jR - 1, yCutTop - 2, 6, 2);
  }

  // Front-left & front-right 3D corner column caps anchoring the diorama box
  for (const isL of [true, false]) {
    const cx = isL ? 0 : ROOM_W - 22;
    const w = 22;
    // Corner block top & front faces
    g.fillStyle(pal.pilasterMid, 1).fillRect(cx, yCutTop - 8, w, yCutMid - (yCutTop - 8));
    g.fillStyle(isL ? pal.pilasterLit : pal.pilasterDark, 1).fillRect(cx, yCutTop - 8, 5, yCutBot - (yCutTop - 8));
    g.fillStyle(pal.wallOuter, 1).fillRect(cx + 5, yCutMid, w - 5, yCutBot - yCutMid);
    g.lineStyle(1.5, pal.brass, 0.75).strokeRect(cx + 0.5, yCutTop - 8, w - 1, yCutMid - (yCutTop - 8));
  }
}

/**
 * Dynamic per-frame directional cast shadows + grounded contact reinforcement for hero, enemies & bosses.
 * Drawn at depth 4.85 (below enemy rings 4.95, below all character sprites 5.0..5.45, above floor/traps/doors).
 */
export function drawDioramaEntityShadows(
  g: Phaser.GameObjects.Graphics,
  entities: ShadowEntity[],
  pal: DioramaPalette = FLOOR1_DIORAMA,
): void {
  g.clear();
  for (const e of entities) {
    const a = e.alpha ?? 1;
    if (a <= 0.02) continue;
    const feetY = e.y + e.h * 0.5 + 2;
    const p = proj(e.x, feetY);
    const sc = scaleAt(feetY);
    const scaleW = e.dodging ? 0.8 : 1;
    const baseR = Math.max(11, e.w * 0.52) * sc * scaleW;
    const castLen = (e.boss ? 28 : 17) * sc * scaleW;
    const dx = castLen * LIGHT_DX;
    const dy = castLen * LIGHT_DY * 0.83;

    // Crisp Hades-style angled directional cast shadow polygon extending lower-right
    const pts: Array<{ x: number; y: number }> = [];
    const segs = 12;
    const rx = baseR * 1.05, ry = baseR * 0.38;
    for (let i = 0; i < segs; i++) {
      const ang = (i / segs) * Math.PI * 2;
      const lx = Math.cos(ang) * rx;
      const ly = Math.sin(ang) * ry;
      const tail = Math.max(0, (lx / rx + 0.6) * 0.65);
      pts.push({ x: p.x + lx + dx * tail, y: p.y + ly + dy * tail });
    }
    poly(g, pts, pal.shadowInk, 0.27 * a);

    // Tight dark contact shadow right under feet
    g.fillStyle(pal.shadowInk, 0.38 * a).fillEllipse(p.x, p.y, baseR * 1.65, baseR * 0.56);
  }
}
