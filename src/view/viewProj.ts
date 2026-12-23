
/**
 * M3 true 3/4 view (user 2026-12-23): the room floor is a tilted ground plane, not a flat 1:1 top-down rectangle.
 * View only: the sim keeps its 800x480 room coordinates, collision and balance unchanged.
 *
 *   screen y  = TOP + y * KY                      (vertical foreshortening of the floor)
 *   screen x  = 400 + (x - 400) * s(y)            (subtle perspective: the back of the room is slightly narrower)
 *   s(y)      = S_BACK + (S_FRONT - S_BACK) * y / 480
 *
 * Ground elements are drawn in sim coordinates and warped by this projection (a subdivided mesh); upright things
 * (characters, set pieces, pickups, labels) stand on the projected floor point of their feet.
 * The inverse is exact (sy -> y is linear, then s(y) is known), so mouse aiming / clicking map back to sim coordinates.
 */
export const ROOM_W = 800, ROOM_H = 480;
/** screen y of the floor's back edge (room y = 0); the band above it is the tall back bookshelf wall */
export const TOP = 70;
/** vertical foreshortening of the floor */
export const KY = 0.83;
/** screen y of the floor's front edge (room y = 480) */
export const BOTTOM = TOP + ROOM_H * KY;
export const S_BACK = 0.9, S_FRONT = 1.0;

export interface Pt { x: number; y: number }

export const scaleAt = (y: number): number => S_BACK + (S_FRONT - S_BACK) * (y / ROOM_H);
export function projX(x: number, y: number): number { return ROOM_W / 2 + (x - ROOM_W / 2) * scaleAt(y); }
export function projY(y: number): number { return TOP + y * KY; }
export function proj(x: number, y: number): Pt { return { x: projX(x, y), y: projY(y) }; }

/** exact inverse of proj (extrapolates outside the room, e.g. the HUD strip or the back wall band) */
export function unproj(sx: number, sy: number): Pt {
  const y = (sy - TOP) / KY;
  return { x: ROOM_W / 2 + (sx - ROOM_W / 2) / scaleAt(y), y };
}

/** upright placement: a point drawn at sim (x, y) that belongs to an object standing at ground ay */
export function upright(x: number, y: number, ay: number): Pt {
  const s = scaleAt(ay);
  return { x: ROOM_W / 2 + (x - ROOM_W / 2) * s, y: projY(ay) + (y - ay) };
}

type G = Phaser.GameObjects.Graphics;
const METHODS = ['fillRect', 'fillRoundedRect', 'strokeRoundedRect', 'fillCircle', 'strokeCircle', 'fillEllipse', 'strokeEllipse', 'fillTriangle', 'strokeTriangle',
  'lineBetween', 'strokeRect', 'lineTo', 'moveTo', 'arc', 'fillPoints', 'strokePoints', 'beginPath', 'closePath', 'strokePath', 'fillPath'] as const;

/**
 * Wraps a Graphics drawn in sim coordinates so every point lands in projected 3/4 space.
 *  - ground: every vertex goes through proj(); circles / arcs are sampled as polygons and projected, so a circle on the
 *    floor becomes the correct foreshortened ellipse and telegraphs keep matching their hitboxes.
 *  - upright: shapes belong to an object standing at ground ay (set with at(ay)); horizontal offsets scale with depth,
 *    vertical offsets stay 1:1 so the object stands upright.
 */
export class ProjGfx {
  ay: number | null = null;
  private wrapped = false;
  pathStarted = false;
  constructor(readonly g: G, readonly mode: 'ground' | 'upright') {}

  /** upright mode: the ground y of the object about to be drawn */
  at(ay: number): G { this.ay = ay; this.wrap(); return this.g; }
  ground(): G { this.wrap(); return this.g; }

  private map(x: number, y: number): Pt {
    if (this.mode === 'ground' || this.ay === null) return proj(x, y);
    return upright(x, y, this.ay);
  }
  private hs(): number { return this.mode === 'upright' && this.ay !== null ? scaleAt(this.ay) : 1; }

