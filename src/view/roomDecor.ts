/** M3 (user 2026-12-16 20:07): smooth papercraft room drawing, per-floor decor and subtle diegetic ambient motion.
 *  View-only; collision stays the sim's tile grid. Decor never sits on walkable tiles as solid-looking objects: wall-top
 *  props live on shelf cells, floor pieces are flat, low-contrast decals (rugs, sheets, star charts) that cannot be
 *  mistaken for hazards. Ambient = a handful of slow, faint particles (no full-screen filters, no weather). */
import Phaser from 'phaser';
import type { FloorTheme } from './floorThemes';

export type Grid = number[][];
const mix = (a: number, b: number, t: number): number => {
  const ar = a >> 16, ag = (a >> 8) & 255, ab = a & 255, br = b >> 16, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * t) << 16) | (Math.round(ag + (bg - ag) * t) << 8) | Math.round(ab + (bb - ab) * t);
};
const hash = (a: number, b: number, c = 0): number => { let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

/** floor + shelf walls, drawn smooth (rounded paper sheets and rounded book spines instead of a blocky checker). */
export function drawSmoothRoom(g: Phaser.GameObjects.Graphics, grid: Grid, th: FloorTheme, tile: number, wallV: number, doorV: number, seed: number, texFloor = false): void {
  const rows = grid.length, cols = grid[0].length;
  const isFloor = (r: number, c: number) => r >= 0 && c >= 0 && r < rows && c < cols && grid[r][c] !== wallV;
  // 1. one continuous floor colour (skipped when the floor material texture is drawn underneath)
  if (!texFloor) for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (isFloor(r, c)) g.fillStyle(th.floorA, 1).fillRect(c * tile, r * tile, tile, tile);
  // 2. large overlapping paper sheets (2x2 tiles, staggered rows), soft and low-contrast
  if (!texFloor) for (let r = 0; r < rows; r += 2) for (let c = (r / 2) % 2; c < cols; c += 2) {
    if (!(isFloor(r, c) && isFloor(r + 1, c) && isFloor(r, c + 1) && isFloor(r + 1, c + 1))) continue;
    const x = c * tile + 3, y = r * tile + 3, w = tile * 2 - 6, h = tile * 2 - 6;
    g.fillStyle(th.floorB, 1).fillRoundedRect(x, y, w, h, 6);
    if (th.foldAlpha > 0 && hash(r, c, seed) < 0.45) {   // a faint fold crease across the sheet
      g.lineStyle(1, th.fold, th.foldAlpha);
      if (hash(c, r, seed) < 0.5) g.lineBetween(x + 6, y + 6, x + w - 6, y + h - 6); else g.lineBetween(x + w / 2, y + 4, x + w / 2, y + h - 4);
    }
  }
  // 3. M3 3/4 view (user 22:19 / 22:21): no square tiles. The OUTER frame is one continuous papercraft bookshelf wall
  //    (tall top wall with a crown, thin side / bottom rims); INTERIOR obstacle cells only get a soft contact shadow here:
  //    the obstacle itself is a papercraft set piece drawn by the scene with height (see setPieceSlots), collision unchanged.
  const frame = (r: number, c: number) => r === 0 || c === 0 || r === rows - 1 || c === cols - 1;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const v = grid[r][c], x = c * tile, y = r * tile;
    if (v === wallV && !frame(r, c)) {
      g.fillStyle(0x000000, 0.2).fillRoundedRect(x + 3, y + 8, tile - 6, tile - 8, 10);   // contact shadow under the object
    } else if (v === wallV) g.fillStyle(th.wall, 1).fillRect(x, y, tile, tile);
    else if (v === doorV) g.fillStyle(th.door, 1).fillRoundedRect(x + 2, y + 2, tile - 4, tile - 4, 5);
  }
  // top wall: continuous shelf face with books of varied width that ignore tile seams, a crown moulding and a shelf plank
  const W = cols * tile;
  g.fillStyle(mix(th.wall, 0x000000, 0.25), 1).fillRect(0, 0, W, 6);
  g.fillStyle(th.rim, 0.85).fillRect(0, 5, W, 2);
  let bx = 2, i = 0;
  while (bx < W - 2) {
    const c = Math.floor(bx / tile);
    const bw = 4 + Math.floor(hash(i, 3, seed) * 6), bh = tile - 12 - Math.floor(hash(3, i, seed) * 8);
    if (grid[0][c] === wallV) {
      const col = th.books[Math.floor(hash(i, 7, seed) * th.books.length)];
      g.fillStyle(col, 1).fillRoundedRect(bx, tile - 4 - bh, bw, bh, Math.min(2, bw / 2));
      g.fillStyle(0xf4ecd0, 0.25).fillRect(bx + 1, tile - 4 - bh + 3, bw - 2, 1.5);
      g.fillStyle(0x000000, 0.18).fillRect(bx + bw - 1, tile - 4 - bh + 1, 1, bh - 1);
    }
    bx += bw + 1; i++;
  }
  for (let c = 0; c < cols; c++) if (grid[0][c] === wallV) g.fillStyle(th.wallShadow, 1).fillRect(c * tile, tile - 4, tile, 4);
  // side + bottom walls: thin continuous rims (no per-tile outlines)
  for (let r = 1; r < rows; r++) {
    if (grid[r][0] === wallV) g.fillStyle(mix(th.wall, 0x000000, 0.35), 1).fillRect(0, r * tile, tile, tile).fillStyle(th.rim, 0.8).fillRect(tile - 4, r * tile, 3, tile);
    if (grid[r][cols - 1] === wallV) g.fillStyle(mix(th.wall, 0x000000, 0.35), 1).fillRect((cols - 1) * tile, r * tile, tile, tile).fillStyle(th.rim, 0.8).fillRect((cols - 1) * tile + 1, r * tile, 3, tile);
  }
  for (let c = 1; c < cols - 1; c++) if (grid[rows - 1][c] === wallV) g.fillStyle(mix(th.wall, 0x000000, 0.35), 1).fillRect(c * tile, (rows - 1) * tile, tile, tile).fillStyle(th.rim, 0.8).fillRect(c * tile, (rows - 1) * tile + 1, tile, 3);
}

