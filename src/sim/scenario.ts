/**
 * M2.10 deterministic test scenario + state fingerprint, shared by the browser (2D or null renderer, via __GAME_TEST__) and the
 * headless Node runner (scripts/playtest-m210.mjs). Same steps + same fingerprint everywhere = proof that outcomes do not depend
 * on presentation. Pure TypeScript, no Phaser.
 */
import type { GameSim } from './GameSim';

export interface ScenarioApi {
  sim: GameSim;
  setFloor(n: number): void;
  god(on: boolean): void;
  bot(on: boolean): void;
  gotoRoom(id: number): void;
  giveCard(id: string): void;
  simulate(maxMs: number, until: 'cleared' | 'dead' | 'won'): { elapsedMs: number; cleared: boolean };
}

const r3 = (n: number): number => Math.round(n * 1000) / 1000;

export function fingerprint(s: GameSim, steps0 = 0): unknown {
  return {
    steps: s.simSteps - steps0, p: [r3(s.px), r3(s.py), s.hp, s.state], room: s.roomId, floor: s.floor,
    run: [s.kills, s.damageTaken, s.hitsTaken, s.trapHits, s.statusDamage, s.statusApplied, s.enemyStatusApplied],
    st: [r3(s.stamina), s.denied, r3(s.exhaustedMs), r3(s.staminaSpent)], att: [s.swings, s.attackHits],
    en: s.enemies.map((e) => [e.type, r3(e.x), r3(e.y), r3(e.hp)]), cards: [...s.owned.entries()], items: s.bag.stacks().map((x) => [x.id, x.count]),
    pstat: s.pst.list.map((x) => [x.id, r3(x.left), x.stacks]),
  };
}

/** Every primitive field of the sim (debugging divergence between hosts). */
export function simDump(s: GameSim, all = false): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  if (all) {
    const ser = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) => (x instanceof Set ? [...x] : x instanceof Map ? [...x.entries()] : typeof x === 'function' ? 'fn' : x)));
    for (const [k, v] of Object.entries(s)) if (!['bus', 'tuning', 'layout', 'flow', 'grid', 'template'].includes(k)) { try { o[k] = JSON.stringify(ser(v)); } catch { o[k] = '?'; } }
    return o;
  }
  for (const [k, v] of Object.entries(s)) if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') o[k] = v; else if (v && typeof v === 'object' && 'x' in v && 'y' in v && Object.keys(v).length <= 3) o[k] = JSON.stringify(v);
  return o;
}

/** God-mode bot through floors 1..floors (3 combat rooms + exit each), then a mortal bot run of 3 rooms on floor 2. */
export function runScenario(api: ScenarioApi, floors = 3): unknown[] {
  const s = api.sim, log: unknown[] = [];
  s.restart();   // a defined start: the browser may have run a few real-time frames in the start room before the test froze the loop
  const steps0 = s.simSteps;
  const cards = ['sharp_edge', 'speed_read', 'ember_footnote', 'thorn_bookmark', 'ink_soak', 'chain_cite', 'paper_cut', 'double_binding'];
  for (let floor = 1; floor <= floors; floor++) {
    api.setFloor(floor);
    if (floor > 1) api.giveCard(cards[(floor * 3) % cards.length]);
    api.god(true); api.bot(true);
    const rooms = [...s.layout.rooms.filter((r) => r.type === 'combat').slice(0, 3), ...s.layout.rooms.filter((r) => r.type === 'exit')];
    for (const r of rooms) {
      api.gotoRoom(r.id);
      const sim = api.simulate(90000, 'cleared');
      if (sim.cleared) api.simulate(1500, 'dead');
      log.push({ floor, room: r.id, sim, fp: fingerprint(s, steps0) });
    }
  }
  api.setFloor(2); api.god(false); api.bot(true);
  for (const r of s.layout.rooms.filter((q) => q.type === 'combat').slice(0, 3)) {
    api.gotoRoom(r.id);
    const sim = api.simulate(60000, 'cleared');
    log.push({ mortal: true, room: r.id, sim, fp: fingerprint(s, steps0) });
    if (s.dead) break;
  }
  return log;
}

/** The scenario API on a bare GameSim (no renderer at all). Mirrors the __GAME_TEST__ hooks of the same names. */
export function simApi(s: GameSim): ScenarioApi {
  return {
    sim: s,
    setFloor: (n) => { if (s.mode === 'dungeon') { s.closeChoiceUi(); s.resetPlayerTimers(); s.startFloor(Math.max(1, n)); } },
    god: (on) => { s.godMode = on; },
    bot: (on) => { s.botOn = on; if (!on) { s.botDir = { x: 0, y: 0 }; s.mouseDown = false; } },
    gotoRoom: (id) => { if (s.mode === 'dungeon' && s.layout.rooms[id]) s.enterRoom(id, s.anyDoorDir(id)); },
    giveCard: (id) => s.giveCard(id, false),
    simulate: (maxMs, until) => s.simulate(maxMs, until),
  };
}
