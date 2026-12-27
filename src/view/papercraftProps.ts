/**
 * M3 2026-12-26: unified smooth papercraft / origami props for every player weapon, projectile, skill and card object
 * (view only, no Phaser scene state). Every shape is drawn with primitives that the 3/4 ProjGfx wrapper projects
 * (fillRect / fillTriangle / fillCircle / lineBetween / moveTo / lineTo / fillPath), never fillPoints.
 * Style: clean even off-white paper border (#f4efe2), layered cardstock facets, fold crease lines, a thin darker
 * cardstock edge for thickness, and a soft upper-left -> lower-right cast shadow. No red anywhere.
 */
import type Phaser from 'phaser';

type G = Phaser.GameObjects.Graphics;
export type Pt = { x: number; y: number };

export const PC = {
  paper: 0xf4efe2, paper2: 0xede4ce, parchment: 0xf4ecd0, parchment2: 0xe6d7b3, pageShade: 0xdcc9a2,
  gold: 0xd8b468, goldLt: 0xe8d08c, goldDk: 0xb08c48,
  indigo: 0x2e3c5c, indigoLt: 0x4b5f8a, ink: 0x232c48,
  teal: 0x3f8c8a, tealLt: 0x62b8b2,
  walnut: 0x6b4a2e, walnutDk: 0x4a3220, walnutLt: 0x8a6440, sepia: 0x9a7448, ochre: 0xb8864b, twine: 0xc4955a,
  leather: 0x3b4a6b, leatherDk: 0x2a3450,
  shadow: 0x07040a,
} as const;

/** upper-left -> lower-right light (same direction as dioramaStage LIGHT_DX / LIGHT_DY) */
const SDX = 0.68, SDY = 0.36;

export function poly(g: G, pts: Pt[], col: number, a = 1): void {
  if (pts.length < 3 || a <= 0.003) return;
  g.fillStyle(col, a).beginPath();
  g.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
  g.closePath();
  g.fillPath();
}
export function strokePoly(g: G, pts: Pt[], w: number, col: number, a = 1, close = true): void {
  if (pts.length < 2 || a <= 0.003) return;
  g.lineStyle(w, col, a).beginPath();
  g.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x, pts[i].y);
  if (close) g.closePath();
  g.strokePath();
}
/** local (lx, ly) -> world, rotated by ang and scaled by s */
export function xf(x: number, y: number, ang: number, lx: number, ly: number, s = 1): Pt {
  const c = Math.cos(ang), sn = Math.sin(ang);
  return { x: x + (lx * c - ly * sn) * s, y: y + (lx * sn + ly * c) * s };
}
const mapPts = (x: number, y: number, ang: number, s: number, loc: Array<[number, number]>): Pt[] => loc.map(([lx, ly]) => xf(x, y, ang, lx, ly, s));

/** offset a convex polygon outward by d (vertex along the bisector of its edge normals) */
function offsetPoly(pts: Pt[], d: number): Pt[] {
  let area = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; area += p.x * q.y - q.x * p.y; }
  const sgn = area >= 0 ? 1 : -1;   // outward normal of edge (p->q) is (dy, -dx) for CCW in y-down? computed below via centroid
  void sgn;
  let cx = 0, cy = 0;
  for (const p of pts) { cx += p.x; cy += p.y; }
  cx /= pts.length; cy /= pts.length;
  return pts.map((p, i) => {
    const prev = pts[(i - 1 + pts.length) % pts.length], next = pts[(i + 1) % pts.length];
    const n = (a: Pt, b: Pt): Pt => { let nx = b.y - a.y, ny = a.x - b.x; const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l; const mx = (a.x + b.x) / 2 - cx, my = (a.y + b.y) / 2 - cy; if (nx * mx + ny * my < 0) { nx = -nx; ny = -ny; } return { x: nx, y: ny }; };
    const n1 = n(prev, p), n2 = n(p, next);
    let bx = n1.x + n2.x, by = n1.y + n2.y; const bl = Math.hypot(bx, by) || 1; bx /= bl; by /= bl;
    const k = Math.max(0.5, bx * n2.x + by * n2.y);
    return { x: p.x + (bx * d) / k, y: p.y + (by * d) / k };
  });
}

export interface PaperOpts { alpha?: number; border?: number; shadow?: boolean; shadowLen?: number; thickness?: boolean }