/** per-floor decor: wall-top props on shelf cells that face the floor, flat floor decals near walls. */
export function drawDecor(g: Phaser.GameObjects.Graphics, grid: Grid, th: FloorTheme, tile: number, wallV: number, seed: number): Array<{ x: number; y: number; kind: 'lamp' | 'candle' }> {
  const rows = grid.length, cols = grid[0].length, lights: Array<{ x: number; y: number; kind: 'lamp' | 'candle' }> = [];
  const isFloor = (r: number, c: number) => r >= 0 && c >= 0 && r < rows && c < cols && grid[r][c] !== wallV;
  let props = 0, decals = 0;
  for (let r = 0; r < rows - 1; r++) for (let c = 1; c < cols - 1; c++) {
    const hv = hash(r, c, seed + 11);
    if (r === 0 && grid[r][c] === wallV && isFloor(r + 1, c) && hv < 0.2 && props < 6) {   // M3 3/4: small props only on the top (back) wall shelf   // shelf cell facing down onto the floor
      props++;
      const x = c * tile + tile / 2, y = r * tile + tile - 6;
      switch (th.key) {
        case 'reading-room': // paper desk lamp
          g.fillStyle(0x3a2a1a, 1).fillRect(x - 1, y - 12, 2, 10); g.fillStyle(0xe8c884, 1).fillTriangle(x - 8, y - 12, x + 8, y - 12, x, y - 22);
          g.fillStyle(0xfff0c0, 0.12).fillCircle(x, y - 8, 16); lights.push({ x, y: y - 10, kind: 'lamp' }); break;
        case 'ink-workshop': // ink bottle with a paper label
          g.fillStyle(0x1a2448, 1).fillRoundedRect(x - 6, y - 14, 12, 13, 3); g.fillStyle(0x0c1024, 1).fillRect(x - 3, y - 18, 6, 4);
          g.fillStyle(0xe8dcc0, 1).fillRect(x - 4, y - 10, 8, 4); break;
        case 'archive': // potted fern
          g.fillStyle(0xb07a4a, 1).fillRoundedRect(x - 5, y - 8, 10, 8, 2);
          g.fillStyle(0x5a8a50, 1); for (let k = -2; k <= 2; k++) g.fillEllipse(x + k * 3, y - 13 - Math.abs(k), 4, 10); break;
        case 'candle-hall': // paper candle
          g.fillStyle(0xf0e0c0, 1).fillRoundedRect(x - 3, y - 14, 6, 13, 2); g.fillStyle(0xffc860, 1).fillEllipse(x, y - 18, 4, 7);
          lights.push({ x, y: y - 18, kind: 'candle' }); break;
        default: // grand library: little paper globe
          g.fillStyle(0x6a4a2a, 1).fillRect(x - 5, y - 3, 10, 3); g.fillStyle(0x3a5a8a, 1).fillCircle(x, y - 11, 7);
          g.lineStyle(1, 0xe8cc80, 0.9).strokeCircle(x, y - 11, 7).lineBetween(x - 7, y - 11, x + 7, y - 11);
      }
    } else if (r > 0 && isFloor(r, c) && hv > 0.965 && decals < 3 && isFloor(r + 1, c) && isFloor(r, c + 1)) {   // flat decal, very low contrast
      decals++;
      const x = c * tile + tile, y = r * tile + tile;
      switch (th.key) {
        case 'reading-room': g.fillStyle(0x6a3a2a, 0.22).fillRoundedRect(x - 26, y - 16, 52, 32, 8); g.lineStyle(1, 0xc09a5a, 0.25).strokeRoundedRect(x - 22, y - 12, 44, 24, 6); break;
        case 'ink-workshop': g.fillStyle(0xe8dcc0, 0.10).fillRect(x - 14, y - 10, 20, 26); g.fillStyle(0xe8dcc0, 0.08).fillRect(x - 2, y - 14, 20, 26); break;
        case 'archive': g.fillStyle(0xd8c08a, 0.12).fillRoundedRect(x - 16, y - 10, 32, 22, 2); g.fillStyle(0xd8c08a, 0.12).fillRect(x - 16, y - 14, 12, 5); break;
        case 'candle-hall': g.lineStyle(2, 0xe8b860, 0.18).strokeCircle(x, y, 9); g.fillStyle(0xe8b860, 0.08).fillCircle(x, y, 7); break;   // gold wax-seal mark (never red: red is reserved for telegraphs)
        default: g.lineStyle(1, 0xe8cc80, 0.22).strokeCircle(x, y, 24).strokeCircle(x, y, 14); g.lineBetween(x - 26, y, x + 26, y).lineBetween(x, y - 26, x, y + 26);
      }
    }
  }
  return lights;
}

