// M3 2026-12-25 (j): exit rooms (floor guardians 1-4 and the 館長 on the last floor) start with the boss + exactly 2 adds (小怪);
// while the boss lives, missing adds return after a cooldown behind a warm parchment summon ring, never more than 2;
// when the boss dies, pending respawns are cancelled and the remaining adds dissolve.
// Boss obstacle navigation: a guardian / 館長 placed opposite an interior obstacle from the player routes around it and keeps attacking.
// Run: `node scripts/playtest-m3j.mjs` (after vite build) or `--live`. SHOTS_DIR=... writes screenshots.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';

const SHOTS = process.env.SHOTS_DIR ?? '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4265, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
const TILE = 32;
try {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });
  const S = async () => { await sleep(20); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); };
  const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
  const open = async (qs) => { await page.goto(`${base}?${qs}`); await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 }); await sleep(400); };
  const box = () => page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON());
  const shot = async (name) => { if (!SHOTS) return; const b = await box(); await page.screenshot({ path: `${SHOTS}/${name}`, clip: b }); };
  const adds = (s) => s.enemies.filter((e) => e.bossAdd);
  const bossOf = (s) => s.enemies.find((e) => e.behavior === 'guardian');
  const enterExit = async (floor) => {
    await H((g, f) => { g.setFloor(f); g.god(true); }, floor); await sleep(150);
    const s = await S();
    const ex = s.dungeon.rooms.find((r) => r.type === 'exit');
    await H((g, id) => g.gotoRoom(id), ex.id); await sleep(250);
    return ex.id;
  };

  // ================================================================ 1. boss room starts with boss + exactly 2 adds
  await open('seed=3&floors=5');
  await H((g) => g.god(true));
  for (const [floor, type] of [[1, 'guardian'], [3, 'guardian'], [5, 'boss']]) {
    for (const seed of floor === 3 ? [3, 6] : [3]) {
      await open(`seed=${seed}&floors=5`);
      await enterExit(floor);
      const s = await S();
      const b = bossOf(s), a = adds(s);
      check(`floor ${floor} seed ${seed} (${s.dungeon.templateId}): exit room starts with the ${type} + exactly 2 adds`,
        !!b && b.type === type && a.length === 2 && s.enemies.length === 3,
        s.enemies.map((e) => e.type + (e.bossAdd ? '*' : '')).join(','));
      if (floor === 1 && seed === 3) await shot('boss-2-adds-spawn.png');
      const grid = await H((g) => g.roomGrid());
      const clear = a.every((e) => { const c = Math.floor(e.x / TILE), r = Math.floor(e.y / TILE); for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (grid[r + dr]?.[c + dc] === '1' && r + dr > 0 && r + dr < 14 && c + dc > 0 && c + dc < 24) return false; return true; });
      const farEntry = a.every((e) => Math.hypot(e.x - s.player.x, e.y - s.player.y) >= 150);
      check(`floor ${floor} seed ${seed}: adds stand on open floor away from obstacles and the entry door`, clear && farEntry, a.map((e) => `${Math.round(e.x)},${Math.round(e.y)} d=${Math.round(Math.hypot(e.x - s.player.x, e.y - s.player.y))}`).join(' | '));
    }
  }

  // ================================================================ 2. respawn with telegraph while the boss lives
  for (const floor of [2, 5]) {
    await open('seed=3&floors=5');
    await enterExit(floor);
    let s = await S();
    const killAdd = async () => H((g) => { const st = window.__GAME_STATE__; const i = st.enemies.findIndex((e) => e.bossAdd); if (i >= 0) g.damageEnemyIdx(i, 9999); });
    await killAdd(); await sleep(100);
    s = await S();
    check(`floor ${floor}: killing 1 add leaves boss + 1 add, a respawn timer starts`, adds(s).length === 1 && !!bossOf(s) && s.expansion.bossAdds.timers.length === 1, JSON.stringify(s.expansion.bossAdds));
    let teleSeen = null, maxAdds = 0, teleShot = false;
    const t0 = Date.now();
    while (Date.now() - t0 < 11000) {
      s = await S();
      maxAdds = Math.max(maxAdds, adds(s).length + s.expansion.bossAdds.pending.length);
      if (s.expansion.bossAdds.pending.length && !teleSeen) {
        teleSeen = { at: Date.now() - t0, p: s.expansion.bossAdds.pending[0], addsBefore: adds(s).length };
        if (SHOTS && floor === 5 && !teleShot) { await sleep(250); await shot('boss-add-respawn-telegraph.png'); teleShot = true; }
      }
      if (teleSeen && adds(s).length === 2) break;
    }
    const respawnAt = Date.now() - t0;
    check(`floor ${floor}: the missing add returns behind a summon-ring telegraph (~7 s cooldown + ~0.85 s ring)`, !!teleSeen && teleSeen.addsBefore === 1 && adds(s).length === 2 && teleSeen.at >= 6000 && teleSeen.at <= 8500,
      teleSeen ? `ring at ${teleSeen.at}ms, back to 2 at ${respawnAt}ms, ring ${teleSeen.p.totalMs}ms` : 'no telegraph');
    if (teleSeen) {
      const p = teleSeen.p;
      check(`floor ${floor}: the telegraph ring lasts >= 0.35 s (2027-01-03: 0.85 s - 0.5 s, floor 0.35 s) and sits away from the player`, p.totalMs >= 350 && Math.hypot(p.x - s.player.x, p.y - s.player.y) >= 120, `ring ${p.totalMs}ms`);
    }
    // kill both adds
    await killAdd(); await killAdd(); await sleep(100);
    s = await S();
    check(`floor ${floor}: killing both adds leaves the boss alone, 2 respawn timers`, adds(s).length === 0 && !!bossOf(s) && s.expansion.bossAdds.timers.length === 2, JSON.stringify(s.expansion.bossAdds));
    let rings = 0, backTo2 = false; maxAdds = 0;
    const t1 = Date.now();
    while (Date.now() - t1 < 11000) {
      s = await S();
      rings = Math.max(rings, s.expansion.bossAdds.pending.length);
      maxAdds = Math.max(maxAdds, adds(s).length + s.expansion.bossAdds.pending.length);
      if (adds(s).length >= 2) { backTo2 = true; break; }
    }
    await sleep(2500);
    s = await S();
    maxAdds = Math.max(maxAdds, adds(s).length + s.expansion.bossAdds.pending.length);
    check(`floor ${floor}: both adds respawn (2 rings) and alive adds never exceed 2`, backTo2 && rings === 2 && maxAdds <= 2 && adds(s).length === 2, `rings ${rings}, max adds+rings ${maxAdds}, adds now ${adds(s).length}`);

    // ================================================================ 3. boss death cancels respawns and clears the room
    await killAdd(); await sleep(100);
    // wait for the ring to appear so a pending respawn exists when the boss dies
    const t2 = Date.now();
    while (Date.now() - t2 < 9500) { s = await S(); if (s.expansion.bossAdds.pending.length) break; }
    const hadRing = s.expansion.bossAdds.pending.length > 0;
    await H((g) => { const st = window.__GAME_STATE__; const i = st.enemies.findIndex((e) => e.behavior === 'guardian'); if (i >= 0) g.damageEnemyIdx(i, 99999); });
    await sleep(200);
    s = await S();
    const clearedNow = s.enemies.length === 0 && !s.dungeon.doorsLocked && s.expansion.bossAdds.pending.length === 0;
    check(`floor ${floor}: killing the boss cancels the pending respawn and dissolves the remaining adds (room cleared at once)`, hadRing && clearedNow && (floor === 5 ? s.run.won : s.dungeon.exitActive), `ring before ${hadRing}, enemies ${s.enemies.length}, doorsLocked ${s.dungeon.doorsLocked}, pending ${s.expansion.bossAdds.pending.length}`);
    await sleep(8500);
    s = await S();
    check(`floor ${floor}: no add respawns after the boss is dead`, s.enemies.length === 0 && s.expansion.bossAdds.pending.length === 0, `enemies ${s.enemies.length}`);
  }

  // ================================================================ 4. obstacle-stuck stress test
  const scenarios = [];
  for (const [floor, seed] of [[1, 3], [3, 3], [5, 2], [5, 3], [2, 1]]) {
    await open(`seed=${seed}&floors=5`);
    const exId = await enterExit(floor);
    const grid = await H((g) => g.roomGrid());
    const obs = [];
    for (let r = 1; r < 14; r++) for (let c = 1; c < 24; c++) if (grid[r][c] === '1') obs.push({ c, r });
    const tmpl = (await S()).dungeon.templateId;
    // pick obstacle sides: horizontal opposite sides of a shelf end / pillar, and vertical sides of a shelf
    const picks = tmpl === 'exit_library'
      ? [{ o: obs.find((o) => o.c === 18 && o.r === 9), d: [-1, 0], pd: 3, bd: 3 }, { o: obs.find((o) => o.c === 6 && o.r === 5), d: [1, 0], pd: 3, bd: 3 },
         { o: obs.find((o) => o.c === 6 && o.r === 9), d: [0, -1], pd: 1.2, bd: 1.3 }, { o: obs.find((o) => o.c === 18 && o.r === 4), d: [-1, -1], pd: 2.5, bd: 2.5 }]
      : [{ o: obs.find((o) => o.c === 6 && o.r === 10), d: [-1, 0], pd: 2.5, bd: 2.5 }, { o: obs.find((o) => o.c === 18 && o.r === 4), d: [1, 1], pd: 2.5, bd: 2.5 },
         { o: obs.find((o) => o.c === 18 && o.r === 10), d: [0, 1], pd: 1.2, bd: 4 }, { o: obs.find((o) => o.c === 6 && o.r === 4), d: [-1, -1], pd: 2.5, bd: 2.5 }];
    for (const p of picks) {
      if (!p.o) continue;
      const { o, d, pd, bd } = p;
      const px = (o.c + 0.5 + d[0] * pd) * TILE, py = (o.r + 0.5 + d[1] * pd) * TILE;
      const bx = (o.c + 0.5 - d[0] * bd) * TILE, by = (o.r + 0.5 - d[1] * bd) * TILE;
      await H((g, id) => { g.gotoRoom(id); g.god(true); }, exId); await sleep(200);
      // remove adds so the boss is measured alone; keep the boss alive
      await H((g) => { const st = window.__GAME_STATE__; st.enemies.forEach((e, i) => { if (e.bossAdd) g.damageEnemyIdx(i, 99999); }); });
      await sleep(60);
      await H((g, x, y, a, b) => { g.teleportPlayer(x, y); const st = window.__GAME_STATE__; const i = st.enemies.findIndex((e) => e.behavior === 'guardian'); g.placeEnemy(i, a, b); }, px, py, bx, by);
      let attacks = 0, lastWind = false, longestStill = 0, still = 0, anchor = null, path = 0, last = null, minDist = Infinity, shotDone = false;
      const samples = [];
      const t0 = Date.now();
      while (Date.now() - t0 < 10000) {
        const st = await S();
        const b = bossOf(st);
        if (!b) break;
        const wind = b.state === 'wind';
        if (wind && !lastWind) attacks++;
        lastWind = wind;
        if (last) path += Math.hypot(b.x - last.x, b.y - last.y);
        last = { x: b.x, y: b.y };
        if (!anchor || Math.hypot(b.x - anchor.x, b.y - anchor.y) > 12) { if (anchor) longestStill = Math.max(longestStill, still); anchor = { x: b.x, y: b.y, t: Date.now() }; still = 0; }
        else if (b.state === 'move') still = Date.now() - anchor.t;
        else { anchor.t = Date.now(); still = 0; }   // standing still to wind up / recover an attack is not being stuck
        minDist = Math.min(minDist, Math.hypot(b.x - st.player.x, b.y - st.player.y));
        samples.push([Math.round(b.x), Math.round(b.y)]);
        if (SHOTS && !shotDone && floor === 5 && attacks >= 1 && path > 60 && Date.now() - t0 > 2500) { await shot('boss-navigates-obstacle.png'); shotDone = true; }
        await sleep(40);
      }
      longestStill = Math.max(longestStill, still);
      const startD = Math.hypot(bx - px, by - py);
      const ok = longestStill <= 1500 && attacks > 0 && (path > 60 || minDist < startD - 20);
      check(`floor ${floor} ${tmpl} obstacle (${o.c},${o.r}) side (${d[0]},${d[1]}): boss routes around the obstacle and attacks`, ok,
        `longest still ${longestStill}ms, attacks ${attacks}, path ${Math.round(path)}px, dist ${Math.round(startD)} -> min ${Math.round(minDist)}`);
      scenarios.push(ok);
    }
  }
  check('obstacle stress test covered guardian and 館長 rooms in both exit layouts', scenarios.length >= 16, `${scenarios.length} scenarios`);

  check('0 console / page errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close(); await server?.close();
}
const pass = results.filter(Boolean).length;
console.log(`\n${pass}/${results.length} m3j checks passed`);
process.exit(pass === results.length ? 0 : 1);