/**
 * A layered cardstock piece: soft directional cast shadow, even off-white paper border, the coloured face,
 * and a thin darker cardstock edge along the lower-right rim (paper thickness).
 */
export function paperShape(g: G, pts: Pt[], fill: number, o: PaperOpts = {}): void {
  const a = o.alpha ?? 1, b = o.border ?? 2;
  if (a <= 0.003) return;
  if (o.shadow !== false) {
    const L = o.shadowLen ?? 3.5;
    poly(g, offsetPoly(pts, b).map((p) => ({ x: p.x + L * SDX, y: p.y + L * SDY + 1 })), PC.shadow, 0.26 * a);
  }
  poly(g, offsetPoly(pts, b), PC.paper, a);
  if (o.thickness !== false) poly(g, pts.map((p) => ({ x: p.x + 1.1, y: p.y + 0.9 })), PC.pageShade, 0.9 * a);
  poly(g, pts, fill, a);
}

/** Paper-bordered stroke (ribbons, cords, shafts): off-white under-stroke then the coloured body. */
export function paperStroke(g: G, pts: Pt[], w: number, col: number, a = 1, border = 1.6): void {
  if (pts.length < 2 || a <= 0.003) return;
  strokePoly(g, pts, w + border * 2, PC.paper, a, false);
  strokePoly(g, pts, w, col, a, false);
}

function line(g: G, a: Pt, b: Pt, w: number, col: number, al = 1): void { g.lineStyle(w, col, al).lineBetween(a.x, a.y, b.x, b.y); }

// ---------------------------------------------------------------------------------------------------------
// Weapon glyphs (pedestals, ground drops, wheel HUD slot, overhead wheel pop-up)
// ---------------------------------------------------------------------------------------------------------