interface Mote { x: number; y: number; vx: number; vy: number; life: number; max: number; rot: number }
/** subtle diegetic ambient motion: dust (1), ink drips (2), paper scraps (3), candle flicker + embers (4), gold specks (5). */
export class Ambient {
  private motes: Mote[] = [];
  private t = 0;
  constructor(readonly g: Phaser.GameObjects.Graphics) {}
  reset(): void { this.motes = []; }
  update(dtMs: number, th: FloorTheme, lights: Array<{ x: number; y: number; kind: string }>, w: number, h: number, quiet: boolean): void {
    const g = this.g.clear();
    if (quiet || th.key === 'hub') return;
    this.t += dtMs;
    const dt = dtMs / 1000;
    for (const l of lights) {   // warm light breathing / candle flicker (tiny, local)
      const f = l.kind === 'candle' ? 0.10 + 0.05 * Math.sin(this.t / 90 + l.x) * Math.sin(this.t / 37 + l.y) : 0.06 + 0.02 * Math.sin(this.t / 700 + l.x);
      g.fillStyle(0xffd890, f).fillCircle(l.x, l.y, l.kind === 'candle' ? 14 : 20);
    }
    const max = 12;
    while (this.motes.length < max && Math.random() < 0.08) {
      const m: Mote = { x: 40 + Math.random() * (w - 80), y: 40 + Math.random() * (h - 80), vx: 0, vy: 0, life: 0, max: 4 + Math.random() * 4, rot: Math.random() * 6 };
      if (th.key === 'ink-workshop') { m.y = 36 + Math.random() * 20; m.vy = 26; m.max = 1.6; }
      else if (th.key === 'archive') { m.y = 30; m.vy = 12 + Math.random() * 8; m.vx = 6 - Math.random() * 12; m.max = 9; }
      else if (th.key === 'candle-hall' && lights.length) { const l = lights[Math.floor(Math.random() * lights.length)]; m.x = l.x; m.y = l.y; m.vy = -14; m.vx = 4 - Math.random() * 8; m.max = 1.4; }
      else { m.vx = 3 - Math.random() * 6; m.vy = -2 - Math.random() * 4; }
      this.motes.push(m);
    }
    this.motes = this.motes.filter((m) => (m.life += dt) < m.max);
    for (const m of this.motes) {
      m.x += m.vx * dt; m.y += m.vy * dt; m.rot += dt;
      const a = Math.sin(Math.PI * Math.min(1, m.life / m.max));   // fade in / out
      switch (th.key) {
        case 'ink-workshop': g.fillStyle(0x0c1430, 0.55 * a).fillEllipse(m.x, m.y, 2.5, 4); break;
        case 'archive': { const s = 3, cs = Math.cos(m.rot) * s, sn = Math.sin(m.rot) * s * 0.6; g.fillStyle(0xe8dcc0, 0.32 * a).fillTriangle(m.x - cs, m.y - sn, m.x + cs, m.y + sn, m.x + sn, m.y - cs); break; }
        case 'candle-hall': g.fillStyle(0xffb050, 0.6 * a).fillCircle(m.x, m.y, 1.2); break;
        case 'grand-library': g.fillStyle(0xf0d080, 0.35 * a).fillRect(m.x - 1.5, m.y - 2, 3, 4); break;
        default: g.fillStyle(0xf4ecd0, 0.18 * a).fillCircle(m.x, m.y, 1.2);
      }
    }
  }
  get count(): number { return this.motes.length; }
}

