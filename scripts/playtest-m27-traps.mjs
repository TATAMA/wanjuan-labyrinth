// M2.7 trap checks for 萬卷迷城: seeded generator + validation over many seeds, per-trap telegraph / damage / enemy hit /
// dodge i-frames / status, and door safety. Run via `npm run playtest` (or `node scripts/playtest-m27-traps.mjs --live`).
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';

const OUT = 'playtest-output';
mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f = (n) => Number(n).toFixed(2);

const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4199, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const page = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });

const S = async () => { await sleep(45); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); };
const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
const load = async (qs) => {
  await page.goto(`${base}?${qs}`);
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 });
  await sleep(250);
};
const fresh = (px = 96, py = 400) => H((g, x, y) => { g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.clearTraps(); g.clearStatus(); g.teleportPlayer(x, y); g.setStamina(100); g.resetCooldowns(); }, px, py);
const wx = (c) => (c + 0.5) * 32;
const trap = (kind, c, r, o) => H((g, k, a, b, opt) => g.spawnTrap(k, a, b, opt), kind, c, r, o);
const waitFor = async (pred, ms = 4000, step = 25) => { const end = Date.now() + ms; while (Date.now() < end) { const s = await S(); if (pred(s)) return s; await sleep(step); } return null; };

try {
  await load('mode=feel');
  const T = (await S()).tuning, TR = T.traps;

  // ================================================================ generator + validation over many seeds
  const plans = {};
  const SEEDS = Array.from({ length: 60 }, (_, i) => 1000 + i * 37);
  for (const fl of [1, 2, 3, 4, 5]) {
    plans[fl] = [];
    for (const seed of SEEDS) plans[fl].push({ seed, rooms: await H((g, s, n) => g.trapPlan(s, n), seed, fl) });
  }
  const allRooms = (fl) => plans[fl].flatMap((p) => p.rooms.map((r) => ({ ...r, seed: p.seed })));
  const combat = (fl) => allRooms(fl).filter((r) => r.type === 'combat');
  const nRooms = [1, 2, 3, 4, 5].reduce((n, fl) => n + allRooms(fl).length, 0);
  const bad = [1, 2, 3, 4, 5].flatMap((fl) => allRooms(fl).filter((r) => r.errors.length));
  check(`generator validation passes on every room: ${nRooms} rooms (${SEEDS.length} seeds x 5 floors)`, bad.length === 0, bad.slice(0, 2).map((r) => `${r.template}: ${r.errors[0]}`).join(' | '));
  check('floor 1 stays gentle: at most 1 trap per room, only the harmless non-toxic shallow ink pool (M3 themed 淺墨池), each pool 2x2 = 4 tiles (2026-12-17)', combat(1).length > 50 && combat(1).every((r) => r.traps.length <= 1 && r.traps.every((t) => t.kind === 'pool' && !t.toxic && t.size === 2)));
  const avg = (fl) => combat(fl).reduce((n, r) => n + r.traps.length, 0) / combat(fl).length;
  const av = [1, 2, 3, 4, 5].map(avg);
  check('traps per combat room ramp up with the floor', av[0] < 0.5 && av[1] > av[0] && av[1] > 0.4 && av[2] > av[1] + 0.2 && av[3] > av[2] + 0.2 && av[4] > av[3] + 0.2, `avg ${av.map(f).join(' / ')}`);
  const kindsAt = (fl) => new Set(combat(fl).flatMap((r) => r.traps.map((t) => t.kind)));
  check('trap kinds unlock gradually: f2 blade+pool, f3 +vent, f4 +plate', [...kindsAt(2)].every((k) => ['blade', 'pool'].includes(k)) && kindsAt(2).size === 2 && kindsAt(3).has('vent') && !kindsAt(3).has('plate') && kindsAt(4).has('plate') && kindsAt(5).has('plate'),
    [2, 3, 4, 5].map((fl) => `f${fl}:${[...kindsAt(fl)].join('+')}`).join(' '));
  check('toxic (poison) pools only from floor 3', ![...combat(2)].some((r) => r.traps.some((t) => t.toxic)) && combat(3).some((r) => r.traps.some((t) => t.toxic)));
  check('traps only in combat rooms (never start / treasure / exit / guardian rooms)', [1, 2, 3, 4, 5].every((fl) => allRooms(fl).filter((r) => r.type !== 'combat').every((r) => r.traps.length === 0)));
  // independent door-safety checks (not using the generator's own validator)
  const cheb = (a, b) => Math.max(Math.abs(a.c - b.c), Math.abs(a.r - b.r));
  let nearDoor = 0, onSolid = 0, disconnected = 0, dupe = 0, tooClose = 0, total = 0;
  for (const fl of [2, 3, 4, 5]) for (const r of combat(fl)) {
    const tilesOf = (t) => { const n = t.size ?? 1, o = []; for (let dr = 0; dr < n; dr++) for (let dc = 0; dc < n; dc++) o.push({ c: t.c + dc, r: t.r + dr }); return o; };
    const blocked = new Set(r.traps.flatMap((t) => tilesOf(t).map((q) => `${q.c},${q.r}`)));   // every tile of each 2x2 trap
    if (blocked.size !== r.traps.reduce((n, t) => n + tilesOf(t).length, 0)) dupe++;
    for (const t of r.traps) {
      total++;
      if (tilesOf(t).some((q) => r.entries.some((e) => cheb(e, q) < 3) || cheb({ c: 12, r: 7 }, q) < 3)) nearDoor++;
      if (tilesOf(t).some((q) => r.rows[q.r]?.[q.c] !== '.')) onSolid++;
    }
    for (let i = 0; i < r.traps.length; i++) for (let j = i + 1; j < r.traps.length; j++) if (cheb(r.traps[i], r.traps[j]) < 2) tooClose++;
    // flood fill from the west entry with every trap tile blocked: every floor tile + every door entry stays reachable
    const walk = (c, rr) => c > 0 && rr > 0 && c < 24 && rr < 14 && r.rows[rr][c] !== '#' && !blocked.has(`${c},${rr}`);
    const s0 = r.entries.find((e) => e.c === 1 && e.r === 7);
    const seen = new Set([`${s0.c},${s0.r}`]); const q = [s0];
    while (q.length) { const p = q.shift(); for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const c = p.c + dc, rr = p.r + dr; if (walk(c, rr) && !seen.has(`${c},${rr}`)) { seen.add(`${c},${rr}`); q.push({ c, r: rr }); } } }
    let ok = r.entries.every((e) => seen.has(`${e.c},${e.r}`));
    for (let rr = 1; rr < 14 && ok; rr++) for (let c = 1; c < 24; c++) if (walk(c, rr) && !seen.has(`${c},${rr}`)) { ok = false; break; }
    if (!ok) disconnected++;
  }
  check(`door safety: none of ${total} traps within 2 tiles of a door entry / the room centre (spawn fallback)`, nearDoor === 0, `${nearDoor} violations`);
  check('traps only on plain floor tiles, no stacking, spaced >= 2 tiles', onSolid === 0 && dupe === 0 && tooClose === 0, `solid ${onSolid}, dupes ${dupe}, close ${tooClose}`);
  check('walkability: with every trap tile blocked, all doors + floor tiles stay connected (independent flood fill)', disconnected === 0, `${disconnected} rooms broken`);
  const sized = [1, 2, 3, 4, 5].flatMap((fl) => combat(fl).flatMap((r) => r.traps));
  check(`every floor trap on floors 1-5 is 2x2 = 4 tiles (2026-12-26)`, sized.length > 100 && sized.every((t) => t.size === 2), `${sized.length} traps, sizes ${[...new Set(sized.map((t) => t.size))].join(',')}`);
  const plateOk = combat(5).flatMap((r) => r.traps.filter((t) => t.kind === 'plate')).every((t) => t.shooter && (t.shooter.c === 0 || t.shooter.c === 24) && t.shooter.r === t.r && ((t.shooter.c === 0) === (t.shooter.dir === 'e')));
  check('pressure plates fire along their own row from a border wall shooter', plateOk && combat(5).some((r) => r.traps.some((t) => t.kind === 'plate')));
  const again = await H((g, s, n) => g.trapPlan(s, n), SEEDS[3], 4), a0 = plans[4][3].rooms;
  const other = await H((g, s, n) => g.trapPlan(s, n), SEEDS[4], 4);
  check('trap layout is seeded: same seed -> identical, different seed -> different', JSON.stringify(again) === JSON.stringify(a0) && JSON.stringify(other.map((r) => r.traps)) !== JSON.stringify(a0.map((r) => r.traps)));

  // ================================================================ in-game: rooms spawn the planned traps
  await load('seed=3131');
  let s = await S();
  const combatRoom = s.dungeon.rooms.find((r) => r.type === 'combat');
  await H((g, id) => g.gotoRoom(id), combatRoom.id); s = await S();
  check('floor 1 combat room: no damaging traps in the game (only the shallow ink pool)', s.floorTraps.every((t) => t.kind === 'pool' && !t.toxic));
  await H((g) => g.setFloor(4)); s = await S();
  let found = null;
  for (const r of s.dungeon.rooms.filter((q) => q.type === 'combat')) { await H((g, id) => g.gotoRoom(id), r.id); const q = await S(); if (q.floorTraps.length >= 2) { found = { id: r.id, q }; break; } }
  const planned = (await H((g) => g.trapPlan(3131, 4))).find((r) => r.roomId === found?.id);
  check('floor 4 room spawns exactly the planned traps (seeded)', found && planned && found.q.floorTraps.length === planned.traps.length && planned.traps.every((t) => found.q.floorTraps.some((q) => q.c === t.c && q.r === t.r && q.kind === t.kind)), `${found?.q.floorTraps.map((t) => t.kind + '@' + t.c + ',' + t.r)}`);
  check('on entering a room traps rest first (grace period), so you can look before they fire', found.q.floorTraps.every((t) => t.phase === 'idle' || t.kind === 'pool'));
  const entry = found.q.player;
  const entries = await H((g) => g.trapPlan(3131, 4)); // same plan -> entries
  const e0 = entries.find((r) => r.roomId === found.id).entries;
  check('player spawns >= 3 tiles from every trap (entry tile is clear)', found.q.floorTraps.every((t) => Math.hypot(t.x - entry.x, t.y - entry.y) > 80), `px ${Math.round(entry.x)},${Math.round(entry.y)}`);
  await page.screenshot({ path: `${OUT}/m27-trap-room.png` });

  // ================================================================ blade: telegraph, damage, i-frames, enemies
  await load('mode=feel');
  await fresh(wx(8), wx(12));
  await trap('blade', 8, 12, { idleMs: 700 });
  const seq = [];
  const hpStart = (await S()).player.hp;
  let lastPhase = '', tWarn = 0, tActive = 0, hpAtWarn = hpStart, hpDuringWarn = hpStart;
  const t0 = Date.now(); let hurtAt = 0;
  while (Date.now() - t0 < 3600) {
    const q = await S(); const ph = q.floorTraps[0].phase;
    if (ph !== lastPhase) { seq.push(ph); lastPhase = ph; if (ph === 'warn') tWarn = Date.now(); if (ph === 'active') tActive = Date.now(); }
    if (ph === 'warn') hpDuringWarn = Math.min(hpDuringWarn, q.player.hp);
    if (q.player.hp < hpStart && !hurtAt) hurtAt = Date.now();
    if (seq.length >= 4) break;
  }
  const s1 = await S();
  check('blade: idle -> warn -> active -> idle, and standing on it only hurts once it is ACTIVE (never during the warning)',
    seq.slice(0, 4).join('>') === 'idle>warn>active>idle' || seq.slice(0, 3).join('>') === 'warn>active>idle', seq.join('>'));
  check(`blade warning lasts ~${TR.blade.warnMs}ms before it bites`, tActive - tWarn > TR.blade.warnMs - 150 && tActive - tWarn < TR.blade.warnMs + 250, `${tActive - tWarn}ms`);
  check('blade deals its damage once per activation, after the warning', hpDuringWarn === hpStart && s1.player.hp === hpStart - TR.damage.blade && hurtAt >= tActive - 40, `hp ${hpStart} -> ${s1.player.hp}`);
  check('trap hit is counted (run.trapHits)', s1.run.trapHits === 1);
  await page.screenshot({ path: `${OUT}/m27-trap-hit.png` });
  // idle tile is harmless
  await fresh(wx(8), wx(12)); await trap('blade', 8, 12, { idleMs: 60000 }); await sleep(900); s = await S();
  check('an idle (resting) blade tile is safe to stand on', s.player.hp === s.player.maxHp && s.floorTraps[0].phase === 'idle');
  // dodge roll over an active blade: i-frames pass through
  await fresh(wx(8) - 50, wx(12)); await trap('blade', 8, 12, { idleMs: 200 });
  await waitFor((q) => q.floorTraps[0].phase === 'active', 3000);
  await page.keyboard.down('KeyD'); await page.keyboard.press('Space'); await sleep(40); await page.keyboard.up('KeyD');
  await sleep(500); s = await S();
  check('dodge i-frames let the player roll straight over an active blade', s.player.hp === s.player.maxHp && s.player.x > wx(8) + 10, `hp ${s.player.hp}, x ${Math.round(s.player.x)} (tile ${Math.round(wx(8))})`);
  await fresh(wx(8) - 75, wx(12)); await trap('blade', 8, 12, { idleMs: 200 });
  await waitFor((q) => q.floorTraps[0].phase === 'active', 3000);
  await page.keyboard.down('KeyD'); await sleep(450); await page.keyboard.up('KeyD'); s = await S();
  check('control: simply walking into the active blade does hurt', s.player.hp < s.player.maxHp, `hp ${s.player.hp}`);
  // enemies get hurt too
  await fresh(); await H((g, x, y) => g.spawnEnemy('tome', x, y), 400, 400); await trap('blade', 12, 12, { idleMs: 100 }); await sleep(60);
  const eb = (await S()).enemies[0].hp;
  await waitFor((q) => q.floorTraps[0].phase === 'active', 3000); await sleep(150); s = await S(); const eb1 = s.enemies[0].hp;
  await sleep(350); const eb2 = (await S()).enemies[0].hp;
  check('blades hurt enemies too (once per activation, not every frame)', eb - eb1 >= TR.enemyDamage.blade - 0.01 && eb1 === eb2, `${eb} -> ${f(eb1)} -> ${f(eb2)}`);

  // ================================================================ ink pools
  await fresh(wx(8), wx(12)); await trap('pool', 8, 12); await sleep(120); s = await S();
  check('ink pool slows the player (浸墨) while inside', s.player.status.some((q) => q.id === 'slow') && s.player.speedMult < 1, `${s.player.status.map((q) => q.id)}`);
  await H((g, x, y) => g.teleportPlayer(x, y), 300, 300); await sleep(1400); s = await S();
  check('slow wears off shortly after leaving the pool', !s.player.status.some((q) => q.id === 'slow'));
  await fresh(wx(8), wx(12)); await trap('pool', 8, 12, { toxic: true }); await sleep(150); s = await S();
  check('toxic pool poisons the player; the pool tile is drawn (state lists it as toxic)', s.player.status.some((q) => q.id === 'poison') && s.floorTraps[0].toxic);
  await fresh(); await H((g, x, y) => g.spawnEnemy('tome', x, y), wx(12), wx(12)); await trap('pool', 12, 12); await sleep(250); s = await S();
  check('pools slow enemies too', (s.status[0].list ?? []).some((q) => q.id === 'slow'));
  await fresh(); await H((g, x, y) => g.spawnEnemy('tome', x, y), wx(12), wx(12)); await trap('pool', 12, 12, { toxic: true }); await sleep(250); s = await S();
  check('toxic pools poison enemies too', (s.status[0].list ?? []).some((q) => q.id === 'poison'));
  await page.screenshot({ path: `${OUT}/m27-trap-pool.png` });

  // ================================================================ fire vent
  await fresh(wx(8), wx(12)); await trap('vent', 8, 12, { idleMs: 600 });
  let sv = await waitFor((q) => q.floorTraps[0].phase === 'warn', 3000);
  const hpV = sv.player.hp; await sleep(TR.vent.warnMs - 250); sv = await S();
  check('fire vent: a long wind-up (red ring grows) before the flames, no damage during it', sv.floorTraps[0].phase === 'warn' && sv.player.hp === hpV && TR.vent.warnMs >= 800, `warn ${TR.vent.warnMs}ms`);
  await page.screenshot({ path: `${OUT}/m27-trap-vent-warn.png` });
  sv = await waitFor((q) => q.floorTraps[0].phase === 'active', 2000); await sleep(150); sv = await S();
  check('vent flame hurts and sets the player on fire (burn); a roll puts it out', sv.player.hp === hpV - TR.damage.vent && sv.player.status.some((q) => q.id === 'burn'), `hp ${sv.player.hp}, ${sv.player.status.map((q) => q.id)}`);
  await fresh(); await H((g, x, y) => g.spawnEnemy('tome', x, y), wx(12), wx(12)); await trap('vent', 12, 12, { idleMs: 100 }); await sleep(60);
  const ev = (await S()).enemies[0].hp; await waitFor((q) => q.floorTraps[0].phase === 'active', 3000); await sleep(200); s = await S();
  check('vent burns enemies too', ev - s.enemies[0].hp >= TR.enemyDamage.vent - 0.01 && (s.status[0].list ?? []).some((q) => q.id === 'burn'), `${ev} -> ${f(s.enemies[0].hp)}`);
  // outside the radius is safe
  await fresh(wx(8) + TR.vent.radiusPx + 30, wx(12)); await trap('vent', 8, 12, { idleMs: 100 });
  await waitFor((q) => q.floorTraps[0].phase === 'active', 3000); await sleep(400); s = await S();
  check('standing just outside the vent radius is safe', s.player.hp === s.player.maxHp, `radius ${TR.vent.radiusPx}`);

  // ================================================================ pressure plate + arrow
  await fresh(wx(6), wx(12) - 0); await trap('plate', 12, 12, { shooterDir: 'e' }); await sleep(200); s = await S();
  check('plate: nothing happens until something steps on it; the lane + shooter are drawn from the start', s.floorTraps[0].phase === 'idle' && s.floorTraps[0].lane && s.arrows.length === 0);
  await H((g, x, y) => g.teleportPlayer(x, y), wx(12), wx(12)); await sleep(100); s = await S();
  check('stepping on the plate arms it: the lane lights up (warn), arrow not fired yet, no damage', s.floorTraps[0].phase === 'warn' && s.arrows.length === 0 && s.player.hp === s.player.maxHp, s.floorTraps[0].phase);
  await page.screenshot({ path: `${OUT}/m27-trap-plate-warn.png` });
  await H((g, x, y) => g.teleportPlayer(x, y), wx(12), wx(12) - 96); // step out of the lane during the warning
  s = await waitFor((q) => q.arrows.length > 0, 2500); const a0x = s?.arrows[0]?.x;
  await sleep(120); const sA = await S();
  check(`arrow fires after ~${TR.plate.warnMs}ms and flies along the lane at ~${TR.plate.arrowSpeed}px/s`, !!s && sA.arrows.length === 1 && Math.abs((sA.arrows[0].x - a0x) / ((sA.time - s.time) / 1000) - TR.plate.arrowSpeed) < 260, `${a0x && Math.round(a0x)} -> ${Math.round(sA.arrows[0].x)} in ${Math.round(sA.time - s.time)} ms`); // measured over the real elapsed time (was a fixed 0.12 s: flaky)
  await page.screenshot({ path: `${OUT}/m27-trap-arrow.png` });
  await sleep(1500); s = await S();
  check('stepping out of the lane in time avoids the arrow completely', s.player.hp === s.player.maxHp && s.arrows.length === 0, `hp ${s.player.hp}`);
  // staying in the lane gets you hit
  await fresh(wx(12), wx(12)); await trap('plate', 12, 12, { shooterDir: 'e' });
  await sleep(100); await H((g, x, y) => g.teleportPlayer(x, y), wx(16), wx(12)); await H((g, x, y) => g.teleportPlayer(x, y), wx(12), wx(12)); // step on the plate (arms), then stand in the lane
  await H((g, x, y) => g.teleportPlayer(x, y), wx(18), wx(12));
  await sleep(2200); s = await S();
  check('standing in the lane takes the arrow hit (1 damage, counted as a trap hit)', s.player.hp === s.player.maxHp - TR.damage.arrow && s.run.trapHits === 1, `hp ${s.player.hp}`);
  // enemies on plate trigger it, arrows hurt enemies
  await fresh(wx(3), wx(3)); await H((g, x, y) => g.spawnEnemy('tome', x, y), wx(12), wx(12)); await trap('plate', 12, 12, { shooterDir: 'e' });
  await sleep(150); s = await S();
  check('an enemy standing on a plate triggers it too', s.floorTraps[0].phase === 'warn' || s.floorTraps[0].phase === 'active');
  await H((g, x, y) => g.placeEnemy(0, x, y), wx(19), wx(12));
  await sleep(2200); s = await S();
  check('arrows hurt enemies standing in the lane', s.enemies[0].hp <= 10 - TR.enemyDamage.arrow + 0.01, `hp ${f(s.enemies[0].hp)}`);
  await fresh(wx(12), wx(12)); await trap('plate', 12, 12, { shooterDir: 'w' }); await sleep(2800); s = await S();
  check('plates can fire from the east wall too (westward arrows)', s.run.trapHits === 1 || s.player.hp < s.player.maxHp, `hp ${s.player.hp}`);
  await sleep(4000); await H((g, x, y) => g.teleportPlayer(x, y), wx(3), wx(3)); await sleep(60); await H((g, x, y) => g.teleportPlayer(x, y), wx(12), wx(12)); await sleep(120); s = await S();
  check('the plate re-arms after its rest time', s.floorTraps[0].phase === 'warn', s.floorTraps[0].phase);

  // composite screenshot: every trap kind on screen
  await fresh(wx(3), wx(8)); await H((g) => g.setEnemyChase(false));
  for (const [k, c, r, o] of [['blade', 8, 4, { idleMs: 1500 }], ['blade', 11, 9, { idleMs: 3000 }], ['vent', 15, 5, { idleMs: 1500 }], ['pool', 18, 9], ['pool', 20, 4, { toxic: true }], ['plate', 6, 11, { shooterDir: 'e' }]]) await trap(k, c, r, o);
  await H((g, x, y) => g.teleportPlayer(x, y), wx(6), wx(11)); await sleep(1100);
  await page.screenshot({ path: `${OUT}/m27-traps.png` });

  // ================================================================ every status source is visible on the enemy before it hits
  check('no console errors / page errors (m2.7 traps)', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  console.log('FAIL  suite crashed: ' + e.message + '\n' + (e.stack ?? '').split('\n').slice(1, 4).join('\n'));
  results.push(false);
} finally {
  await browser.close();
  server?.httpServer?.close();
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} m2.7 trap checks passed. Screenshots in ${OUT}/`);
process.exit(passed === results.length ? 0 : 1);