/** Draw one weapon as a small layered papercraft prop centred at (x, y). ~26 px tall. */
export function drawWeaponProp(g: G, id: string, x: number, y: number, s = 1, alpha = 1): void {
  const P = (loc: Array<[number, number]>, ang = 0) => mapPts(x, y, ang, s, loc);
  const L = (ax: number, ay: number, bx: number, by: number, w: number, col: number, al = 1) => line(g, xf(x, y, 0, ax, ay, s), xf(x, y, 0, bx, by, s), w * s, col, al * alpha);
  const A = alpha;
  if (id === 'quill') {
    // 羽毛筆短劍: folded paper feather blade, diagonal, indigo ink vein, gold ferrule + walnut grip
    const blade: Array<[number, number]> = [[10, -12], [6, -9], [1, -3], [-3, 3], [-4, 6], [-1, 6], [3, 2], [7, -4], [10, -9]];
    paperShape(g, P(blade), PC.parchment, { alpha: A, border: 1.8 * s });
    poly(g, P([[10, -12], [6, -9], [1, -3], [-3, 3], [-3.2, 1], [2, -5], [7, -9]]), PC.paper, 0.95 * A);   // lit upper facet
    L(8.5, -10, -3, 5, 1.1, PC.indigoLt, 0.9);                                                            // ink vein crease
    L(5, -6, 2.5, -6.5, 0.8, PC.pageShade); L(2, -2.5, -0.5, -3.2, 0.8, PC.pageShade); L(-0.5, 1, -2.6, 0.4, 0.8, PC.pageShade);
    paperShape(g, P([[-3.5, 4.5], [-1.5, 6.5], [-4.5, 9.5], [-6.5, 7.5]]), PC.gold, { alpha: A, border: 1.4 * s, shadow: false });
    paperShape(g, P([[-5.5, 8], [-3.5, 10], [-8, 14], [-10, 12]]), PC.walnut, { alpha: A, border: 1.4 * s, shadow: false });
  } else if (id === 'tome') {
    // 巨型精裝書: thick indigo cloth-bound book, gold corner caps, page block on the fore-edge, spine ridges
    paperShape(g, P([[-10, -12], [8, -12], [8, 12], [-10, 12]]), PC.leather, { alpha: A, border: 2 * s });
    poly(g, P([[8, -12], [11, -10], [11, 13.5], [8, 12]]), PC.parchment2, A);            // page block thickness
    L(9.5, -9.5, 9.5, 12.5, 0.7, PC.pageShade, 0.9);
    poly(g, P([[-10, -12], [-6.5, -12], [-6.5, 12], [-10, 12]]), PC.leatherDk, A);       // spine
    L(-8.2, -8, -8.2, -6.5, 2.2 * s, PC.gold, 0.9); L(-8.2, 6.5, -8.2, 8, 2.2 * s, PC.gold, 0.9);
    poly(g, P([[-6.5, -12], [-5.3, -12], [-5.3, 12], [-6.5, 12]]), PC.indigoLt, 0.7 * A);
    strokePoly(g, P([[-4, -9], [5.5, -9], [5.5, 9], [-4, 9]]), 1 * s, PC.gold, 0.85 * A);
    poly(g, P([[-1.8, -3], [3.2, -3], [3.2, 3], [-1.8, 3]]), PC.gold, 0.9 * A);          // gold title plate
    poly(g, P([[5.5, -12], [8, -12], [8, -9]]), PC.gold, A); poly(g, P([[5.5, 12], [8, 12], [8, 9]]), PC.gold, A);
  } else if (id === 'pen') {
    // 墨水筆: indigo fountain pen, diagonal, gold nib and band, folded clip
    paperStroke(g, P([[-9, 11], [3, -3]]), 5 * s, PC.indigo, A, 1.8 * s);
    L(-7.5, 8.5, 1.5, -2, 1.2 * s, PC.indigoLt, 0.8);
    paperShape(g, P([[3, -3], [6.5, -6.5], [11, -13], [5.5, -8.5]]), PC.gold, { alpha: A, border: 1.5 * s, shadow: false });
    L(5.2, -5.2, 9.5, -11, 0.8 * s, PC.goldDk, 0.9);
    L(1.2, -1.2, 4.4, -4.4, 2.2 * s, PC.goldLt, A);
    L(-9.5, 8.5, -6.5, 11.5, 1.6 * s, PC.gold, A);
  } else if (id === 'whip') {
    // 書籤鞭: braided pleated ochre paper-ribbon bookmark, walnut handle, folded gold tassel
    paperShape(g, P([[-12, 5], [-7, 3], [-4.5, 7.5], [-9.5, 9.5]]), PC.walnut, { alpha: A, border: 1.5 * s });
    L(-10.5, 6.5, -6.5, 5.2, 0.8 * s, PC.walnutLt, 0.9);
    const rib: Pt[] = [];
    for (let i = 0; i <= 14; i++) { const t = i / 14; rib.push(xf(x, y, 0, -6 + 15 * t, 5 - 15 * t + Math.sin(t * Math.PI * 2) * 2.6, s)); }
    paperStroke(g, rib, 3.2 * s, PC.ochre, A, 1.6 * s);
    for (let i = 2; i < 13; i += 2) { const p = rib[i], q = rib[i + 1]; line(g, { x: p.x - 1.6 * s, y: p.y - 1.2 * s }, { x: q.x + 1.6 * s, y: q.y + 1.2 * s }, 0.8 * s, PC.goldLt, 0.75 * A); }
    paperShape(g, P([[8.5, -10.5], [12.5, -12.5], [13, -7.5], [9.5, -6.5]]), PC.goldLt, { alpha: A, border: 1.3 * s, shadow: false });
  } else if (id === 'scissors') {
    // 雙剪刀: two folded paper blades crossing, deep-teal finger loops
    for (const f of [-1, 1]) {
      const m = (loc: Array<[number, number]>) => loc.map(([lx, ly]) => xf(x, y, 0, lx * f, ly, s));
      paperShape(g, m([[-6.5, -12], [-3.5, -12.5], [4.5, 4], [2.5, 5.5]]), PC.parchment2, { alpha: A, border: 1.5 * s });
      poly(g, m([[-6.5, -12], [-5, -12.2], [3.2, 3.6], [2.4, 3]]), PC.paper, 0.9 * A);
      g.lineStyle(2.2 * s, PC.paper, A).strokeCircle(x + f * 5.5 * s, y + 8.5 * s, 4.4 * s);
      g.lineStyle(2.4 * s, PC.teal, A).strokeCircle(x + f * 5.5 * s, y + 8.5 * s, 3.3 * s);
    }
    g.fillStyle(PC.paper, A).fillCircle(x, y + 0.5 * s, 2.6 * s);
    g.fillStyle(PC.gold, A).fillCircle(x, y + 0.5 * s, 1.5 * s);
  } else if (id === 'staff') {
    // 卷軸法杖: walnut staff with a rolled parchment scroll head, teal ribbon tie, gold finial
    paperStroke(g, P([[-7, 13], [3, -5]]), 3.2 * s, PC.walnut, A, 1.6 * s);
    L(-5.5, 10, 2, -3.5, 0.9 * s, PC.walnutLt, 0.8);
    paperShape(g, P([[-3, -13], [12, -13], [12, -6], [-3, -6]]), PC.parchment, { alpha: A, border: 1.7 * s });
    L(0, -11, 9, -11, 0.8 * s, PC.pageShade, 0.9); L(0, -8.5, 9, -8.5, 0.8 * s, PC.pageShade, 0.9);
    g.fillStyle(PC.paper, A).fillCircle(x - 3 * s, y - 9.5 * s, 4.6 * s);
    g.fillStyle(PC.parchment2, A).fillCircle(x - 3 * s, y - 9.5 * s, 3.2 * s);
    g.fillStyle(PC.paper, A).fillCircle(x + 12 * s, y - 9.5 * s, 4.6 * s);
    g.fillStyle(PC.parchment2, A).fillCircle(x + 12 * s, y - 9.5 * s, 3.2 * s);
    poly(g, P([[3.5, -13.5], [6, -13.5], [6, -5.5], [3.5, -5.5]]), PC.teal, A);
    g.fillStyle(PC.gold, A).fillCircle(x + 3 * s, y - 5 * s, 1.8 * s);
  } else if (id === 'boomerang') {
    // 迴旋書: small folded flying book with spread pages, curved return arc of paper
    g.lineStyle(3.2 * s, PC.paper, 0.75 * A).beginPath().arc(x, y, 14 * s, -0.5, 1.7, false).strokePath();
    g.lineStyle(1.4 * s, PC.tealLt, 0.7 * A).beginPath().arc(x, y, 14 * s, -0.5, 1.7, false).strokePath();
    paperShape(g, P([[-8, -3], [0, -6], [8, -3], [8, 8], [0, 5], [-8, 8]]), PC.walnutLt, { alpha: A, border: 1.7 * s });
    poly(g, P([[-6.8, -2.6], [0, -5], [0, 4.2], [-6.8, 6.8]]), PC.parchment, A);
    poly(g, P([[6.8, -2.6], [0, -5], [0, 4.2], [6.8, 6.8]]), PC.paper, A);
    L(-5, 0, -1.8, -1.2, 0.7 * s, PC.pageShade); L(-5, 2.6, -1.8, 1.4, 0.7 * s, PC.pageShade);
    L(1.8, -1.2, 5, 0, 0.7 * s, PC.pageShade); L(1.8, 1.4, 5, 2.6, 0.7 * s, PC.pageShade);
    L(0, -5.5, 0, 4.6, 1.2 * s, PC.gold, 0.9);
  } else {
    // practice / fallback: the quill
    drawWeaponProp(g, 'quill', x, y, s, alpha);
  }
}

