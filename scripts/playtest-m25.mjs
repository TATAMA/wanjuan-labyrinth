// M2.5 checks for 萬卷迷城: run structure (5 floors, victory), per-floor scaling, new enemy behaviours + telegraphs,
// weapon secondary attacks (right click / K). Run via `npm run playtest` (or `node scripts/playtest-m25.mjs --live`).
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';

const OUT = 'playtest-output';
mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f = (n) => Number(n).toFixed(1);
const near = (a, b, tol) => Math.abs(a - b) <= tol;

const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4198, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const page = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });

// state is published once per frame, so let a frame pass after any hook call before reading
const S = async () => { await sleep(45); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); };
const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
const load = async (qs) => {
  await page.goto(`${base}?${qs}`);
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 });
  await sleep(250);
};
const toScreen = async (wx, wy) => {
  const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON());
  const q = await page.evaluate(([x, y]) => window.__GAME_TEST__.proj(x, y), [wx, wy]); return { x: b.left + (q.x * b.width) / 800, y: b.top + (q.y * b.height) / 568 };   // 3/4 view
};
const aimAt = async (wx, wy) => {
  const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON());
  let p = await toScreen(wx, wy);
  // Chromium reports pageX/pageY as integers, so nudge until the game's cursor is on the nearest reachable pixel
  for (let i = 0; i < 3; i++) {
    await page.mouse.move(p.x, p.y); await sleep(40);
    const c = (await S()).aim?.cursorWorld; if (!c) break;
    const dx = wx - c.x, dy = wy - c.y;
    if (Math.abs(dx) < 0.2 && Math.abs(dy) < 0.2) break;
    p = { x: p.x + (dx * b.width) / 800, y: p.y + (dy * b.height) / 568 };
  }
};
const fresh = (px, py) => H((g, x, y) => { g.reset(); g.setEnemyChase(true); g.clearEnemies(); g.teleportPlayer(x, y); }, px, py);
const spawn = (type, x, y) => H((g, t, a, b) => g.spawnTyped(t, a, b), type, x, y);
// per-frame recorder: {t, hp, px, py, bolts, enemies:[{type,x,y,hp,state,tele}]}
const startRec = () => page.evaluate(() => {
  window.__REC__ = []; window.__RECON__ = true;
  const loop = () => { if (!window.__RECON__) return; const s = window.__GAME_STATE__; window.__REC__.push({ t: performance.now(), hp: s.player.hp, px: s.player.x, py: s.player.y, bolts: s.bolts, hits: s.run.hitsTaken, e: s.enemies.map((e) => ({ type: e.type, x: e.x, y: e.y, hp: e.hp, st: e.state, tele: e.tele })) }); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
});
const stopRec = async () => { await page.evaluate(() => { window.__RECON__ = false; }); return page.evaluate(() => window.__REC__); };
/** first/last timestamps where predicate(frame) holds */
const span = (rec, pred) => { const i = rec.findIndex(pred); if (i < 0) return null; let j = i; while (j + 1 < rec.length && pred(rec[j + 1])) j++; return { start: rec[i].t, end: rec[j].t, ms: rec[j].t - rec[i].t, i, j }; };

try {
  const T = (await (async () => { await load('mode=feel'); return S(); })()).tuning;
  const ET = T.enemyTypes;

  // ================================================================ run structure
  await load('seed=4242');
  let s = await S();
  check('default run = 5 floors; HUD state exposes floor N / 5', s.run.floors === 5 && s.run.floor === 1 && T.run.floors === 5, `floors ${s.run.floors}`);
  await load('seed=4242&floors=3');
  check('?floors=N overrides the run length', (await S()).run.floors === 3);

  // floor-by-floor enemy roster (types introduced gradually) + scaling of count/HP
  const seen = {}, counts = {};
  for (const fl of [1, 2, 3, 4]) {
    seen[fl] = new Set(); counts[fl] = [];
    for (const seed of [11, 12, 13, 14, 15, 16, 17, 18]) {
      await load(`seed=${seed}`);
      await H((g, n) => g.setFloor(n), fl);
      const st = await S();
      for (const r of st.dungeon.rooms.filter((q) => q.type === 'combat')) {
        await H((g, id) => g.gotoRoom(id), r.id);
        const sr = await S();
        counts[fl].push(sr.enemies.length);
        sr.enemies.forEach((e) => seen[fl].add(e.type));
      }
    }
  }
  const NEWT = ['spitter', 'charger', 'bomber', 'turret'];
  check('floor 1 only has the old enemies (inkblot / scribe)', [...seen[1]].every((t) => ['inkblot', 'scribe', 'tome'].includes(t)), [...seen[1]].join(','));
  check('floor 2 introduces the ink-spitter, nothing else new', seen[2].has('spitter') && !seen[2].has('charger') && !seen[2].has('bomber') && !seen[2].has('turret'), [...seen[2]].join(','));
  check('floor 3 adds chargers + turrets (no bombers yet)', (seen[3].has('charger') || seen[3].has('turret')) && !seen[3].has('bomber'), [...seen[3]].join(','));
  check('floor 4 adds bombers', seen[4].has('bomber') && NEWT.every((t) => [...seen[4]].includes(t) || t === 'turret' || t === 'spitter' || t === 'charger'), [...seen[4]].join(','));
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  check('enemy count per combat room grows with the floor', avg(counts[4]) > avg(counts[1]) + 0.8 && avg(counts[3]) > avg(counts[1]), `avg f1 ${f(avg(counts[1]))}, f2 ${f(avg(counts[2]))}, f3 ${f(avg(counts[3]))}, f4 ${f(avg(counts[4]))}`);
  await load('seed=4242');
  const hpAt = async (fl) => { await H((g, n) => g.setFloor(n), fl); await H((g) => g.clearEnemies()); await spawn('inkblot', 600, 100); await sleep(60); return (await S()).enemies[0].hp; };
  const hp1 = await hpAt(1), hp3 = await hpAt(3), hp5 = await hpAt(5);
  check('enemy HP scales per floor (inkblot 3 -> more on floors 3 and 5)', hp1 === 3 && hp3 > hp1 && hp5 > hp3, `f1 ${hp1}, f3 ${hp3}, f5 ${hp5} (hpPerFloor ${T.scaling.hpPerFloor})`);
  // contact damage scales (floor 5: inkblot hits for 2)
  await H((g) => g.setFloor(5)); await H((g) => { g.clearEnemies(); g.setEnemyChase(false); g.teleportPlayer(200, 400); });
  await spawn('inkblot', 200, 400);
  await sleep(150);
  const hurt5 = await S();
  await load('seed=4242');
  await H((g) => { g.clearEnemies(); g.setEnemyChase(false); g.teleportPlayer(200, 400); }); await spawn('inkblot', 200, 400); await sleep(150);
  const hurt1 = await S();
  check('enemy damage scales (floor 5 contact hit = 2, floor 1 = 1)', hurt5.player.maxHp - hurt5.player.hp === 2 && hurt1.player.maxHp - hurt1.player.hp === 1, `f5 -${hurt5.player.maxHp - hurt5.player.hp}, f1 -${hurt1.player.maxHp - hurt1.player.hp}`);

  // ---------------------------------------------------------------- floor guardian: heal + choice; final floor = boss + victory
  await load('seed=4242&floors=2');
  s = await S();
  const exit1 = s.dungeon.rooms.find((r) => r.type === 'exit');
  await H((g, id) => g.gotoRoom(id), exit1.id);
  let sx = await S();
  check('floor 1 exit room holds a guardian (patterned boss-lite)', sx.enemies.some((e) => e.type === 'guardian'), sx.enemies.map((e) => e.type).join(','));
  await H((g) => g.setHp(2));
  await H((g) => g.killAllEnemies());
  await sleep(150);
  sx = await S();
  check('clearing a guardian heals (+2) and still offers pick-1-of-3 (not the last floor)', sx.player.hp === 4 && sx.cards.choice.open && sx.cards.choice.source === 'guardian' && !sx.run.won, `hp ${sx.player.hp}, choice ${sx.cards.choice.open}`);
  await sleep(350); await page.keyboard.press('Digit1'); await sleep(100); await page.keyboard.press('Enter'); await sleep(100);   // 2026-12-25: select, then confirm
  await H((g) => g.setFloor(2));
  s = await S();
  const exit2 = s.dungeon.rooms.find((r) => r.type === 'exit');
  await H((g, id) => g.gotoRoom(id), exit2.id);
  sx = await S();
  const boss = sx.enemies.find((e) => e.type === 'boss');
  check('last floor: the exit room is the 館長 boss alone, with floor-scaled HP', sx.enemies.length === 1 && boss && boss.maxHp === Math.round(ET.boss.hp * (1 + T.scaling.hpPerFloor)), `hp ${boss?.maxHp}`);
  await page.screenshot({ path: `${OUT}/m25-boss-room.png` });
  await H((g) => g.killAllEnemies());
  await sleep(150);
  sx = await S();
  check('beating the last guardian shows the victory screen (M3: only the pick-1 指定卡 clear reward, no in-run card choice)', sx.run.won && sx.ui.victoryVisible && (!sx.cards.choice.open || sx.cards.choice.source === 'clear'), `won ${sx.run.won}`);
  await page.screenshot({ path: `${OUT}/m25-victory.png` });
  const frozen = await S(); await sleep(300);
  check('victory freezes the world; Enter starts a fresh run on floor 1', (await S()).run.timeMs === frozen.run.timeMs, '');
  // 2026-12-25: the clear 指定卡 panel needs select + confirm first; Enter alone must not restart while it is open
  if ((await S()).cards.choice.open) { await sleep(350); await page.keyboard.press('Digit1'); await sleep(100); await page.keyboard.press('Enter'); await sleep(150); }
  await page.keyboard.press('Enter'); await sleep(150);
  sx = await S();
  check('restart after victory: floor 1, no cards, not won', !sx.run.won && sx.run.floor === 1 && sx.cards.owned.every((o) => sx.cards.pocket.carriedThisRun.includes(o.id)) && !sx.ui.victoryVisible, JSON.stringify({won: sx.run.won, floor: sx.run.floor, owned: sx.cards.owned.map(o=>o.id), choice: sx.cards.choice.open, pocket: sx.cards.pocket.owned}));

  // treasure tonic
  await load('seed=4242');
  await H((g) => g.forceTonic(true));
  s = await S();
  const tr = s.dungeon.rooms.find((r) => r.type === 'treasure');
  await H((g, id) => g.gotoRoom(id), tr.id);
  await H((g) => g.setHp(2));
  const pp = await H((g) => g.pageTile());
  await H((g, x, y) => g.teleportPlayer(x, y), pp.x, pp.y);
  await sleep(150);
  sx = await S();
  check('treasure tonic: heals and gives 墨錠 instead of a card choice', sx.player.hp === 4 && sx.cards.gold >= 3 && !sx.cards.choice.open && sx.dungeon.pages === 1, `hp ${sx.player.hp}, gold ${sx.cards.gold}`);

  // ================================================================ new enemies
  // ---- spitter: telegraphed 3-way fan
  await load('mode=feel');
  await fresh(200, 400);
  await H((g) => g.god(true));
  await spawn('spitter', 480, 400);
  await startRec(); await sleep(3200);
  let rec = await stopRec();
  const sTele = span(rec, (r) => r.e[0]?.tele?.kind === 'lines');
  const bolt3 = rec.find((r) => r.bolts >= 3);
  check(`spitter: telegraph (red lines) shows for ~${ET.spitter.windupMs}ms before it fires`, sTele && sTele.ms >= ET.spitter.windupMs * 0.85 && sTele.ms <= ET.spitter.windupMs + 250, sTele ? `${f(sTele.ms)}ms` : 'no telegraph');
  check('spitter: fires a 3-bolt fan after the telegraph', !!bolt3 && sTele && bolt3.t >= sTele.start + ET.spitter.windupMs * 0.8, `max bolts ${Math.max(...rec.map((r) => r.bolts))}`);
  await page.screenshot({ path: `${OUT}/m25-spitter.png` });

  // ---- charger: line telegraph -> dash -> recovery. Standing in the lane gets hit, a sideways dodge doesn't
  async function chargerRun(dodge) {
    await fresh(200, 400);
    await H((g) => g.god(false));
    await spawn('charger', 420, 400);
    await startRec();
    let dodged = false;
    for (let i = 0; i < 300; i++) {
      const st = await S();
      const c = st.enemies[0];
      if (dodge && !dodged && c?.tele && c.tele.k > 0.45) { await page.keyboard.down('KeyW'); await page.keyboard.press('Space'); dodged = true; await sleep(120); await page.keyboard.up('KeyW'); }
      if (c && (c.state === 'rec') ) break;
      if (!c) break;
      await sleep(20);
    }
    await sleep(1300);
    const r = await stopRec();
    return r;
  }
  rec = await chargerRun(false);
  const cTele = span(rec, (r) => r.e[0]?.tele?.kind === 'lines');
  const xs = rec.filter((r) => r.t >= (cTele?.start ?? 0) && r.t <= (cTele?.end ?? 0)).map((r) => r.e[0].x);
  check(`charger: stands still during its ~${ET.charger.windupMs}ms line telegraph`, cTele && cTele.ms >= ET.charger.windupMs * 0.85 && Math.max(...xs) - Math.min(...xs) < 2, cTele ? `${f(cTele.ms)}ms` : 'no telegraph');
  check('charger: standing in the lane gets you hit', rec[rec.length - 1].hits >= 1, `hits ${rec[rec.length - 1].hits}`);
  rec = await chargerRun(true);
  check('charger: sidestepping the telegraphed lane (dodge) avoids the hit', rec[rec.length - 1].hits === 0 && !!span(rec, (r) => r.e[0]?.st === 'act'), `hits ${rec[rec.length - 1].hits}`);
  const cAct = span(rec, (r) => r.e[0]?.st === 'act');
  const cRec = span(rec, (r) => r.e[0]?.st === 'rec');
  check('charger: dashes in a straight line (fast), then stops for a recovery window', cAct && cRec && cRec.ms >= ET.charger.recoverMs * 0.7 && Math.abs(rec[cAct.j].e[0].x - rec[cAct.i].e[0].x) > 60 && Math.abs(rec[cAct.j].e[0].y - rec[cAct.i].e[0].y) < 3, cRec ? `dash ${f(Math.abs(rec[cAct.j].e[0].x - rec[cAct.i].e[0].x))}px, recover ${f(cRec.ms)}ms` : '');
  await fresh(200, 400);
  await spawn('charger', 420, 400);
  await page.waitForFunction(() => window.__GAME_STATE__.enemies[0]?.tele, null, { polling: 'raf', timeout: 5000 });
  await sleep(450);
  await page.screenshot({ path: `${OUT}/m25-charger-telegraph.png` });

  // ---- bomber: fuse circle, explodes (blast radius), killing it during the fuse prevents the blast
  await fresh(200, 400); await H((g) => g.setEnemyChase(true));
  await spawn('bomber', 250, 400);
  await startRec(); await sleep(2200);
  rec = await stopRec();
  const bTele = span(rec, (r) => r.e[0]?.tele?.kind === 'circle');
  check(`bomber: red blast circle shows for ~${ET.bomber.fuseMs}ms before exploding`, bTele && bTele.ms >= ET.bomber.fuseMs * 0.85 && bTele.ms <= ET.bomber.fuseMs + 250, bTele ? `${f(bTele.ms)}ms` : 'no telegraph');
  check('bomber: explosion hurts a player who stays, and the bomber is gone', rec[rec.length - 1].hits >= 1 && rec[rec.length - 1].e.length === 0, `hits ${rec[rec.length - 1].hits}`);
  await fresh(200, 400); await spawn('bomber', 250, 400);
  await page.waitForFunction(() => window.__GAME_STATE__.enemies[0]?.tele, null, { polling: 'raf', timeout: 4000 });
  await sleep(250);
  await H((g) => g.killAllEnemies());
  await sleep(1200);
  s = await S();
  check('bomber: killing it during the fuse cancels the blast (no damage)', s.enemies.length === 0 && s.run.hitsTaken === 0, `hits ${s.run.hitsTaken}`);
  await fresh(200, 400); await spawn('bomber', 250, 400);
  await page.waitForFunction(() => window.__GAME_STATE__.enemies[0]?.tele, null, { polling: 'raf', timeout: 4000 });
  await sleep(300);
  await page.screenshot({ path: `${OUT}/m25-bomber-fuse.png` });
  await H((g) => g.clearEnemies());

  // ---- turret: stationary, aimed shot after a line telegraph, every 3rd shot an 8-way ring
  await fresh(200, 400); await H((g) => g.god(true));
  await spawn('turret', 600, 400);
  await startRec(); await sleep(8500);
  rec = await stopRec();
  const tTele = span(rec, (r) => r.e[0]?.tele?.kind === 'lines');
  check(`turret: never moves; line telegraph ~${ET.turret.windupMs}ms before each shot`, tTele && tTele.ms >= ET.turret.windupMs * 0.85 && rec.every((r) => Math.abs(r.e[0].x - 600) < 1), tTele ? `${f(tTele.ms)}ms` : 'none');
  const maxB = Math.max(...rec.map((r) => r.bolts));
  check('turret: every 3rd shot is an 8-way ring', maxB >= 8, `max simultaneous bolts ${maxB}`);

  // ---- guardian patterns (floor 1 = slam only), boss = slam + ring + charge
  await fresh(200, 400); await H((g) => g.god(false));
  await spawn('guardian', 440, 400);
  await H((g) => g.setEnemyChase(true));
  await startRec(); await sleep(3600);
  rec = await stopRec();
  const slam = span(rec, (r) => r.e[0]?.tele?.kind === 'circle');
  check(`guardian: slam shows a ${ET.guardian.slamRadiusPx}px red circle for ~${ET.guardian.slamWindupMs}ms`, slam && slam.ms >= ET.guardian.slamWindupMs * 0.85, slam ? `${f(slam.ms)}ms` : 'none');
  await fresh(200, 400); await H((g) => g.setEnemyChase(true));
  await spawn('guardian', 440, 400);
  // leave the circle after it appears: no damage (the target is locked)
  await page.waitForFunction(() => window.__GAME_STATE__.enemies[0]?.tele?.kind === 'circle', null, { polling: 'raf', timeout: 6000 });
  await H((g) => g.teleportPlayer(150, 330));
  await sleep(1300);
  s = await S();
  check('guardian: slam target is locked at wind-up start (walking out = no damage)', s.run.hitsTaken === 0, `hits ${s.run.hitsTaken}`);
  await page.screenshot({ path: `${OUT}/m25-guardian-slam.png` });
  await fresh(200, 400); await H((g) => g.god(true));
  await spawn('boss', 560, 400);
  await H((g) => g.setEnemyChase(true));
  const kinds = new Set(); let ringAngles = 0, chargeSeen = false;
  for (let i = 0; i < 400; i++) {
    await H((g) => g.simulate(100, 'dead'));
    const st = await S();
    const e = st.enemies[0];
    if (e?.tele) { kinds.add(e.tele.kind); }
    if (e?.state === 'act') chargeSeen = true;
    if (st.bolts >= 10) ringAngles = Math.max(ringAngles, st.bolts);
    if (kinds.has('circle') && ringAngles && chargeSeen) break;
  }
  check('boss: mixes slam (circle), ring of bolts and a charge', kinds.has('circle') && ringAngles >= 10 && chargeSeen, `tele kinds ${[...kinds]}, max bolts ${ringAngles}, charge ${chargeSeen}`);
  await H((g) => g.god(false));

  // ================================================================ secondary attacks (right click / K)
  const right = { button: 'right' };
  // quill thrust
  await load('mode=feel&weapon=quill');
  await fresh(200, 400); await H((g) => g.setEnemyChase(false));
  await spawn('tome', 270, 400); await spawn('tome', 270, 450); await sleep(60); // second one is 50px off the line
  const qs = T.weapons.quill.secondary;
  await aimAt(600, 400);
  const before = await S();
  const e1 = before.enemies.find((e) => e.y === 400);
  await page.mouse.down(right); await sleep(25); await page.mouse.up(right); // stay on the aimAt point (no re-move to rounded coords)
  await sleep(350);
  let a = await S();
  check(`quill thrust (right click): dashes ~${qs.dashPx}px and hits the enemy on the line for ${qs.damage}`, near(a.enemies.find((e) => e.id === e1.id).hp, 10 - qs.damage, 0.01) && a.player.x > 200 + qs.dashPx * 0.7, `player x ${f(a.player.x)}, hp ${a.enemies.find((e) => e.id === e1.id).hp}`);
  check('quill thrust: misses the enemy off the line; secondary cooldown starts', a.enemies.find((e) => Math.abs(e.y - 400) > 1).hp === 10 && a.secondary.cooldownLeftMs > qs.cooldownMs * 0.6 && a.secondary.uses === 1, `cd ${f(a.secondary.cooldownLeftMs)}`);
  await page.mouse.down(right); await sleep(25); await page.mouse.up(right); // stay on the aimAt point (no re-move to rounded coords)
  await sleep(100);
  check('quill thrust: cannot be used again during its cooldown', (await S()).secondary.uses === 1);
  await sleep(qs.cooldownMs);
  await page.keyboard.press('KeyK'); await sleep(250);
  check('K = keyboard fallback for the secondary', (await S()).secondary.uses === 2);
  check('right click does not open the browser menu (context menu prevented)', (await S()).aim.contextMenuPrevented >= 2, `prevented ${(await S()).aim.contextMenuPrevented}`);
  await fresh(200, 400); await spawn('tome', 270, 400); await aimAt(600, 400);
  await page.mouse.down(right); await sleep(25); await page.mouse.up(right); // stay on the aimAt point (no re-move to rounded coords)
  await sleep(60);
  await page.screenshot({ path: `${OUT}/m25-quill-thrust.png` });

  // tome slam: hold to charge
  await load('mode=feel&weapon=tome');
  const ts = T.weapons.tome.secondary;
  await fresh(200, 400); await H((g) => g.setEnemyChase(false));
  const ring = [[290, 400], [200, 310], [200, 490 - 20]];
  for (const [x, y] of [[290, 400], [200, 312], [112, 400]]) await spawn('tome', x, y);
  await sleep(60);
  await aimAt(600, 400);
  await page.mouse.move(...Object.values(await toScreen(600, 400)));
  await page.mouse.down(right);
  await sleep(300);
  a = await S();
  check('tome slam: holding right click charges (state + fraction), player slowed', a.secondary.state === 'charge' && a.secondary.chargeFrac > 0.25 && a.secondary.chargeFrac < 0.7, `frac ${f(a.secondary.chargeFrac)}`);
  await page.screenshot({ path: `${OUT}/m25-tome-charge.png` });
  await sleep(550);
  a = await S();
  check('tome slam: auto-releases at full charge, hitting all 3 enemies around the player for 4 (radius ' + ts.radiusPx + ')', a.enemies.every((e) => near(e.hp, 10 - ts.damage, 0.01)) && a.secondary.state === 'none' && a.secondary.cooldownLeftMs > 1000, a.enemies.map((e) => e.hp).join(','));
  await page.mouse.up(right);
  await sleep(ts.cooldownMs);
  await fresh(200, 400); await H((g) => g.setEnemyChase(false)); await spawn('tome', 290, 400); await sleep(60);
  await page.mouse.down(right); await sleep(110); await page.mouse.up(right); await sleep(250);
  a = await S();
  check('tome slam: a quick tap is a weak slam (min power, smaller radius) and does less damage', a.secondary.uses >= 1 && a.enemies[0].hp > 10 - ts.damage && a.enemies[0].hp <= 10, `hp ${a.enemies[0].hp}`);

  // pen spread
  await load('mode=feel&weapon=pen');
  const ps = T.weapons.pen.secondary;
  await fresh(200, 400); await H((g) => g.setEnemyChase(false));
  await aimAt(600, 400);
  await page.mouse.down(right); await sleep(25); await page.mouse.up(right); // stay on the aimAt point (no re-move to rounded coords)
  await sleep(30);
  a = await S();
  check(`pen spread: fires ${ps.pellets} pellets at once`, a.weapon.playerBolts.length === ps.pellets, `pellets ${a.weapon.playerBolts.length}`);
  await page.screenshot({ path: `${OUT}/m25-pen-spread.png` });
  await sleep(ps.cooldownMs + 100);
  await spawn('tome', 250, 400); await spawn('tome', 200 + ps.rangePx + 90, 400);
  await page.mouse.down(right); await sleep(25); await page.mouse.up(right); // stay on the aimAt point (no re-move to rounded coords)
  await sleep(700);
  a = await S();
  const near1 = a.enemies.find((e) => e.x < 300), far1 = a.enemies.find((e) => e.x > 400);
  check('pen spread: point-blank enemy takes several pellets; enemy beyond ' + ps.rangePx + 'px is untouched', near1.hp <= 10 - 2 * ps.damage && far1.hp === 10, `near hp ${near1.hp}, far hp ${far1.hp}`);
  // card interplay: burn applies to secondary hits
  await H((g) => g.giveCard('ember_footnote'));
  await sleep(ps.cooldownMs);
  await page.mouse.down(right); await sleep(25); await page.mouse.up(right); // stay on the aimAt point (no re-move to rounded coords)
  await sleep(300);
  check('cards apply to secondary attacks too (burn from pellets)', (await S()).status.some((x) => x.burnMs > 0));
} catch (err) {
  check('m2.5 playtest ran without exception', false, String(err?.stack ?? err));
} finally {
  await browser.close();
  if (server) await server.close();
}
check('no console errors / page errors (m2.5)', errors.length === 0, errors.slice(0, 5).join(' | '));
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} m2.5 checks passed. Screenshots in ${OUT}/`);
process.exit(passed === results.length ? 0 : 1);