  wrap(): void {
    if (this.wrapped) return;
    this.wrapped = true;
    const g = this.g as unknown as Record<string, (...a: never[]) => unknown>;
    const self = this;
    const P = (x: number, y: number) => self.map(x, y);
    const poly = (pts: Array<{ x: number; y: number }>) => pts.map((p) => P(p.x, p.y));
    const o: Record<string, (...a: unknown[]) => unknown> = {};
    for (const m of METHODS) o[m] = (g[m] as unknown as (...a: unknown[]) => unknown).bind(this.g);
    const gg = g as unknown as Record<string, unknown>;
    const ellipsePoly = (cx: number, cy: number, w: number, h: number) => {
      const n = Math.max(16, Math.min(72, Math.ceil(Math.max(w, h) * 0.6)));
      const out: Pt[] = [];
      for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; out.push({ x: cx + Math.cos(a) * w / 2, y: cy + Math.sin(a) * h / 2 }); }
      return out;
    };
    gg.fillRect = (x: number, y: number, w: number, h: number) => o.fillPoints([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], true);
    gg.strokeRect = (x: number, y: number, w: number, h: number) => o.strokePoints([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], true);
    gg.fillRoundedRect = (x: number, y: number, w: number, h: number, r?: number | object) => o.fillPoints(roundRectPts(x, y, w, h, typeof r === 'number' ? r : 0), true);
    gg.strokeRoundedRect = (x: number, y: number, w: number, h: number, r?: number | object) => o.strokePoints(roundRectPts(x, y, w, h, typeof r === 'number' ? r : 0), true);
    gg.fillTriangle = (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => o.fillPoints([{ x: x1, y: y1 }, { x: x2, y: y2 }, { x: x3, y: y3 }], true);
    gg.strokeTriangle = (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => o.strokePoints([{ x: x1, y: y1 }, { x: x2, y: y2 }, { x: x3, y: y3 }], true);
    // original lineBetween calls this.moveTo/lineTo, which are wrapped: draw with the originals to project exactly once
    gg.lineBetween = (x1: number, y1: number, x2: number, y2: number) => { const a = P(x1, y1), b = P(x2, y2); o.beginPath(); o.moveTo(a.x, a.y); o.lineTo(b.x, b.y); o.strokePath(); return self.g; };
    gg.fillPoints = (pts: Array<{ x: number; y: number }>, close?: boolean) => o.fillPoints(pts, close);
    gg.strokePoints = (pts: Array<{ x: number; y: number }>, close?: boolean) => o.strokePoints(pts, close);
    const ell = (cx: number, cy: number, w: number, h: number, stroke: boolean) => {
      if (self.mode === 'upright' && self.ay !== null) {
        const c = P(cx, cy), s = self.hs();
        return stroke ? o.strokeEllipse(c.x, c.y, w * s, h) : o.fillEllipse(c.x, c.y, w * s, h);
      }
      const pts = ellipsePoly(cx, cy, w, h);   // original fill/strokePoints go through the wrapped moveTo / lineTo
      return stroke ? o.strokePoints(pts, true) : o.fillPoints(pts, true);
    };
    gg.fillCircle = (x: number, y: number, r: number) => ell(x, y, r * 2, r * 2, false);
    gg.strokeCircle = (x: number, y: number, r: number) => ell(x, y, r * 2, r * 2, true);
    gg.fillEllipse = (x: number, y: number, w: number, h: number) => ell(x, y, w, h, false);
    gg.strokeEllipse = (x: number, y: number, w: number, h: number) => ell(x, y, w, h, true);
    gg.moveTo = (x: number, y: number) => { self.pathStarted = true; const p = P(x, y); o.moveTo(p.x, p.y); return self.g; };
    gg.lineTo = (x: number, y: number) => { const p = P(x, y); o.lineTo(p.x, p.y); return self.g; };
    gg.closePath = () => { o.closePath(); return self.g; };
    gg.strokePath = () => { o.strokePath(); return self.g; };
    gg.fillPath = () => { o.fillPath(); return self.g; };
    gg.beginPath = () => { self.pathStarted = false; o.beginPath(); return self.g; };
    gg.arc = (x: number, y: number, r: number, a0: number, a1: number, ccw?: boolean) => {
      let e = a1;
      if (ccw && e > a0) e -= Math.PI * 2;
      if (!ccw && e < a0) e += Math.PI * 2;
      const n = Math.max(8, Math.min(64, Math.ceil(Math.abs(e - a0) * Math.max(6, r * 0.25))));
      for (let i = 0; i <= n; i++) {
        const a = a0 + (e - a0) * (i / n);
        const p = P(x + Math.cos(a) * r, y + Math.sin(a) * r);
        if (i === 0 && !self.pathStarted) o.moveTo(p.x, p.y); else o.lineTo(p.x, p.y);
        self.pathStarted = true;
      }
      return self.g;
    };
  }
}

function roundRectPts(x: number, y: number, w: number, h: number, r: number): Pt[] {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  if (rr === 0) return [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  const out: Pt[] = [], n = 4;
  const corner = (cx: number, cy: number, a0: number) => { for (let i = 0; i <= n; i++) { const a = a0 + (Math.PI / 2) * (i / n); out.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr }); } };
  corner(x + w - rr, y + rr, -Math.PI / 2);
  corner(x + w - rr, y + h - rr, 0);
  corner(x + rr, y + h - rr, Math.PI / 2);
  corner(x + rr, y + rr, Math.PI);
  return out;
}
