import { hashString, mulberry32, pick, randInt, type Rng } from './rng';
import { DIRS, DIR_VEC, OPPOSITE, TEMPLATES, type Dir, type RoomType, type Template } from './templates';

export interface RoomNode {
  id: number;
  gx: number;          // grid position on the floor map (minimap)
  gy: number;
  type: RoomType;
  templateId: string;
  doors: Record<Dir, number>; // neighbour room id, or -1
  depth: number;       // BFS distance from start
}

export interface FloorLayout {
  seed: number;
  floor: number;
  floorSeed: number;
  rooms: RoomNode[];
  startId: number;
  exitId: number;
  treasureIds: number[];
}

export const floorSeedOf = (seed: number, floor: number): number => hashString(`${seed >>> 0}:floor:${floor}`);

const key = (x: number, y: number) => `${x},${y}`;

function weightedTemplate(rng: Rng, type: RoomType): Template {
  const pool = TEMPLATES.filter((t) => t.type === type);
  const total = pool.reduce((a, t) => a + t.weight, 0);
  let x = rng() * total;
  for (const t of pool) { x -= t.weight; if (x <= 0) return t; }
  return pool[pool.length - 1];
}

/**
 * Floor generation, in plain terms:
 * 1. Start with one room in the middle of a 9x9 grid.
 * 2. Repeatedly pick a random existing room and grow a new room next to it, as long as the new
 *    cell touches only that one room (keeps the map branchy, like Isaac). Every new room is
 *    attached to an existing one, so the floor is always one connected tree.
 * 3. The dead end farthest from the start becomes the exit room; another dead end becomes the
 *    treasure room; everything else is a combat room.
 * 4. A few extra doors are added between neighbouring combat rooms to make small loops.
 * 5. Each room gets a hand-made template of its type. All randomness comes from the floor seed.
 */
export function generateFloor(seed: number, floor: number): FloorLayout {
  const floorSeed = floorSeedOf(seed, floor);
  const rng = mulberry32(floorSeed);
  const target = Math.min(12, randInt(rng, 8, 10) + Math.min(floor - 1, 2));
  const R = 4; // grid radius -> 9x9

  type Cell = { id: number; x: number; y: number };
  const cells: Cell[] = [{ id: 0, x: 0, y: 0 }];
  const at = new Map<string, number>([[key(0, 0), 0]]);
  const edges = new Set<string>();
  const ek = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const occupiedNeighbours = (x: number, y: number) => DIRS.filter((d) => at.has(key(x + DIR_VEC[d].x, y + DIR_VEC[d].y))).length;

  for (let pass = 0; pass < 2 && cells.length < target; pass++) {
    for (let tries = 0; tries < 2000 && cells.length < target; tries++) {
      const from = pick(rng, cells);
      const d = pick(rng, DIRS);
      const nx = from.x + DIR_VEC[d].x, ny = from.y + DIR_VEC[d].y;
      if (Math.abs(nx) > R || Math.abs(ny) > R || at.has(key(nx, ny))) continue;
      if (pass === 0 && occupiedNeighbours(nx, ny) > 1) continue; // pass 1 relaxes this if we got stuck
      const id = cells.length;
      cells.push({ id, x: nx, y: ny });
      at.set(key(nx, ny), id);
      edges.add(ek(from.id, id));
    }
  }

  const adj = (id: number) => cells.filter((c) => edges.has(ek(id, c.id))).map((c) => c.id);
  const bfs = (): number[] => {
    const dist = cells.map(() => -1);
    dist[0] = 0;
    const q = [0];
    while (q.length) { const u = q.shift()!; for (const v of adj(u)) if (dist[v] < 0) { dist[v] = dist[u] + 1; q.push(v); } }
    return dist;
  };
  let dist = bfs();
  const deadEnds = cells.filter((c) => c.id !== 0 && adj(c.id).length === 1).map((c) => c.id);
  const exitId = [...deadEnds].sort((a, b) => dist[b] - dist[a] || a - b)[0] ?? cells.length - 1;
  const others = deadEnds.filter((id) => id !== exitId);
  const treasureIds: number[] = [];
  if (others.length) treasureIds.push(pick(rng, others));
  else treasureIds.push(pick(rng, cells.filter((c) => c.id !== 0 && c.id !== exitId)).id);
  if (cells.length >= 11 && others.length >= 3 && rng() < 0.5) {
    const rest = others.filter((id) => !treasureIds.includes(id));
    treasureIds.push(pick(rng, rest));
  }

  // small loops between neighbouring combat rooms (never touching start/exit/treasure)
  const special = new Set([0, exitId, ...treasureIds]);
  for (const c of cells) {
    if (special.has(c.id)) continue;
    for (const d of ['e', 's'] as Dir[]) {
      const n = at.get(key(c.x + DIR_VEC[d].x, c.y + DIR_VEC[d].y));
      if (n === undefined || special.has(n) || edges.has(ek(c.id, n))) continue;
      if (rng() < 0.2) edges.add(ek(c.id, n));
    }
  }
  dist = bfs();

  const minX = Math.min(...cells.map((c) => c.x)), minY = Math.min(...cells.map((c) => c.y));
  const rooms: RoomNode[] = cells.map((c) => {
    const type: RoomType = c.id === 0 ? 'start' : c.id === exitId ? 'exit' : treasureIds.includes(c.id) ? 'treasure' : 'combat';
    const doors = { n: -1, e: -1, s: -1, w: -1 } as Record<Dir, number>;
    for (const d of DIRS) {
      const n = at.get(key(c.x + DIR_VEC[d].x, c.y + DIR_VEC[d].y));
      if (n !== undefined && edges.has(ek(c.id, n))) doors[d] = n;
    }
    return { id: c.id, gx: c.x - minX, gy: c.y - minY, type, templateId: weightedTemplate(rng, type).id, doors, depth: dist[c.id] };
  });
  return { seed: seed >>> 0, floor, floorSeed, rooms, startId: 0, exitId, treasureIds };
}

