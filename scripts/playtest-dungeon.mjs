// M1 dungeon autoplay for 萬卷迷城. Run via `npm run playtest` (after scripts/playtest.mjs).
// Serves ./dist, drives the seeded dungeon with simulated keys + test hooks, fails on any console error.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';

const OUT = 'playtest-output';
mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f = (n) => Number(n).toFixed(1);
const KEY = { n: 'KeyW', s: 'KeyS', e: 'KeyD', w: 'KeyA' };
const OPP = { n: 's', s: 'n', e: 'w', w: 'e' };
const sig = (rooms) => JSON.stringify(rooms.map((r) => [r.id, r.gx, r.gy, r.type, r.templateId, r.doors.n, r.doors.e, r.doors.s, r.doors.w]));

const server = await preview({ preview: { port: 4183, strictPort: false, open: false } });
const base = server.resolvedUrls.local[0];
console.log('serving', base);
const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'] });
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`console.error: ${m.text()}`); });
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
page.on('requestfailed', (r) => consoleErrors.push(`requestfailed: ${r.url()}`));
page.on('response', (r) => { if (r.status() >= 400) consoleErrors.push(`http ${r.status()}: ${r.url()}`); });

const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__)));
const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
const load = async (qs) => {
  await page.goto(`${base}?${qs}`);
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 });
  await page.mouse.click(500, 350);
  await sleep(300);
};
const roomOf = (s, id) => s.dungeon.rooms.find((r) => r.id === id);

/** Stand at the entry tile of `dir` in the current room and walk into the door. Returns the new state. */
async function walkThrough(dir) {
  const before = await S();
  const tile = before.room.tile;
  const ent = { n: [12, 1], s: [12, 13], w: [1, 7], e: [23, 7] }[dir];
  await H((g, x, y) => g.teleportPlayer(x, y), (ent[0] + 0.5) * tile, (ent[1] + 0.5) * tile);
  await sleep(50);
  await page.keyboard.down(KEY[dir]);
  try {
    await page.waitForFunction((t) => window.__GAME_STATE__.dungeon.transitions > t, before.dungeon.transitions, { polling: 'raf', timeout: 1200 });
  } catch { /* stays in room (e.g. locked) */ }
  await page.keyboard.up(KEY[dir]);
  await sleep(60);
  return S();
}