/** Start-room pedestal: a small folded walnut plinth with a paper-edged top and a warm glow (gold, or teal when equipped). */
export function drawPedestal(g: G, x: number, y: number, on: boolean): void {
  const L = 4;
  g.fillStyle(PC.shadow, 0.28).fillEllipse(x + L * SDX + 1, y + 13 + L * SDY, 36, 10);
  // front face (thickness) then top face
  poly(g, [{ x: x - 16, y: y + 4 }, { x: x + 16, y: y + 4 }, { x: x + 14, y: y + 14 }, { x: x - 14, y: y + 14 }], PC.paper, 1);
  poly(g, [{ x: x - 14.5, y: y + 5.5 }, { x: x + 14.5, y: y + 5.5 }, { x: x + 13, y: y + 12.5 }, { x: x - 13, y: y + 12.5 }], PC.walnutDk, 1);
  g.lineStyle(1, PC.goldDk, 0.8).lineBetween(x - 13.5, y + 9, x + 13.5, y + 9);
  poly(g, [{ x: x - 16, y: y + 1 }, { x: x + 16, y: y + 1 }, { x: x + 16, y: y + 5 }, { x: x - 16, y: y + 5 }], PC.paper, 1);
  poly(g, [{ x: x - 14.5, y: y + 2 }, { x: x + 14.5, y: y + 2 }, { x: x + 14.5, y: y + 4.2 }, { x: x - 14.5, y: y + 4.2 }], PC.walnutLt, 1);
  g.fillStyle(on ? PC.tealLt : PC.goldLt, on ? 0.26 : 0.14).fillEllipse(x, y - 3, 34, 26);
}