/** Structural checks used by the tests (and handy in dev): connectivity, door symmetry, room roles. */
export function checkLayout(l: FloorLayout): string[] {
  const errs: string[] = [];
  const n = l.rooms.length;
  if (n < 8 || n > 12) errs.push(`room count ${n}`);
  const seen = new Set([l.startId]);
  const q = [l.startId];
  while (q.length) {
    const u = l.rooms[q.shift()!];
    for (const d of DIRS) {
      const v = u.doors[d];
      if (v < 0) continue;
      const o = l.rooms[v];
      if (!o) { errs.push(`room ${u.id} door ${d} -> missing ${v}`); continue; }
      if (o.doors[OPPOSITE[d]] !== u.id) errs.push(`door ${u.id}.${d} not mirrored`);
      if (o.gx !== u.gx + DIR_VEC[d].x || o.gy !== u.gy + DIR_VEC[d].y) errs.push(`door ${u.id}.${d} not adjacent`);
      if (!seen.has(v)) { seen.add(v); q.push(v); }
    }
  }
  if (seen.size !== n) errs.push(`unreachable rooms: ${n - seen.size}`);
  const cnt = (t: RoomType) => l.rooms.filter((r) => r.type === t).length;
  if (cnt('start') !== 1) errs.push('start count');
  if (cnt('exit') !== 1) errs.push('exit count');
  if (cnt('treasure') < 1) errs.push('no treasure room');
  if (l.exitId === l.startId) errs.push('exit == start');
  const pos = new Set(l.rooms.map((r) => `${r.gx},${r.gy}`));
  if (pos.size !== n) errs.push('overlapping rooms');
  for (const r of l.rooms) {
    const t = TEMPLATES.find((x) => x.id === r.templateId);
    if (!t || t.type !== r.type) errs.push(`room ${r.id} bad template ${r.templateId}`);
  }
  return errs;
}
