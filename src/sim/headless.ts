/**
 * M2.10 headless entry: build + run the simulation in Node with NO renderer (no Phaser, no DOM). Bundled on the fly by
 * scripts/playtest-m210.mjs (vite SSR build). Also the starting point for a server-side sim, a bot trainer or a 3D client.
 */
import type { Tuning, WeaponId } from '../tuning';
import { GameSim } from './GameSim';
import { runScenario, simApi } from './scenario';

export function createSim(tuning: Tuning, o: { seed: number; weapon?: WeaponId; floors?: number }): GameSim {
  const s = new GameSim(tuning);
  s.mode = 'dungeon';
  s.urlSeed = o.seed;
  if (o.weapon) s.urlWeapon = o.weapon;
  s.codex = new Set();
  s.runFloors = o.floors ?? tuning.run.floors;
  const events: Record<string, number> = {};
  s.bus.on((e) => { events[e.type] = (events[e.type] ?? 0) + 1; });
  s.restart();
  return s;
}

export function headlessScenario(tuning: Tuning, seed: number, weapon: WeaponId, floors = 3): { log: unknown[]; events: Record<string, number> } {
  const s = createSim(tuning, { seed, weapon });
  const log = runScenario(simApi(s), floors);
  return { log, events: { ...s.bus.counts } as Record<string, number> };
}

export { GameSim };
export { simDump, simApi } from './scenario';