/** Soft directional ground shadow under a floating pickup / projectile. */
export function groundShadow(g: G, x: number, y: number, w: number, h: number, a = 0.3): void {
  g.fillStyle(PC.shadow, a).fillEllipse(x + 3.2, y + 2.2, w, h);
}

// ---------------------------------------------------------------------------------------------------------
// Projectiles & thrown objects
// ---------------------------------------------------------------------------------------------------------

/** 墨水筆 ink bolt: a folded indigo paper dart / droplet pointing along its velocity, off-white paper edge. */
export function drawInkDart(g: G, x: number, y: number, vx: number, vy: number, r = 4): void {
  const a = Math.atan2(vy, vx), k = r / 4;
  groundShadow(g, x, y + 7, 12 * k, 4 * k, 0.22);
  const body = mapPts(x, y, a, k, [[8, 0], [1, -3.6], [-5, -2.6], [-6.5, 0], [-5, 2.6], [1, 3.6]]);
  paperShape(g, body, PC.indigo, { border: 1.6 * k, shadow: false });
  poly(g, mapPts(x, y, a, k, [[7, -0.3], [1, -3.2], [-5, -2.3], [-1, -0.6]]), PC.indigoLt, 0.95);   // lit facet
  line(g, xf(x, y, a, -5, 0, k), xf(x, y, a, 5, 0, k), 0.8 * k, PC.ink, 0.8);                         // centre fold
}

/** 卷軸法杖 ink ball in flight: a crumpled folded-paper ink ball with facets. */
export function drawInkBall(g: G, x: number, y: number, big: boolean, spin: number): void {
  const r = big ? 8.5 : 6.5;
  const pts: Pt[] = [];
  for (let i = 0; i < 8; i++) { const an = spin + (i / 8) * Math.PI * 2, rr = r * (i % 2 ? 0.86 : 1); pts.push({ x: x + Math.cos(an) * rr, y: y + Math.sin(an) * rr }); }
  paperShape(g, pts, big ? 0x2f5a3a : PC.teal, { border: 1.8, shadow: false });
  poly(g, [pts[5], pts[6], pts[7], { x, y }], big ? 0x4a7a4a : PC.tealLt, 0.9);
  line(g, pts[0], pts[4], 0.8, PC.ink, 0.55); line(g, pts[2], pts[6], 0.8, PC.ink, 0.55);
}

/** 迴旋書 / 書頁迴旋: a spinning folded book with spread parchment pages and a paper edge. */
export function drawFlyingBook(g: G, x: number, y: number, ang: number): void {
  groundShadow(g, x, y + 9, 18, 6, 0.26);
  const flap = 0.75 + 0.25 * Math.abs(Math.cos(ang));
  const m = (loc: Array<[number, number]>) => loc.map(([lx, ly]) => xf(x, y, ang * 0.35, lx * flap, ly));
  paperShape(g, m([[-9, -3], [0, -6.5], [9, -3], [9, 8], [0, 5], [-9, 8]]), PC.walnutLt, { border: 1.8, shadow: false });
  poly(g, m([[-7.6, -2.6], [0, -5.4], [0, 4.2], [-7.6, 6.8]]), PC.parchment, 1);
  poly(g, m([[7.6, -2.6], [0, -5.4], [0, 4.2], [7.6, 6.8]]), PC.paper, 1);
  for (const yy of [-0.5, 2]) { line(g, xf(x, y, ang * 0.35, -5.5 * flap, yy), xf(x, y, ang * 0.35, -2 * flap, yy - 1), 0.7, PC.pageShade, 0.9); line(g, xf(x, y, ang * 0.35, 2 * flap, yy - 1), xf(x, y, ang * 0.35, 5.5 * flap, yy), 0.7, PC.pageShade, 0.9); }
  line(g, xf(x, y, ang * 0.35, 0, -6), xf(x, y, ang * 0.35, 0, 4.8), 1.3, PC.gold, 0.9);
}

