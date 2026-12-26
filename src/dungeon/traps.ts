/**
 * 陷阱 (floor traps): seeded, per-room placement with validation. Pure functions (no Phaser) so the tests can run them over hundreds of seeds.
 * Rules: traps only on plain floor tiles of combat rooms, never within 2 tiles of any door entry or the room centre (the fallback
 * spawn), never next to a marker (enemy spawn / treasure / stairs / sign), spaced apart, and the walkable area must stay connected
 * with every trap tile treated as blocked (so there is always a trap-free route between all doors).
 */
import { hashString, mulberry32, type Rng } from './rng';
import { COLS, DIRS, ROWS, entryTile, type Template } from './templates';
import type { TrapFloorTuning, TrapKind, TrapTuning } from '../tuning';

export const TRAP_KINDS: TrapKind[] = ['blade', 'pool', 'vent', 'plate'];
export interface TrapSpec {
  kind: TrapKind; c: number; r: number;
  toxic?: boolean;                                       // pool: poison instead of slow
  shooter?: { c: number; r: number; dir: 'e' | 'w' };    // plate: the wall tile that fires, and the direction it fires in
  offset: number;                                        // ms added to the first idle phase so traps in one room don't tick in sync
  size?: number;                                         // trap side in tiles; every floor trap is 2 (2x2 = 4 tiles, user 2026-12-26), (c, r) = its top-left tile
}

const key = (c: number, r: number) => `${c},${r}`;
const cheb = (a: { c: number; r: number }, b: { c: number; r: number }) => Math.max(Math.abs(a.c - b.c), Math.abs(a.r - b.r));
/** Side of every floor trap in tiles (2026-12-26: all traps are 2x2 = 4 tiles, like the floor 1 shallow ink pool). */
export const TRAP_TILES = 2;

/** Every tile a trap occupies (the size x size block from its top-left tile (c, r)). */
export function trapTiles(s: { c: number; r: number; size?: number }): Array<{ c: number; r: number }> {
  const n = s.size ?? 1, out: Array<{ c: number; r: number }> = [];
  for (let dr = 0; dr < n; dr++) for (let dc = 0; dc < n; dc++) out.push({ c: s.c + dc, r: s.r + dr });
  return out;
}

const PLATE_ROW_OK = (r: number) => (r >= 1 && r <= 4) || (r >= 10 && r <= 13);   // keeps shooters away from the door rows (6-8)

/** Tiles where no trap may ever be: around every door entry (open or not), the room centre, and around every marker. */
export function forbiddenTiles(t: Template): Set<string> {
  const f = new Set<string>();
  const ban = (c0: number, r0: number, rad: number) => { for (let r = r0 - rad; r <= r0 + rad; r++) for (let c = c0 - rad; c <= c0 + rad; c++) f.add(key(c, r)); };
  for (const d of DIRS) { const e = entryTile(d); ban(e.c, e.r, 2); }
  ban(Math.floor(COLS / 2), Math.floor(ROWS / 2), 2);
  t.rows.forEach((row, r) => [...row].forEach((ch, c) => { if (ch !== '#' && ch !== '.') ban(c, r, 1); }));
  return f;
}

/** Floor connectivity with `blocked` tiles removed: every remaining walkable tile must still be reachable from the doors. */
export function stillConnected(t: Template, blocked: Set<string>): boolean {
  const walk = (c: number, r: number) => c > 0 && r > 0 && c < COLS - 1 && r < ROWS - 1 && t.rows[r][c] !== '#' && !blocked.has(key(c, r));
  const s0 = entryTile('w');
  if (!walk(s0.c, s0.r)) return false;
  const seen = new Set<string>([key(s0.c, s0.r)]);
  const q = [s0];
  while (q.length) {
    const p = q.shift()!;
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const c = p.c + dc, r = p.r + dr;
      if (!walk(c, r) || seen.has(key(c, r))) continue;
      seen.add(key(c, r)); q.push({ c, r });
    }
  }
  for (let r = 1; r < ROWS - 1; r++) for (let c = 1; c < COLS - 1; c++) if (walk(c, r) && !seen.has(key(c, r))) return false;
  for (const d of DIRS) { const e = entryTile(d); if (!seen.has(key(e.c, e.r))) return false; }
  return true;
}

