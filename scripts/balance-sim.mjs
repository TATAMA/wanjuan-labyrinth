// Headless balance sim for 萬卷迷城: an auto-fighting bot (220ms reaction dodges, no secondary attacks, no card choices) clears rooms
// in god mode so we can measure time-to-clear and damage taken per floor. Numbers are a *sanity check*, not a difficulty promise:
// the bot dodges worse than a good player but never uses the secondary attack. M2.7: it also steps around floor traps / telegraphs and
// drinks 解毒書籤 when a DoT is eating its last HP; the table has trap + status columns.
//   node scripts/balance-sim.mjs [--seeds=6] [--cards=2]   (cards = page cards owned per floor already cleared)
import { chromium } from 'playwright';
import { preview } from 'vite';
import { writeFileSync, mkdirSync } from 'node:fs';

const arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(`--${k}=`)); return a ? Number(a.split('=')[1]) : d; };
const SEEDS = arg('seeds', 6), CPF = arg('cards', 2), BLIND = arg('blind', 0) === 1;   // blind=1: the bot ignores traps (an upper bound for careless play)
const WSEL = process.argv.find((x) => x.startsWith('--weapons='))?.split('=')[1].split(',');
// M2.10: --det=1 freezes the real-time loop and seeds Math.random, so the table is reproducible (used to prove the render refactor changed
// nothing); --dist=<dir> serves another build; --out=<prefix> writes <prefix>.md/.json instead of playtest-output/balance-sim*.
const SIMRNG = process.argv.find((x) => x.startsWith('--simrng='))?.slice(9);   // legacy = pre-M2.10 Math.random crit rolls
const DET = arg('det', 0) === 1, DIST = process.argv.find((x) => x.startsWith('--dist='))?.slice(7), OUTP = process.argv.find((x) => x.startsWith('--out='))?.slice(6);
const server = await preview({ ...(DIST ? { build: { outDir: DIST } } : {}), preview: { port: Number(process.env.BAL_PORT || 4197), open: false } });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const page = await (await browser.newContext({ viewport: { width: 1000, height: 600 } })).newPage();
if (DET) {
  await page.addInitScript(() => {
    let a = 99;
    Math.random = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => (window.__FREEZE__ ? 0 : raf(cb));
  });
}
const base = server.resolvedUrls.local[0];
const POOL = ['sharp_edge', 'speed_read', 'hard_spine', 'light_paper', 'ink_soak', 'paper_cut', 'thorn_bookmark', 'ember_footnote', 'double_binding', 'dust_jacket', 'piercing_mark', 'pressed_flower', 'chain_cite'];
const rows = [];
const WEAPONS = WSEL ?? ['quill', 'tome', 'pen', 'whip', 'scissors', 'staff', 'boomerang'];
for (const weapon of WEAPONS) {
  for (let seed = 1; seed <= SEEDS; seed++) {
    await page.goto(`${base}?seed=${seed}&weapon=${weapon}${SIMRNG ? `&simrng=${SIMRNG}` : ''}`);
    await page.waitForFunction(() => window.__GAME_STATE__?.ready === true);
    if (DET) { await page.evaluate(() => { window.__FREEZE__ = true; }); await new Promise((r) => setTimeout(r, 120)); }
    await page.evaluate(() => { window.__OWN__ = 0; });
    for (let floor = 1; floor <= 5; floor++) {
      const res = await page.evaluate(async ([floor, seed, cpf, pool, blind]) => {
        const g = window.__GAME_TEST__;
        g.setFloor(floor);
        let x = (seed * 2654435761 + floor * 977) >>> 0;
        const rnd = () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 2 ** 32; };
        const want = Math.round((floor - 1) * cpf);
        while (window.__OWN__ < want) { g.giveCard(pool[Math.floor(rnd() * pool.length)]); window.__OWN__++; }
        await new Promise((r) => setTimeout(r, 60));
        g.god(true); g.bot(true); g.botBlind(blind);
        const out = [];
        const all = window.__GAME_STATE__.dungeon.rooms;
        const rooms = [...all.filter((r) => r.type === 'combat').slice(0, 4), ...all.filter((r) => r.type === 'exit')];
        for (const r of rooms) {
          g.gotoRoom(r.id);
          await new Promise((rr) => setTimeout(rr, 50));
          const before = window.__GAME_STATE__;
          const n = before.enemies.length, hp = before.enemies.reduce((a, e) => a + e.maxHp, 0), dmg0 = before.run.damageTaken;
          const types = before.enemies.map((e) => e.type);
          const th0 = before.run.trapHits, sd0 = before.run.statusDamage, sa0 = before.run.statusApplied, ea0 = before.run.enemyStatusApplied, nTraps = before.floorTraps.length, ex0 = before.stamina.exhaustedMs, den0 = before.stamina.denied, use0 = before.items.uses;
          const sim = g.simulate(120000, 'cleared');
          const after = window.__GAME_STATE__;
          const ex = after.stamina.exhaustedMs - ex0, den = after.stamina.denied - den0, uses = after.items.uses - use0;
          if (sim.cleared) g.simulate(2500, 'dead'); // walk over the loot / catch a breath before the next room
          out.push({ type: r.type, n, hp, types, sec: sim.elapsedMs / 1000, cleared: sim.cleared, left: after.enemies.map((e) => `${e.type}@${Math.round(e.x)},${Math.round(e.y)}/${e.hp}`), pl: [Math.round(after.player.x), Math.round(after.player.y)], ex, den, uses, items: window.__GAME_STATE__.items.slotsUsed, dmg: after.run.damageTaken - dmg0, nTraps, trapHits: after.run.trapHits - th0, sdmg: after.run.statusDamage - sd0, sapp: after.run.statusApplied - sa0, eapp: after.run.enemyStatusApplied - ea0 });
        }
        g.bot(false);
        return out;
      }, [floor, seed, CPF, POOL, BLIND]);
      for (const r of res) rows.push({ weapon, seed, floor, ...r });
      await page.keyboard.press('Digit1');
    }
  }
}
await browser.close(); await server.close();
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
const fmt = (n, d = 1) => n.toFixed(d);
const lines = [];
const table = (title, filt) => {
  lines.push(`\n### ${title}\n`, '| floor | rooms | enemies/room | enemy HP/room | time-to-clear (s) | damage taken/room | rooms with dmg | traps/room | trap hits/room | status dmg/room | statuses on player/room | statuses on enemies/room | exhausted (% of time) | rooms exhausted | refused attacks/room | items used/room | not cleared in 120s |', '|' + '---|'.repeat(17));
  for (let f = 1; f <= 5; f++) {
    const r = rows.filter((x) => x.floor === f && filt(x));
    if (!r.length) continue;
    const rc = r.filter((x) => x.cleared); // stamina columns: cleared rooms only (the bot walking into a wall for 120s would skew them)
    lines.push(`| ${f} | ${r.length} | ${fmt(avg(r.map((x) => x.n)))} | ${fmt(avg(r.map((x) => x.hp)))} | ${fmt(avg(r.map((x) => x.sec)))} | ${fmt(avg(r.map((x) => x.dmg)), 2)} | ${fmt((100 * r.filter((x) => x.dmg > 0).length) / r.length, 0)}% | ${fmt(avg(r.map((x) => x.nTraps)))} | ${fmt(avg(r.map((x) => x.trapHits)), 2)} | ${fmt(avg(r.map((x) => x.sdmg)), 2)} | ${fmt(avg(r.map((x) => x.sapp)), 2)} | ${fmt(avg(r.map((x) => x.eapp)), 2)} | ${fmt((100 * rc.reduce((a, x) => a + x.ex, 0)) / Math.max(1, rc.reduce((a, x) => a + x.sec * 1000, 0)))}% | ${fmt((100 * rc.filter((x) => x.ex > 0).length) / Math.max(1, rc.length), 0)}% | ${fmt(avg(rc.map((x) => x.den)), 2)} | ${fmt(avg(r.map((x) => x.uses)), 2)} | ${r.filter((x) => !x.cleared).length} |`);
  }
};
table('Combat rooms (all weapons)', (x) => x.type === 'combat');
for (const w of WEAPONS) table(`Combat rooms — ${w}`, (x) => x.type === 'combat' && x.weapon === w);
table('Guardian / 館長 rooms (all weapons)', (x) => x.type === 'exit');
const md = lines.join('\n');
console.log(md);
mkdirSync('playtest-output', { recursive: true });
writeFileSync(OUTP ? `${OUTP}.md` : BLIND ? 'playtest-output/balance-sim-blind.md' : 'playtest-output/balance-sim.md', `cards per floor cleared: ${CPF}, seeds: ${SEEDS}${BLIND ? ', bot ignores traps' : ''}\n${md}\n`);
writeFileSync(OUTP ? `${OUTP}.json` : BLIND ? 'playtest-output/balance-sim-blind.json' : 'playtest-output/balance-sim.json', JSON.stringify(rows));