// ---------------------------------------------------------------------------------------------------------
// Ground zones, shields, cards
// ---------------------------------------------------------------------------------------------------------

/** Ink pool as a layered paper-cut ink wash: soft deckled rim of small paper lobes, darker core, paper edge. */
export function drawInkPool(g: G, x: number, y: number, r: number, k: number, poison: boolean, t: number): void {
  const rim = poison ? 0x5f8a4a : PC.teal, core = poison ? 0x24401f : 0x1f3f44, lite = poison ? 0x9cbf7a : PC.tealLt;
  const lobes: Pt[] = [];
  const n = 22;
  for (let i = 0; i < n; i++) { const an = (i / n) * Math.PI * 2, rr = r * (1 + 0.05 * Math.sin(i * 2.7) + 0.03 * Math.cos(i * 1.3)); lobes.push({ x: x + Math.cos(an) * rr, y: y + Math.sin(an) * rr * 0.8 }); }
  poly(g, lobes.map((p) => ({ x: p.x + 2.5, y: p.y + 2 })), PC.shadow, 0.18);
  poly(g, lobes.map((p) => ({ x: x + (p.x - x) * 1.07, y: y + (p.y - y) * 1.07 })), PC.paper2, 0.55 + 0.25 * k);
  poly(g, lobes, rim, 0.55 + 0.3 * k);
  g.fillStyle(core, 0.55 + 0.25 * k).fillEllipse(x, y, r * 1.55, r * 1.2);
  g.fillStyle(lite, 0.22 + 0.18 * k).fillEllipse(x - r * 0.25, y - r * 0.18, r * 0.7, r * 0.35);
  for (let i = 0; i < 4; i++) { const ph = (t / 800 + i * 0.25) % 1; g.fillStyle(PC.parchment, 0.45 * (1 - ph) * k).fillCircle(x + Math.cos(i * 1.9) * r * 0.55, y + Math.sin(i * 2.3) * r * 0.35 - ph * 9, 1.8); }
}

/** Landing marker for the lobbed ink ball: a dashed ring of small folded paper tabs. */
export function drawLandingMark(g: G, x: number, y: number, r: number, k: number, col: number): void {
  const n = 14;
  for (let i = 0; i < n; i++) {
    const an = (i / n) * Math.PI * 2, c = Math.cos(an), s = Math.sin(an);
    const p0 = { x: x + c * (r - 2.5), y: y + s * (r - 2.5) }, p1 = { x: x + c * (r + 2.5), y: y + s * (r + 2.5) };
    line(g, p0, p1, 3.4, PC.paper, 0.7);
    line(g, p0, p1, 1.6, col, 0.85);
  }
  g.fillStyle(col, 0.08 + 0.16 * k).fillCircle(x, y, r * (0.35 + 0.65 * k));
}

/** 書衣護盾: a ring of overlapping folded paper jacket panels (dust-jacket facets), warm parchment / teal. */
export function drawShieldJacket(g: G, x: number, y: number, t: number): void {
  const n = 8, R = 18, breathe = 0.5 + 0.5 * Math.sin(t / 420);
  for (let i = 0; i < n; i++) {
    const an = (i / n) * Math.PI * 2 + t / 6000;
    const c = Math.cos(an), s = Math.sin(an), tx = -s, ty = c;
    const cx = x + c * R, cy = y + s * R * 0.92;
    const pts = [
      { x: cx + tx * 5.2 - c * 2.2, y: cy + ty * 5.2 - s * 2.2 },
      { x: cx + tx * 4.2 + c * 2.4, y: cy + ty * 4.2 + s * 2.4 },
      { x: cx - tx * 4.2 + c * 2.4, y: cy - ty * 4.2 + s * 2.4 },
      { x: cx - tx * 5.2 - c * 2.2, y: cy - ty * 5.2 - s * 2.2 },
    ];
    paperShape(g, pts, i % 2 ? PC.parchment2 : PC.teal, { alpha: 0.72 + 0.18 * breathe, border: 1.2, shadow: false, thickness: false });
    line(g, pts[0], pts[3], 0.6, PC.pageShade, 0.6);
  }
}