/** M3 themed traps (docs/REDESIGN-M3.md section 5): every floor dresses its trap mechanics in its own theme. The mechanics,
 *  timings and red telegraphs are exactly the M2.7 ones (blade / pool / vent / plate); only the name and the drawn skin change. */
export interface TrapSkin { key: string; name: string }
export const TRAP_SKINS: Record<number, Partial<Record<TrapKind, TrapSkin>>> = {
  1: { pool: { key: 'shallow-ink', name: '淺墨池' } },   // floor 1 stays gentle: only a harmless shallow (slowing, non-toxic) pool
  2: { blade: { key: 'press', name: '印刷壓印機' }, pool: { key: 'spilled-ink', name: '打翻的墨池' } },
  3: { vent: { key: 'shredder', name: '碎紙機出風口' }, plate: { key: 'paper-arrow', name: '紙箭壓力板' } },
  4: { blade: { key: 'wax-seal', name: '火漆印章地板' }, vent: { key: 'candle-jet', name: '燭火噴口' } },
  5: { blade: { key: 'gilt-blade', name: '鍍金刀刃' }, pool: { key: 'star-ink', name: '星圖墨池' } },
};
const BASE_NAME: Record<TrapKind, string> = { blade: '刀頁地刺', pool: '墨池', vent: '火墨噴口', plate: '壓力板' };
export function trapSkin(floor: number, kind: TrapKind): TrapSkin {
  const f = ((Math.max(1, floor) - 1) % 5) + 1;
  return TRAP_SKINS[f]?.[kind] ?? { key: kind, name: BASE_NAME[kind] };
}

export function floorCfg(tun: TrapTuning, floor: number): TrapFloorTuning {
  const keys = Object.keys(tun.floors).map(Number).sort((a, b) => a - b);
  const k = [...keys].reverse().find((n) => n <= floor) ?? keys[0];
  return tun.floors[String(k)];
}

function weighted(rng: Rng, w: Partial<Record<TrapKind, number>>): TrapKind | null {
  const items = TRAP_KINDS.filter((k) => (w[k] ?? 0) > 0);
  const total = items.reduce((a, k) => a + (w[k] ?? 0), 0);
  if (!total) return null;
  let x = rng() * total;
  for (const k of items) { x -= w[k] ?? 0; if (x < 0) return k; }
  return items[items.length - 1];
}

/** Where a plate's wall shooter sits, or null if that row/side has no clear straight lane from the shooter to the plate. */
function plateShooter(t: Template, c: number, r: number, dir: 'e' | 'w'): { c: number; r: number; dir: 'e' | 'w' } | null {
  if (!PLATE_ROW_OK(r)) return null;
  const sc = dir === 'w' ? 0 : COLS - 1;
  if (t.rows[r][sc] !== '#') return null;
  const step = dir === 'w' ? 1 : -1; // lane runs from the shooter toward the other side
  for (let x = sc + step; x !== c; x += step) if (t.rows[r][x] !== '.') return null;
  return { c: sc, r, dir: dir === 'w' ? 'e' : 'w' }; // dir = the way the arrow flies
}

