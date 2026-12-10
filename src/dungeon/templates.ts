import roomsDoc from '../data/rooms.json';

export type RoomType = 'start' | 'combat' | 'treasure' | 'exit' | 'test';
export type Dir = 'n' | 'e' | 's' | 'w';
export const DIRS: Dir[] = ['n', 'e', 's', 'w'];
export const DIR_VEC: Record<Dir, { x: number; y: number }> = { n: { x: 0, y: -1 }, e: { x: 1, y: 0 }, s: { x: 0, y: 1 }, w: { x: -1, y: 0 } };
export const OPPOSITE: Record<Dir, Dir> = { n: 's', s: 'n', e: 'w', w: 'e' };

export interface Template {
  id: string;
  type: RoomType;
  weight: number;
  rows: string[];
  note?: string;
}

export const TILE = roomsDoc.tileSize;
export const COLS = roomsDoc.cols;
export const ROWS = roomsDoc.rows;
export const TEMPLATES: Template[] = roomsDoc.templates as Template[];

/** Tiles that become floor when a door on that side is open. */
export function doorCells(dir: Dir): Array<{ c: number; r: number }> {
  const mid = { c: Math.floor(COLS / 2), r: Math.floor(ROWS / 2) };
  const cells: Array<{ c: number; r: number }> = [];
  for (let k = -1; k <= 1; k++) {
    if (dir === 'n') cells.push({ c: mid.c + k, r: 0 });
    if (dir === 's') cells.push({ c: mid.c + k, r: ROWS - 1 });
    if (dir === 'w') cells.push({ c: 0, r: mid.r + k });
    if (dir === 'e') cells.push({ c: COLS - 1, r: mid.r + k });
  }
  return cells;
}

/** Interior tile just inside a door, where the player appears after walking through it. */
export function entryTile(dir: Dir): { c: number; r: number } {
  const mid = { c: Math.floor(COLS / 2), r: Math.floor(ROWS / 2) };
  if (dir === 'n') return { c: mid.c, r: 1 };
  if (dir === 's') return { c: mid.c, r: ROWS - 2 };
  if (dir === 'w') return { c: 1, r: mid.r };
  return { c: COLS - 2, r: mid.r };
}

export interface Marker { ch: string; c: number; r: number }

export function markers(t: Template): Marker[] {
  const out: Marker[] = [];
  t.rows.forEach((row, r) => [...row].forEach((ch, c) => { if (ch !== '#' && ch !== '.') out.push({ ch, c, r }); }));
  return out;
}

/**
 * Template sanity check ("no dead/stuck spots"): exact size, closed border, door approaches clear,
 * and every non-wall tile reachable from every door (4-neighbour flood fill).
 */
export function validateTemplate(t: Template): string[] {
  const errs: string[] = [];
  if (t.rows.length !== ROWS) errs.push(`rows=${t.rows.length}`);
  t.rows.forEach((row, r) => { if (row.length !== COLS) errs.push(`row ${r} len=${row.length}`); });
  if (errs.length) return errs;
  const wall = (c: number, r: number) => t.rows[r][c] === '#';
  for (let c = 0; c < COLS; c++) if (!wall(c, 0) || !wall(c, ROWS - 1)) errs.push(`border open at col ${c}`);
  for (let r = 0; r < ROWS; r++) if (!wall(0, r) || !wall(COLS - 1, r)) errs.push(`border open at row ${r}`);
  for (const d of DIRS) {
    for (const cell of doorCells(d)) {
      const inC = cell.c - DIR_VEC[d].x, inR = cell.r - DIR_VEC[d].y;
      if (wall(inC, inR)) errs.push(`door ${d} approach blocked at ${inC},${inR}`);
    }
  }
  const start = entryTile('w');
  const seen = new Set<string>([`${start.c},${start.r}`]);
  const q = [start];
  while (q.length) {
    const p = q.shift()!;
    for (const v of Object.values(DIR_VEC)) {
      const c = p.c + v.x, r = p.r + v.y;
      if (c < 0 || r < 0 || c >= COLS || r >= ROWS || wall(c, r) || seen.has(`${c},${r}`)) continue;
      seen.add(`${c},${r}`); q.push({ c, r });
    }
  }
  for (let r = 1; r < ROWS - 1; r++) for (let c = 1; c < COLS - 1; c++) if (!wall(c, r) && !seen.has(`${c},${r}`)) errs.push(`unreachable tile ${c},${r} ('${t.rows[r][c]}')`);
  for (const d of DIRS) { const e = entryTile(d); if (!seen.has(`${e.c},${e.r}`)) errs.push(`door ${d} entry unreachable`); }
  const ms = markers(t);
  if (t.type === 'treasure' && !ms.some((m) => m.ch === 'T')) errs.push('treasure room without T');
  if (t.type === 'exit' && !ms.some((m) => m.ch === 'X')) errs.push('exit room without X');
  if (t.type === 'start' && ms.some((m) => 'crh'.includes(m.ch))) errs.push('start room has enemies');
  return errs;
}

export const templateById = (id: string): Template | undefined => TEMPLATES.find((t) => t.id === id);