/** Ground card drop base: a folded cardstock card with an off-white border, darker card edge and a folded corner. */
export function drawCardDrop(g: G, x: number, y: number, w: number, h: number, edge: number): void {
  groundShadow(g, x, y + h / 2 + 2, w + 6, 6, 0.32);
  const x0 = x - w / 2, y0 = y - h / 2, f = Math.min(6, w * 0.3);
  const outline = [{ x: x0 - 2, y: y0 - 2 }, { x: x0 + w + 2, y: y0 - 2 }, { x: x0 + w + 2, y: y0 + h + 2 }, { x: x0 - 2, y: y0 + h + 2 }];
  poly(g, outline.map((p) => ({ x: p.x + 1.2, y: p.y + 1.4 })), PC.pageShade, 1);
  poly(g, outline, PC.paper, 1);
  poly(g, [{ x: x0, y: y0 }, { x: x0 + w, y: y0 }, { x: x0 + w, y: y0 + h }, { x: x0, y: y0 + h }], PC.parchment, 1);
  strokePoly(g, [{ x: x0 + 1, y: y0 + 1 }, { x: x0 + w - 1, y: y0 + 1 }, { x: x0 + w - 1, y: y0 + h - 1 }, { x: x0 + 1, y: y0 + h - 1 }], 1.2, edge, 0.9);
  // folded corner (top-right)
  poly(g, [{ x: x0 + w - f, y: y0 }, { x: x0 + w, y: y0 + f }, { x: x0 + w - f, y: y0 + f }], PC.paper2, 1);
  line(g, { x: x0 + w - f, y: y0 }, { x: x0 + w - f, y: y0 + f }, 0.7, PC.pageShade, 0.9);
  line(g, { x: x0 + w - f, y: y0 + f }, { x: x0 + w, y: y0 + f }, 0.7, PC.pageShade, 0.9);
}

// ---------------------------------------------------------------------------------------------------------
// Skill / card rings: fluttering paper scraps instead of bare circles
// ---------------------------------------------------------------------------------------------------------

/** Ring of small folded paper scraps / page ribbons expanding from r0 to r1. */
export function drawPaperRing(g: G, x: number, y: number, rad: number, k: number, kind: 'push' | 'blast' | 'soft', tint: number): void {
  const al = 1 - k;
  const n = kind === 'push' ? 12 : 10;
  if (kind === 'soft') { g.lineStyle(2.5, PC.paper, 0.35 * al).strokeCircle(x, y, rad); }
  for (let i = 0; i < n; i++) {
    const an = (i / n) * Math.PI * 2 + k * (kind === 'push' ? 0.9 : -0.5) + (i % 2) * 0.12;
    const cx = x + Math.cos(an) * rad, cy = y + Math.sin(an) * rad * 0.9;
    const rot = an + Math.PI / 2 + k * 1.4 * (i % 2 ? 1 : -1);
    const w = kind === 'blast' ? 5 : 6.2, h = kind === 'blast' ? 7.5 : 4.4;
    const pts = kind === 'blast'
      ? mapPts(cx, cy, rot, 1, [[-w, -h], [w * 0.6, -h * 0.8], [w, h * 0.3], [-w * 0.2, h], [-w * 0.9, h * 0.4]])   // torn page shard
      : mapPts(cx, cy, rot, 1, [[-w, -h], [w, -h], [w * 0.7, h], [-w * 0.8, h * 0.8]]);                               // fluttering scrap
    const fill = kind === 'push' ? (i % 2 ? PC.parchment : PC.tealLt) : kind === 'blast' ? (i % 2 ? PC.parchment2 : PC.goldLt) : tint;
    paperShape(g, pts, fill, { alpha: 0.95 * al, border: 1.4, shadow: true, shadowLen: 2, thickness: false });
    if (kind === 'push') line(g, xf(cx, cy, rot, 0, -h), xf(cx, cy, rot, 0, h * 0.7), 0.6, PC.pageShade, 0.6 * al);
  }
}