/** Deterministic trap plan for one room (same seed + floor + room -> same traps). */
export function planTraps(seed: number, floor: number, roomId: number, t: Template, tun: TrapTuning): TrapSpec[] {
  const cfg = floorCfg(tun, floor);
  const rng = mulberry32(hashString(`${seed >>> 0}|${floor}|${roomId}|traps`));
  if (rng() >= cfg.chance) return [];
  const n = cfg.min + Math.floor(rng() * (cfg.max - cfg.min + 1));
  const banned = forbiddenTiles(t);
  const out: TrapSpec[] = [];
  const blocked = new Set<string>();
  for (let i = 0; i < n; i++) {
    const kind = weighted(rng, cfg.weights);
    if (!kind) break;
    // every trap is a 2x2 block (4 tiles): only where all 4 tiles are plain floor outside every exclusion zone, not overlapping
    // another trap (and spaced from it), and blocking the block leaves the room connected
    const size = TRAP_TILES;
    for (let tries = 0; tries < 80; tries++) {
      const c = 1 + Math.floor(rng() * (COLS - 1 - size)), r = 1 + Math.floor(rng() * (ROWS - 1 - size));
      const spec: TrapSpec = { kind, c, r, size, offset: Math.floor(rng() * 1200) };
      const cells = trapTiles(spec);
      if (cells.some((q) => t.rows[q.r][q.c] !== '.' || banned.has(key(q.c, q.r)))) continue;
      if (cells.some((q) => blocked.has(key(q.c, q.r)))) continue;
      if (out.some((o) => cheb(o, { c, r }) < tun.spacing)) continue;
      if (kind === 'pool') spec.toxic = floor === 1 ? false : rng() < (cfg.toxicPool ?? 0);
      if (kind === 'plate') {
        // the wall shooter sits on the block's top row; its lane must be clear up to the block
        const side: 'e' | 'w' = rng() < 0.5 ? 'w' : 'e';
        const sh = plateShooter(t, c, r, side) ?? plateShooter(t, c, r, side === 'w' ? 'e' : 'w');
        if (!sh) continue;
        spec.shooter = sh;
      }
      const nb = new Set(blocked); for (const q of cells) nb.add(key(q.c, q.r));
      if (!stillConnected(t, nb)) continue;
      for (const q of cells) blocked.add(key(q.c, q.r));
      out.push(spec);
      break;
    }
  }
  return out;
}

/** Independent re-check of a plan (used by the generator tests): every rule above, plus lane geometry for plates. */
export function validateTraps(t: Template, specs: TrapSpec[], tun: TrapTuning): string[] {
  const errs: string[] = [];
  const banned = forbiddenTiles(t);
  const blocked = new Set<string>();
  specs.forEach((s, i) => {
    const tag = `${s.kind}@${s.c},${s.r}`;
    const size = s.size ?? 1;
    if (size !== TRAP_TILES) errs.push(`${tag}: every floor trap must be 2x2 (4 tiles), got size ${size}`);
    if (s.c + size > COLS - 1 || s.r + size > ROWS - 1) errs.push(`${tag}: block sticks out of the room`);
    for (let j = 0; j < i; j++) if (trapTiles(specs[j]).some((a) => trapTiles(s).some((b) => a.c === b.c && a.r === b.r))) errs.push(`${tag}: overlaps ${specs[j].kind}@${specs[j].c},${specs[j].r}`);
    for (const q of trapTiles(s)) {
      if (t.rows[q.r]?.[q.c] !== '.') errs.push(`${tag}: tile ${q.c},${q.r} is not a plain floor tile`);
      if (banned.has(key(q.c, q.r))) errs.push(`${tag}: tile ${q.c},${q.r} is inside a door / spawn / marker exclusion zone`);
    }
    for (let j = 0; j < i; j++) if (cheb(specs[j], s) < tun.spacing) errs.push(`${tag}: too close to ${specs[j].kind}@${specs[j].c},${specs[j].r}`);
    if (s.kind === 'plate') {
      if (!s.shooter) errs.push(`${tag}: plate without shooter`);
      else {
        const sh = s.shooter;
        if (t.rows[sh.r]?.[sh.c] !== '#' || (sh.c !== 0 && sh.c !== COLS - 1)) errs.push(`${tag}: shooter is not on a border wall tile`);
        if (!PLATE_ROW_OK(sh.r) || sh.r !== s.r) errs.push(`${tag}: shooter row not allowed / not the plate's row`);
        const step = sh.dir === 'e' ? 1 : -1;
        for (let x = sh.c + step; x !== s.c; x += step) if (t.rows[s.r][x] !== '.') { errs.push(`${tag}: lane blocked at col ${x}`); break; }
      }
    }
    for (const q of trapTiles(s)) blocked.add(key(q.c, q.r));
  });
  if (!stillConnected(t, blocked)) errs.push('traps disconnect the room (no trap-free route between all doors / floor tiles)');
  return errs;
}
