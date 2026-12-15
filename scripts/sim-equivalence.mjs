// Sim equivalence fingerprint for 萬卷迷城 (M2.10). Freezes the real-time game loop (requestAnimationFrame is parked once the game is
// ready), seeds Math.random, and drives ONLY the fixed-step simulate() test hook through a scripted route: for each weapon x seed it
// plays floors 1-5 (god-mode bot, 3 combat rooms + the exit room per floor, a fixed card list), then a mortal bot run on floor 2.
// Every room records a fingerprint of the simulation state. Because nothing depends on wall-clock time, two builds with the same
// game logic must produce byte-identical JSON - this is how M2.10 proves the render refactor changed no outcomes.
//   node scripts/sim-equivalence.mjs [--dist=dist] [--out=file.json] [--compare=baseline.json] [--qs=render=null] [--seeds=2]
import { chromium } from 'playwright';
import { preview } from 'vite';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const opt = (k, d) => process.argv.find((x) => x.startsWith(`--${k}=`))?.split('=').slice(1).join('=') ?? d;
const DIST = opt('dist', 'dist'), OUT = opt('out', ''), CMP = opt('compare', ''), QS = opt('qs', ''), SEEDS = Number(opt('seeds', 2));
const PORT = Number(opt('port', 4230));
const WEAPONS = opt('weapons', 'quill,tome,pen,whip,scissors,staff,boomerang').split(',');
const server = await preview({ build: { outDir: DIST }, preview: { port: PORT, strictPort: false, open: false } });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
const out = {};
try {
  for (const weapon of WEAPONS) for (let seed = 1; seed <= SEEDS; seed++) {
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 600 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`${weapon}/${seed}: ${e.message}`));
    await page.addInitScript((s) => {
      let a = s >>> 0;
      Math.random = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      const raf = window.requestAnimationFrame.bind(window);
      window.requestAnimationFrame = (cb) => (window.__FREEZE__ ? 0 : raf(cb));
      try { localStorage.clear(); } catch { /* */ }
    }, 1234 + seed);
    await page.goto(`${base}?seed=${seed}&weapon=${weapon}${QS ? '&' + QS : ''}`);
    await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 30000 });
    await page.evaluate(() => { window.__FREEZE__ = true; });
    await new Promise((r) => setTimeout(r, 150));          // let the last in-flight frame finish
    const res = await page.evaluate(() => {
      const g = window.__GAME_TEST__;
      const S = () => window.__GAME_STATE__;
      const r2 = (n) => Math.round(n * 1000) / 1000;
      const fp = () => {
        const s = S();
        return {
          steps: s.simSteps, p: [r2(s.player.x), r2(s.player.y), s.player.hp, s.player.state], room: s.dungeon.roomId, floor: s.dungeon.floor,
          run: { ...s.run, timeMs: undefined },   // timeMs also counts the few real frames before the freeze st: [r2(s.stamina.value), s.stamina.denied, r2(s.stamina.exhaustedMs), r2(s.stamina.spent)],
          att: [s.attack.swings, s.attack.hits], en: s.enemies.map((e) => [e.type, r2(e.x), r2(e.y), r2(e.hp)]),
          items: s.items.backpack, cards: s.cards.owned, drops: s.cards.drops.length, pstat: s.player.status.map((x) => [x.id, r2(x.leftMs), x.stacks]),
        };
      };
      const cards = ['sharp_edge', 'speed_read', 'ember_footnote', 'thorn_bookmark', 'ink_soak', 'chain_cite', 'paper_cut', 'double_binding'];
      const log = [];
      for (let floor = 1; floor <= 5; floor++) {
        g.setFloor(floor);
        if (floor > 1) g.giveCard(cards[(floor * 3) % cards.length]);
        g.god(true); g.bot(true);
        const all = S().dungeon.rooms;
        const rooms = [...all.filter((r) => r.type === 'combat').slice(0, 3), ...all.filter((r) => r.type === 'exit')];
        for (const r of rooms) {
          g.gotoRoom(r.id);
          const sim = g.simulate(90000, 'cleared');
          if (sim.cleared) g.simulate(1500, 'dead');
          log.push({ floor, room: r.id, sim, fp: fp() });
        }
      }
      // mortal run: no god mode, floor 2, until death or 4 rooms
      g.setFloor(2); g.god(false); g.bot(true);
      const all = S().dungeon.rooms.filter((r) => r.type === 'combat').slice(0, 4);
      for (const r of all) { g.gotoRoom(r.id); const sim = g.simulate(60000, 'cleared'); log.push({ mortal: true, room: r.id, sim, fp: fp() }); if (S().player.dead) break; }
      return log;
    });
    out[`${weapon}/${seed}`] = res;
    await ctx.close();
  }
} finally { await browser.close(); server.httpServer.close(); }
const json = JSON.stringify(out);
const hash = createHash('sha256').update(json).digest('hex').slice(0, 16);
const rooms = Object.values(out).reduce((a, v) => a + v.length, 0);
console.log(`fingerprint ${hash}  (${Object.keys(out).length} runs, ${rooms} rooms, ${errors.length} page errors)`);
for (const e of errors.slice(0, 5)) console.log('  error:', e);
if (OUT) writeFileSync(OUT, JSON.stringify(out, null, 1));
let ok = errors.length === 0;
if (CMP) {
  const ref = JSON.parse(readFileSync(CMP, 'utf8'));
  const refHash = createHash('sha256').update(JSON.stringify(ref)).digest('hex').slice(0, 16);
  const same = refHash === hash;
  console.log(`${same ? 'PASS' : 'FAIL'}  identical to ${CMP} (${refHash})`);
  if (!same) for (const k of Object.keys(ref)) { const a = JSON.stringify(ref[k]), b = JSON.stringify(out[k]); if (a !== b) { const i = [...a].findIndex((c, j) => c !== b?.[j]); console.log(`  first diff in ${k} at char ${i}: ref …${a.slice(Math.max(0, i - 80), i + 80)}\n  new …${b?.slice(Math.max(0, i - 80), i + 80)}`); break; } }
  ok = ok && same;
}
process.exit(ok ? 0 : 1);