const SEED = 4242;
let exitCode = 0;
try {
  // ---------------------------------------------------------------- generation (pure, many seeds)
  await load(`seed=${SEED}`);
  const tmpl = await H((g) => g.validateTemplates());
  const badT = tmpl.filter((t) => t.errors.length);
  check(`room templates valid: size, closed border, door approaches clear, every tile reachable (${tmpl.length} templates)`, badT.length === 0, badT.map((t) => `${t.id}: ${t.errors.slice(0, 3).join('; ')}`).join(' | '));

  const gen = await page.evaluate(() => {
    const G = window.__GAME_TEST__;
    const out = { bad: [], sigs: new Set(), counts: [], nondet: 0, templates: new Set(), treasure: 0, n: 0 };
    for (let seed = 1; seed <= 200; seed++) {
      for (let floor = 1; floor <= 3; floor++) {
        const a = G.generate(seed, floor);
        const b = G.generate(seed, floor);
        if (JSON.stringify(a) !== JSON.stringify(b)) out.nondet++;
        const errs = G.checkLayout(seed, floor);
        if (errs.length) out.bad.push(`seed ${seed} f${floor}: ${errs.join(',')}`);
        out.sigs.add(JSON.stringify(a.rooms.map((r) => [r.gx, r.gy, r.type, r.templateId])));
        out.counts.push(a.rooms.length);
        a.rooms.forEach((r) => out.templates.add(r.templateId));
        out.treasure += a.treasureIds.length;
        out.n++;
      }
    }
    return { bad: out.bad, unique: out.sigs.size, n: out.n, nondet: out.nondet, min: Math.min(...out.counts), max: Math.max(...out.counts), templates: [...out.templates].length, treasure: out.treasure };
  });
  check('generation deterministic per seed (200 seeds x 3 floors, generated twice)', gen.nondet === 0, `${gen.nondet} mismatches`);
  check('every room reachable + doors mirrored + one start/exit + >=1 treasure (600 floors)', gen.bad.length === 0, gen.bad.length ? gen.bad.slice(0, 3).join(' | ') : `rooms per floor ${gen.min}-${gen.max}`);
  check('room count within 8-12', gen.min >= 8 && gen.max <= 12, `${gen.min}-${gen.max}`);
  check('layouts vary between seeds', gen.unique >= gen.n * 0.95, `${gen.unique}/${gen.n} unique`);
  check('all non-test templates get used', gen.templates >= 10, `${gen.templates} templates seen`);

  // ---------------------------------------------------------------- seeded load
  let s = await S();
  const expected = await H((g, seed) => g.generate(seed, 1), SEED);
  check('?seed= is used and floor 1 matches the generator', s.dungeon.seed === SEED && s.dungeon.floor === 1 && sig(s.dungeon.rooms) === sig(expected.rooms), `seed=${s.dungeon.seed} rooms=${s.dungeon.roomCount}`);
  check('start room: type start, no enemies, doors open, minimap drawn', s.dungeon.roomType === 'start' && s.enemies.length === 0 && !s.dungeon.doorsLocked && s.ui.minimapRooms >= 2, `minimap rooms=${s.ui.minimapRooms}`);
  await page.keyboard.press('F3');
  await sleep(150);
  await page.screenshot({ path: `${OUT}/m1-01-start-minimap-debug.png` });
  await page.keyboard.press('F3');
  await load(`seed=${SEED}`);
  const s2 = await S();
  check('reloading with the same seed gives the same floor', sig(s2.dungeon.rooms) === sig(s.dungeon.rooms));
  await load('seed=4243');
  const s3 = await S();
  check('a different seed gives a different floor', sig(s3.dungeon.rooms) !== sig(s.dungeon.rooms));
  await load(`seed=${SEED}`);
  s = await S();

  // ---------------------------------------------------------------- walk through a door from the start room
  const start = roomOf(s, s.dungeon.roomId);
  const dir0 = ['e', 's', 'w', 'n'].find((d) => start.doors[d] >= 0);
  const target0 = start.doors[dir0];
  const sDoor = await walkThrough(dir0);
  const entry = { n: [12, 1], s: [12, 13], w: [1, 7], e: [23, 7] }[OPP[dir0]];
  check('walking through an open door changes room and enters at the opposite side', sDoor.dungeon.roomId === target0 && Math.abs(sDoor.player.x - (entry[0] + 0.5) * 32) < 40 && Math.abs(sDoor.player.y - (entry[1] + 0.5) * 32) < 40, `dir ${dir0}: room ${s.dungeon.roomId} -> ${sDoor.dungeon.roomId} (expected ${target0}), player ${f(sDoor.player.x)},${f(sDoor.player.y)}`);
  check('visited rooms tracked', sDoor.dungeon.visitedRooms.includes(target0) && sDoor.dungeon.visitedRooms.includes(0));

  // ---------------------------------------------------------------- combat room: doors lock, melee, unlock
  const combat = s.dungeon.rooms.find((r) => r.type === 'combat');
  await H((g, id) => g.gotoRoom(id), combat.id);
  await sleep(100);
  let sc = await S();
  check('entering an uncleared combat room locks its doors and spawns enemies', sc.dungeon.roomId === combat.id && sc.dungeon.doorsLocked && sc.enemies.length > 0, `enemies=${sc.enemies.length} locked=${sc.dungeon.doorsLocked}`);
  const cdir = ['e', 's', 'w', 'n'].find((d) => combat.doors[d] >= 0);
  await H((g) => g.setEnemyChase(false));
  const sLocked = await walkThrough(cdir);
  check('locked door blocks the player', sLocked.dungeon.roomId === combat.id && sLocked.player.x > 20 && sLocked.player.x < 780 && sLocked.player.y > 20 && sLocked.player.y < 460, `room ${sLocked.dungeon.roomId}, player ${f(sLocked.player.x)},${f(sLocked.player.y)}`);
  await page.screenshot({ path: `${OUT}/m1-02-combat-locked.png` });

  // melee: stand next to the first enemy, facing it, swing with J until it dies
  await sleep(700); // spawn grace
  sc = await S();
  const target = sc.enemies[0];
  const nBefore = sc.enemies.length;
  await H((g, x, y) => g.teleportPlayer(x, y), target.x - 30, target.y);
  await page.keyboard.down('KeyD'); await sleep(30); await page.keyboard.up('KeyD');
  await H((g, x, y) => g.teleportPlayer(x, y), target.x - 30, target.y);
  let swings = 0;
  for (let i = 0; i < 12; i++) {
    const cur = await S();
    if (!cur.enemies.some((e) => e.id === target.id)) break;
    const me = cur.enemies.find((e) => e.id === target.id);
    await H((g, x, y) => g.teleportPlayer(x, y), me.x - 30, me.y);
    await page.keyboard.press(i % 2 ? 'KeyZ' : 'KeyJ');
    swings++;
    await sleep(320);
  }
  const sAfterMelee = await S();
  check('melee attack (J / Z) damages and kills an enemy', !sAfterMelee.enemies.some((e) => e.id === target.id) && sAfterMelee.enemies.length === nBefore - 1, `${target.type} hp ${target.hp} killed in ${swings} swings`);
  check('doors stay locked while enemies remain', nBefore - 1 === 0 || sAfterMelee.dungeon.doorsLocked);
  await H((g) => g.killAllEnemies());
  await sleep(80);
  sc = await S();
  check('clearing the room unlocks the doors and marks it cleared', !sc.dungeon.doorsLocked && sc.dungeon.clearedRooms.includes(combat.id) && sc.enemies.length === 0);
  const nb = combat.doors[cdir];
  const sOut = await walkThrough(cdir);
  check('after clearing, the door works', sOut.dungeon.roomId === nb, `room ${combat.id} -> ${sOut.dungeon.roomId} (expected ${nb})`);
  await H((g, id) => g.gotoRoom(id), combat.id);
  await sleep(60);
  sc = await S();
  check('re-entering a cleared room: no enemies, doors open', sc.enemies.length === 0 && !sc.dungeon.doorsLocked);

  // ---------------------------------------------------------------- ranged enemy fires bolts
  const ranged = s.dungeon.rooms.find((r) => r.type === 'combat' && r.id !== combat.id);
  await H((g) => g.setEnemyChase(true));
  await H((g, id) => g.gotoRoom(id), ranged.id);
  await H((g) => { g.teleportPlayer(400, 240); g.setHp(99); });
  let maxBolts = 0;
  for (let i = 0; i < 60; i++) { const st = await S(); maxBolts = Math.max(maxBolts, st.bolts); if (st.player.dead) break; if (maxBolts > 0) break; await sleep(100); }
  check('ranged enemy (scribe) fires ink bolts', maxBolts > 0, `bolts seen=${maxBolts}`);
  await H((g) => g.killAllEnemies());

  // ---------------------------------------------------------------- treasure page pickup
  const tr = s.dungeon.rooms.find((r) => r.type === 'treasure');
  await H((g, id) => g.gotoRoom(id), tr.id);
  await sleep(60);
  const pagePos = await H((g) => g.pageTile());
  await page.screenshot({ path: `${OUT}/m1-03-treasure.png` });
  await H((g, x, y) => g.teleportPlayer(x, y), pagePos.x, pagePos.y);
  await sleep(120);
  let st = await S();
  check('treasure room page pickup counts in HUD state', st.dungeon.pages === 1, `pages=${st.dungeon.pages}`);
  // M2: the treasure page opens a pick-1-of-3 card choice (game paused) — take card 1 to continue
  if (st.cards?.choice?.open) { await sleep(350); await page.keyboard.press('Digit1'); await sleep(80); await page.keyboard.press('Enter'); await sleep(80); }
  await H((g, id) => g.gotoRoom(id), tr.id);
  await H((g, x, y) => g.teleportPlayer(x, y), pagePos.x, pagePos.y);
  await sleep(120);
  st = await S();
  check('page can only be taken once', st.dungeon.pages === 1, `pages=${st.dungeon.pages}`);

  // ---------------------------------------------------------------- exit + floor transition
  const exitRoom = s.dungeon.rooms.find((r) => r.type === 'exit');
  await H((g, id) => g.gotoRoom(id), exitRoom.id);
  await sleep(60);
  st = await S();
  check('exit room is guarded (locked, has enemies)', st.dungeon.doorsLocked && st.enemies.length > 0 && !st.dungeon.exitActive, `enemies=${st.enemies.map((e) => e.type).join(',')}`);
  const xPos = await H((g) => g.exitTile());
  await H((g, x, y) => g.teleportPlayer(x, y), xPos.x, xPos.y);
  await sleep(150);
  check('stairs do nothing until the exit room is cleared', (await S()).dungeon.floor === 1);
  await H((g, x, y) => g.teleportPlayer(x, y), xPos.x - 60, xPos.y);
  await H((g) => g.killAllEnemies());
  await sleep(60);
  st = await S();
  check('clearing the exit room opens the stairs', st.dungeon.exitActive === true);
  // M2: the floor guardian offers a card choice (game paused) — take card 1 to continue
  if (st.cards?.choice?.open) { await sleep(350); await page.keyboard.press('Digit1'); await sleep(80); await page.keyboard.press('Enter'); await sleep(80); st = await S(); }
  const hpCarry = st.player.hp;
  await H((g, x, y) => g.teleportPlayer(x, y), xPos.x - 60, xPos.y);
  await page.keyboard.down('KeyD'); 
  try { await page.waitForFunction(() => window.__GAME_STATE__.dungeon.floor === 2, null, { polling: 'raf', timeout: 2000 }); } catch {}
  await page.keyboard.up('KeyD');
  await sleep(100);
  const f2 = await S();
  const exp2 = await H((g, seed) => g.generate(seed, 2), SEED);
  check('walking onto open stairs goes to floor 2 with the seed-derived layout', f2.dungeon.floor === 2 && f2.dungeon.roomType === 'start' && sig(f2.dungeon.rooms) === sig(exp2.rooms) && f2.dungeon.floorSeed !== s.dungeon.floorSeed, `floor=${f2.dungeon.floor} rooms=${f2.dungeon.roomCount}`);
  check('pages and HP carry over to the next floor', f2.dungeon.pages === 1 && f2.player.hp === hpCarry && f2.dungeon.visitedRooms.length === 1, `pages=${f2.dungeon.pages} hp=${f2.player.hp}`);
  await page.screenshot({ path: `${OUT}/m1-04-floor2.png` });

  // ---------------------------------------------------------------- death returns to floor 1
  const c2 = f2.dungeon.rooms.find((r) => r.type === 'combat');
  await H((g, id) => g.gotoRoom(id), c2.id);
  await H((g) => g.setHp(1));
  await sleep(700);
  await H((g) => { const p = window.__GAME_STATE__.player; g.teleportEnemy(p.x, p.y); });
  try { await page.waitForFunction(() => window.__GAME_STATE__.player.dead, null, { polling: 'raf', timeout: 3000 }); } catch {}
  const sDead = await S();
  check('dying in the dungeon shows the death state', sDead.player.dead && sDead.ui.deathOverlayVisible && sDead.dungeon.floor === 2);
  await page.keyboard.press('Enter');
  await sleep(150);
  const sR = await S();
  check('restart after death returns to floor 1 (same ?seed), HP full, pages 0', sR.dungeon.floor === 1 && !sR.player.dead && sR.player.hp === sR.player.maxHp && sR.dungeon.pages === 0 && sig(sR.dungeon.rooms) === sig(s.dungeon.rooms) && sR.dungeon.visitedRooms.join() === '0', `floor=${sR.dungeon.floor} hp=${sR.player.hp} pages=${sR.dungeon.pages}`);

  // ---------------------------------------------------------------- walk every door of two whole floors
  for (const seed of [7, 99]) {
    await load(`seed=${seed}`);
    let cur = await S();
    const rooms = cur.dungeon.rooms;
    await H((g) => g.setEnemyChase(false));
    let edges = 0, okEdges = 0;
    const bad = [];
    for (const r of rooms) {
      for (const d of ['n', 'e', 's', 'w']) {
        if (r.doors[d] < 0) continue;
        await H((g, id) => g.gotoRoom(id), r.id);
        await H((g) => g.killAllEnemies());
        await sleep(30);
        if ((await S()).cards?.choice?.open) { await sleep(350); await page.keyboard.press('Digit1'); await sleep(60); await page.keyboard.press('Enter'); await sleep(60); } // M2 guardian reward
        const after = await walkThrough(d);
        edges++;
        if (after.dungeon.roomId === r.doors[d]) okEdges++; else bad.push(`${r.id}.${d}->${after.dungeon.roomId}`);
      }
    }
    check(`seed ${seed}: every door on the floor can be walked through (${edges} door sides)`, okEdges === edges && edges > 0, bad.slice(0, 5).join(' '));
  }

  // ---------------------------------------------------------------- pathfinding around walls
  await load('mode=feel&room=test_pathfind');
  await H((g) => g.teleportPlayer(7.5 * 32, 7.5 * 32));
  await H((g) => g.teleportEnemy(12.5 * 32, 7.5 * 32));
  const t0 = Date.now();
  let reached = false, minDist = 1e9, maxDy = 0;
  while (Date.now() - t0 < 14000) {
    const cur = await S();
    const d = Math.hypot(cur.enemy.x - cur.player.x, cur.enemy.y - cur.player.y);
    minDist = Math.min(minDist, d);
    maxDy = Math.max(maxDy, Math.abs(cur.enemy.y - 240));
    if (cur.player.hp < cur.player.maxHp) { reached = true; break; }
    await sleep(100);
  }
  check('pathfinding: enemy escapes a U-shaped wall and reaches the player', reached, `${((Date.now() - t0) / 1000).toFixed(1)}s, detour |dy| up to ${f(maxDy)}px, min dist ${f(minDist)}`);
  await page.screenshot({ path: `${OUT}/m1-05-pathfind.png` });

  await load('mode=feel');
  await H((g) => g.teleportPlayer(320, 256));
  await H((g) => g.teleportEnemy(480, 256));
  const t1 = Date.now();
  let reached2 = false;
  while (Date.now() - t1 < 8000) {
    const cur = await S();
    if (cur.player.hp < cur.player.maxHp) { reached2 = true; break; }
    await sleep(100);
  }
  check('pathfinding: enemy goes around the M0 pillar (was stuck before M1)', reached2, `${((Date.now() - t1) / 1000).toFixed(1)}s`);
} catch (err) {
  check('dungeon playtest ran without exception', false, String(err?.stack ?? err));
} finally {
  await browser.close();
  await server.close();
}

check('no console errors / page errors / failed requests (dungeon)', consoleErrors.length === 0, consoleErrors.join(' | '));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} dungeon checks passed. Screenshots in ${OUT}/`);
if (failed.length) exitCode = 1;
process.exit(exitCode);