/** M3 dioramas: split the room's interior shelf blocks (wall cells not on the outer frame) into rectangles; each one gets a
 *  set piece that is drawn INSIDE the rectangle, so set pieces never cover a walkable cell. Outer-frame wall cells facing the
 *  room get small pieces now and then. Collision is unchanged (these are wall cells already). */
export interface PieceSlot { x: number; y: number; w: number; h: number; inner: boolean }
export function setPieceSlots(grid: Grid, tile: number, wallV: number, seed: number): PieceSlot[] {
  const rows = grid.length, cols = grid[0].length, used = new Set<number>(), out: PieceSlot[] = [];
  const wall = (r: number, c: number) => r >= 0 && c >= 0 && r < rows && c < cols && grid[r][c] === wallV;
  const frame = (r: number, c: number) => r === 0 || c === 0 || r === rows - 1 || c === cols - 1;
  for (let r = 1; r < rows - 1; r++) for (let c = 1; c < cols - 1; c++) {
    if (!wall(r, c) || used.has(r * cols + c)) continue;
    let w = 1; while (c + w < cols - 1 && wall(r, c + w) && !used.has(r * cols + c + w) && w < 4) w++;
    let h = 1; while (r + h < rows - 1 && h < 3 && [...Array(w).keys()].every((k) => wall(r + h, c + k) && !used.has((r + h) * cols + c + k))) h++;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) used.add((r + y) * cols + c + x);
    // several pieces side by side (each about as wide as the block is tall) read better than one squashed piece
    const cw = h === 1 ? 1 : 2, n = Math.max(1, Math.floor(w / cw));
    for (let k = 0; k < n; k++) out.push({ x: (c + k * (w / n)) * tile, y: r * tile, w: (w / n) * tile, h: h * tile, inner: true });
  }
  // the top frame row is the back wall: a few wall pieces on cells that face the room
  for (let c = 2; c < cols - 2; c++) if (!frame(1, c) && wall(0, c) && !wall(1, c) && hash(c, 0, seed + 3) < 0.16) out.push({ x: c * tile, y: 0, w: tile, h: tile, inner: false });
  return out;
}
export function hashPick(n: number, a: number, b: number, seed: number): number { return Math.floor(hash(a, b, seed) * n) % n; }