/** 寶物房的書頁 (2026-12-26): a layered papercraft loose page with off-white border, folded corner and ruled lines, resting on a folded gold-edged cardstock mat. */
export function drawTreasurePage(g: G, x: number, y: number, now = 0): void {
  const bob = Math.sin(now / 420) * 1.2;
  groundShadow(g, x, y + 14, 34, 9, 0.3);
  // folded cardstock mat with a thin gold edge
  paperShape(g, [{ x: x - 14, y: y - 16 }, { x: x + 14, y: y - 16 }, { x: x + 14, y: y + 16 }, { x: x - 14, y: y + 16 }], PC.parchment2, { border: 1.6, shadow: false });
  strokePoly(g, [{ x: x - 12, y: y - 14 }, { x: x + 12, y: y - 14 }, { x: x + 12, y: y + 14 }, { x: x - 12, y: y + 14 }], 1.2, PC.gold, 0.9);
  const yy = y + bob;
  const f = 5;
  paperShape(g, [{ x: x - 9, y: yy - 12 }, { x: x + 9 - f, y: yy - 12 }, { x: x + 9, y: yy - 12 + f }, { x: x + 9, y: yy + 12 }, { x: x - 9, y: yy + 12 }], PC.parchment, { border: 1.8 });
  poly(g, [{ x: x + 9 - f, y: yy - 12 }, { x: x + 9, y: yy - 12 + f }, { x: x + 9 - f, y: yy - 12 + f }], PC.paper2, 1);
  line(g, { x: x + 9 - f, y: yy - 12 }, { x: x + 9 - f, y: yy - 12 + f }, 0.7, PC.pageShade, 1);
  line(g, { x: x + 9 - f, y: yy - 12 + f }, { x: x + 9, y: yy - 12 + f }, 0.7, PC.pageShade, 1);
  for (let i = 0; i < 4; i++) line(g, { x: x - 6, y: yy - 5 + i * 4.5 }, { x: x + 6, y: yy - 5 + i * 4.5 }, 1, PC.sepia, 0.75);
}

/** 2026-12-27: exit stairs as a layered papercraft stair block (was a flat dark square with lines, read as a black tile).
 *  Closed (boss alive): muted walnut steps under a folded paper seal. Open: warm lit steps with brass edges. */
export function drawExitStairs(g: G, x: number, y: number, open: boolean): void {
  groundShadow(g, x, y + 15, 40, 11, 0.32);
  const cream = PC.paper, side = open ? PC.walnutDk : 0x3b2d24, top = open ? PC.walnutLt : 0x5a4636;
  // base block thickness (front face)
  paperShape(g, [{ x: x - 17, y: y - 12 }, { x: x + 17, y: y - 12 }, { x: x + 17, y: y + 16 }, { x: x - 17, y: y + 16 }], cream, { border: 1.8 });
  // four steps descending toward the viewer, each a top face + a short riser
  for (let i = 0; i < 4; i++) {
    const y0 = y - 11 + i * 6.2, inset = 3 + (3 - i) * 1.2;
    poly(g, [{ x: x - 16 + inset, y: y0 }, { x: x + 16 - inset, y: y0 }, { x: x + 16 - inset, y: y0 + 4.2 }, { x: x - 16 + inset, y: y0 + 4.2 }], top, 1);
    poly(g, [{ x: x - 16 + inset, y: y0 + 4.2 }, { x: x + 16 - inset, y: y0 + 4.2 }, { x: x + 16 - inset, y: y0 + 6.0 }, { x: x - 16 + inset, y: y0 + 6.0 }], side, 1);
    g.lineStyle(1, open ? PC.goldLt : PC.pageShade, open ? 0.95 : 0.55).lineBetween(x - 16 + inset, y0 + 0.5, x + 16 - inset, y0 + 0.5);
  }
  // side rails
  poly(g, [{ x: x - 17, y: y - 14 }, { x: x - 13, y: y - 14 }, { x: x - 13, y: y + 15 }, { x: x - 17, y: y + 15 }], cream, 1);
  poly(g, [{ x: x + 13, y: y - 14 }, { x: x + 17, y: y - 14 }, { x: x + 17, y: y + 15 }, { x: x + 13, y: y + 15 }], PC.paper2, 1);
  if (open) {
    g.fillStyle(PC.goldLt, 0.22).fillEllipse(x, y + 2, 40, 30);
  } else {
    // folded paper seal across the steps while the guardian still stands
    paperShape(g, [{ x: x - 9, y: y - 4 }, { x: x + 9, y: y - 4 }, { x: x + 9, y: y + 8 }, { x: x - 9, y: y + 8 }], PC.parchment, { border: 1.4 });
    g.lineStyle(1.2, PC.sepia, 0.9).lineBetween(x - 5, y + 2, x + 5, y + 2);
    g.lineStyle(1.2, PC.sepia, 0.9).strokeCircle(x, y + 2, 3.2);
  }
}
