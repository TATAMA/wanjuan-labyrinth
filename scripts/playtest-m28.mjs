// M2.8 checks for 萬卷迷城: game feel borrowed (as concepts) from Game DNA (MIT): enemy intent tags, boss bar with phase
// notch + draining loss segment + phase-change pause, minimum boss telegraph + impact flash, bouncing / merging damage
// numbers, squash & stretch (visual only). Run via `npm run playtest` (or `node scripts/playtest-m28.mjs --live`).
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';

const OUT = 'playtest-output';
mkdirSync(OUT, { recursive: true });
const SHOTS = process.env.SHOTS_DIR ?? '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f = (n) => Number(n).toFixed(2);

const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4200, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const page = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });

const S = async () => { await sleep(45); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); };
const S0 = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__)));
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
const aimAt = async (wx, wy) => { const p = await toScreen(wx, wy); await page.mouse.move(p.x, p.y); await sleep(40); };
const tap = async (ms = 60) => { await page.mouse.down(); await sleep(ms); await page.mouse.up(); };
const spawn = (type, x, y) => H((g, t, a, b) => g.spawnEnemy(t, a, b), type, x, y);
const fresh = (px = 96, py = 400) => H((g, x, y) => { g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.clearTraps(); g.teleportPlayer(x, y); g.setStamina(100); g.resetCooldowns(); g.god(true); }, px, py);
const shot = async (name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}`, clip: await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()) }); };
/** poll the state every ~25 ms for ms, calling fn(state, tMs) */
const E = (st, t) => st.enemies.find((e) => e.type === t);
const watch = async (ms, fn) => { await sleep(60); const t0 = Date.now(); while (Date.now() - t0 < ms) { const s = await S0(); if (fn(s, Date.now() - t0) === true) return true; await sleep(25); } return false; };

try {
  await load('mode=feel&weapon=quill');
  const T = (await S()).tuning, FE = T.feel;

  // ================================================================ data
  check('tuning.feel has intents / damageNumbers / squash / boss blocks', FE?.intents && FE.damageNumbers && FE.squash && FE.boss && FE.boss.minTelegraphMs >= 600, JSON.stringify(FE.boss));

  // ================================================================ 1. intent tags
  const kinds = { inkblot: 'contact', tome: 'contact', worm: 'contact', scribe: 'shoot', ember: 'shoot', spitter: 'fan', turret: 'shoot', charger: 'charge', bomber: 'bomb', guardian: 'slam', boss: 'slam' };
  await fresh(400, 400);
  const types = Object.keys(kinds);
  for (let i = 0; i < types.length; i++) await spawn(types[i], 80 + (i % 6) * 120, 110 + Math.floor(i / 6) * 120);
  let s = await S(); await sleep(100); s = await S();
  const got = Object.fromEntries(s.enemies.map((e) => [e.type, e.intent?.kind]));
  check('every enemy type shows an intent tag of the right kind (claw / arrow / fan / >> / bomb / slam)', types.every((t) => got[t] === kinds[t]), JSON.stringify(got));
  check('spitter intent carries its shot count (fan of 3)', s.enemies.find((e) => e.type === 'spitter').intent.n === (T.enemyTypes.spitter.fan ?? 3));
  await shot('m28-intents.png');
  const r0 = s.enemies.find((e) => e.type === 'spitter').intent.ready;
  await sleep(700); s = await S();
  const r1 = s.enemies.find((e) => e.type === 'spitter').intent.ready;
  check('readiness ring fills while the attack cools down (spitter)', r1 > r0 || r1 >= 1, `${f(r0)} -> ${f(r1)}`);
  check('no tag is red while nobody is winding up (chase off)', s.enemies.every((e) => !e.intent.alert));

  // turret: every 3rd shot is the 8-way ring, and the tag says so before it starts
  await load('seed=9090&weapon=quill');
  await H((g) => { g.setFloor(1); g.clearEnemies(); g.clearTraps(); g.god(true); g.teleportPlayer(400, 240); g.spawnEnemy('turret', 620, 240); g.setEnemyChase(true); });
  const turretSeq = [];
  await watch(9000, (st) => { const e = E(st, 'turret'); if (!e) return; const k = e.intent.kind; if (e.intent.alert && turretSeq[turretSeq.length - 1] !== k + '!') turretSeq.push(k + '!'); else if (!e.intent.alert && turretSeq[turretSeq.length - 1] !== k) turretSeq.push(k); return turretSeq.filter((x) => x.endsWith('!')).length >= 3; });
  const ti = turretSeq.indexOf('ring!');
  check('turret tag switches to the ring glyph before its 8-way volley (calm tag first, then red)', ti > 0 && turretSeq[ti - 1] === 'ring', turretSeq.join(' '));
  await load('mode=feel&weapon=quill');

  // spitter: red alert comes >= windup before the bolts appear, after the ring was full
  await fresh(300, 300); await spawn('spitter', 470, 300); await H((g) => g.setEnemyChase(true));
  let alertAt = -1, fireAt = -1, readyFull = -1;
  await watch(6000, (st, t) => { const e = E(st, 'spitter'); if (!e) return; if (e.intent.ready >= 0.99 && readyFull < 0) readyFull = t; if (e.intent.alert && alertAt < 0) alertAt = t; if (st.bolts > 0 && fireAt < 0) { fireAt = t; return true; } });
  check('spitter: tag turns red >= 600 ms before its fan comes out', alertAt >= 0 && fireAt - alertAt >= (T.enemyTypes.spitter.windupMs ?? 650) - 90, `alert ${alertAt} ms, fire ${fireAt} ms, lead ${fireAt - alertAt} ms`);
  check('spitter: ring was full before the wind-up started', readyFull >= 0 && readyFull <= alertAt + 30, `full ${readyFull} alert ${alertAt}`);

  // scribe: wind-up is short (350 ms) but the ring gives a much earlier read
  await fresh(300, 300); await spawn('scribe', 460, 300); await H((g) => g.setEnemyChase(true));
  let pre = -1; fireAt = -1;
  await watch(6000, (st, t) => { const e = E(st, 'scribe'); if (!e) return; if (e.intent.ready >= 0.75 && pre < 0) pre = t; if (st.bolts > 0) { fireAt = t; return true; } });
  check('scribe: tag ring is >= 75% full at least 500 ms before its bolt (earlier warning than the 350 ms wind-up)', pre >= 0 && fireAt - pre >= 500, `ring75 ${pre} ms, fire ${fireAt} ms`);

  // floor gating: the tag is tinted with the status colour only once the floor makes the attack inflict it
  await load('seed=9090&weapon=quill');
  const tagColor = async (type, floor) => {
    await H((g, n) => { g.setFloor(n); g.clearEnemies(); g.clearTraps(); g.setEnemyChase(false); g.god(true); }, floor);
    await H((g, t) => g.spawnEnemy(t, 400, 160), type); await sleep(120);
    return (await S()).enemies[0]?.intent?.color;
  };
  const w1 = await tagColor('worm', 1), w3 = await tagColor('worm', 3), sp1 = await tagColor('spitter', 1), sp2 = await tagColor('spitter', 2);
  check('worm tag is plain on floor 1, poison-green on floor 3 (status readable before contact)', w1 === -1 && w3 === 0x7ad33a, `${w1} / ${w3?.toString(16)}`);
  check('spitter tag is plain on floor 1, slow-blue on floor 2', sp1 === -1 && sp2 === 0x3a8cff, `${sp1} / ${sp2?.toString(16)}`);

  // ================================================================ 2. boss bar + telegraphs (in a plain combat room, away from the start hint)
  s = await S();
  const combatRoom = s.dungeon.rooms.find((r) => r.type === 'combat').id;
  await H((g, id) => { g.gotoRoom(id); g.clearEnemies(); g.clearTraps(); }, combatRoom); await sleep(100);
  await H((g) => { g.clearEnemies(); g.clearTraps(); g.setEnemyChase(false); g.god(true); g.teleportPlayer(400, 380); });
  await H((g) => g.spawnEnemy('guardian', 400, 200)); await sleep(150); s = await S();
  check('guardian: top boss bar shows 守門者 (no phase notch)', s.feel.boss.visible && s.feel.boss.name === '守門者' && s.feel.boss.notches.length === 0, JSON.stringify(s.feel.boss));
  await H((g) => { g.clearEnemies(); g.spawnEnemy('boss', 400, 200); }); await sleep(150); s = await S();
  check('curator: boss bar with name, phase 1 label and a notch at 50%', s.feel.boss.visible && s.feel.boss.name === '館長' && s.feel.boss.label.includes('第一階段') && s.feel.boss.notches[0] === T.enemyTypes.boss.phase2Hp, s.feel.boss.label);
  const mx = s.feel.boss.maxHp;
  await H((g) => g.damageEnemyIdx(0, 6)); await sleep(30); s = await S0();
  check('hit: fill drops at once, pale loss segment stays at the old value', Math.abs(s.feel.boss.hp - (mx - 6)) < 0.01 && s.feel.boss.loss > mx - 0.5, `hp ${f(s.feel.boss.hp)} loss ${f(s.feel.boss.loss)}`);
  await sleep(200); await H((g) => g.damageEnemyIdx(0, 4)); await sleep(30); s = await S0();
  check('second hit inside the hold merges into one loss chunk', s.feel.boss.loss > mx - 0.5 && Math.abs(s.feel.boss.hp - (mx - 10)) < 0.01, `hp ${f(s.feel.boss.hp)} loss ${f(s.feel.boss.loss)}`);
  await sleep(FE.boss.lossHoldMs + 1400); s = await S();
  check('after the hold the loss segment drains down to the real HP', Math.abs(s.feel.boss.loss - s.feel.boss.hp) < 0.6, `hp ${f(s.feel.boss.hp)} loss ${f(s.feel.boss.loss)}`);
  check('world-space guardian HP bar is replaced by the top bar (no double bars)', FE.boss.bar === true);

  // live boss fight: every boss telegraph >= minTelegraphMs, flashes white just before it lands, pattern cycles
  await H((g) => { g.clearEnemies(); g.teleportPlayer(400, 330); g.spawnEnemy('boss', 400, 200); g.setEnemyChase(true); });
  const totals = new Set(), kindsSeen = [], flashK = []; let flashEarly = false, flashLate = false;
  await watch(11000, (st) => { const e = E(st, 'boss'); if (!e) return; if (e.tele) { totals.add(e.tele.total); if (e.tele.flash) { flashK.push(e.tele.k); flashLate = true; if (e.tele.k < 0.5) flashEarly = true; } }
    if (e.intent.alert && kindsSeen[kindsSeen.length - 1] !== e.intent.kind) kindsSeen.push(e.intent.kind); });
  check(`every boss telegraph lasts >= ${FE.boss.minTelegraphMs} ms`, totals.size > 0 && [...totals].every((t) => t >= FE.boss.minTelegraphMs), [...totals].join(','));
  check('telegraphs flash white in their last moment, never early', flashLate && !flashEarly, `flash k min ${f(Math.min(...flashK))}`);
  check('boss intent tag announces slam -> ring -> charge in order', kindsSeen.slice(0, 3).join(',') === 'slam,ring,charge', kindsSeen.join(','));
  await H((g) => g.setEnemyChase(false));
  await shot('m28-bossbar.png');

  // phase change: below the notch -> phase 2 label, telegraph cancelled, a calm beat, then attacks resume
  await H((g) => { g.clearEnemies(); g.teleportPlayer(400, 330); g.spawnEnemy('boss', 400, 200); });
  await sleep(100); s = await S();
  const bh = E(s, 'boss').maxHp;
  await H((g) => g.setEnemyChase(true));
  await sleep(1500);   // let it start a pattern
  s = await S(); await H((g, i, n) => g.damageEnemyIdx(i, n), s.enemies.findIndex((e) => e.type === 'boss'), bh * 0.55);
  await H((g) => g.teleportPlayer(240, 330));
  let calm = 0, firstTele = -1, phaseLabel = '';
  await watch(FE.boss.phasePauseMs + 3500, (st, t) => { const e = E(st, 'boss'); if (!e) return; phaseLabel = st.feel.boss.label; if (e.tele && firstTele < 0) { firstTele = t; return true; } calm = t; });
  check('crossing the notch: label switches to 第二階段', phaseLabel.includes('第二階段'), phaseLabel);
  check(`phase change gives a calm beat (no telegraph for >= ${FE.boss.phasePauseMs - 150} ms), then attacks resume`, firstTele >= FE.boss.phasePauseMs - 150 && firstTele < FE.boss.phasePauseMs + 3500, `first telegraph after ${firstTele} ms`);
  await sleep(200); await shot('m28-phase2.png');
  await H((g) => g.setEnemyChase(false));

  // ================================================================ 3. damage numbers
  await load('mode=feel&weapon=quill');
  await fresh(); await spawn('tome', 134, 400); await sleep(60);
  let c0 = (await S()).feel.popsCreated;
  await aimAt(134, 400); await tap(60); await sleep(80); s = await S();
  const pop = s.feel.pops.find((p) => p.eid === s.enemies[0]?.id || p.style === 'hit');
  check('melee hit pops a number over the enemy', s.feel.popsCreated > c0 && pop && Number(pop.text) > 0, pop ? `${pop.text} (${pop.style})` : 'none');
  await sleep(T.feel.damageNumbers.durationMs + 150); s = await S();
  check('numbers fade out and return to the pool', s.feel.pops.length === 0);
  // merge
  c0 = s.feel.popsCreated; const m0 = s.feel.popsMerged;
  await H((g) => { g.damageEnemyIdx(0, 0.5); g.damageEnemyIdx(0, 0.5); g.damageEnemyIdx(0, 0.5); }); await sleep(20); s = await S0();
  check('rapid hits on one target merge into one number (no spam)', s.feel.popsCreated - c0 === 1 && s.feel.popsMerged - m0 === 2 && s.feel.pops.some((p) => p.text === '1.5'), s.feel.pops.map((p) => p.text).join(','));
  // whip tip -> big gold
  await load('mode=feel&weapon=whip'); await fresh(); const W = T.weapons.whip;
  const tipX = 96 + Math.round(W.rangePx * 0.88);
  await spawn('tome', tipX, 400); await sleep(60);
  await aimAt(tipX, 400); await tap(60); await sleep(90); s = await S0();
  check('whip tip hit pops a big gold number tagged 鞭梢', s.feel.pops.some((p) => p.style === 'big' && p.color === '#ffd34a' && p.text.endsWith('鞭梢')), s.feel.pops.map((p) => `${p.text}/${p.style}`).join(','));
  // screenshot scene: tip hit + burning + poisoned enemies, all numbers at once
  await fresh(); await spawn('tome', tipX, 400); await spawn('inkblot', 330, 330); await spawn('worm', 450, 330); await sleep(80);
  await H((g) => { g.applyEnemyStatus(1, 'burn', 3000); g.applyEnemyStatus(2, 'poison', 3000); g.applyEnemyStatus(2, 'bleed', 3000); });
  await sleep(700); await aimAt(tipX, 400); await tap(60); await sleep(170);
  await shot('m28-numbers.png');
  // DoT: burn ticks small orange numbers
  await fresh(); await spawn('tome', 300, 300); await sleep(60);
  await H((g) => g.applyEnemyStatus(0, 'burn', 2500));
  const dots = new Set();
  await watch(1600, (st) => { for (const p of st.feel.pops) if (p.style === 'dot') dots.add(p.color); });
  check('burn ticks show small orange DoT numbers', dots.has('#ff7a1a'), [...dots].join(','));
  // player pop
  await fresh(300, 300); await spawn('inkblot', 330, 300); await H((g) => { g.god(false); g.setHp(5); g.setEnemyChase(true); });
  let ppop = false;
  await watch(3000, (st) => { if (st.feel.pops.some((p) => p.style === 'player' && p.text.startsWith('-'))) { ppop = true; return true; } });
  check('getting hit pops a red "-N" over the player', ppop);
  // bomber self-destruct shows no 9999
  await fresh(300, 300); await spawn('bomber', 360, 300); await H((g) => g.setEnemyChase(true));
  let huge = false;
  await watch(2500, (st) => { if (st.feel.pops.some((p) => p.val > 999)) huge = true; return st.enemies.length === 0; });
  check('bomber self-destruct does not pop a silly 9999', !huge);

  // ================================================================ 4. squash & stretch
  await fresh(); await spawn('tome', 300, 300); await sleep(60);
  const sys = [];
  await watch(1900, (st) => { const e = E(st, 'tome'); if (e) sys.push(e.sy); });
  check('idle enemies breathe (scale-y oscillates a few %)', Math.min(...sys) < 0.985 && Math.max(...sys) > 1.015 && Math.max(...sys) < 1.06, `${f(Math.min(...sys))}..${f(Math.max(...sys))}`);
  await H((g) => g.placeEnemy(0, 134, 400)); await sleep(30);
  const hp0 = E(await S(), 'tome').hp;
  await aimAt(134, 400); await tap(60);
  let minSy = 2; await watch(250, (st) => { const e = E(st, 'tome'); if (e) minSy = Math.min(minSy, e.spring); });
  s = await S();
  check('a hit squashes the enemy flat (and the hit still lands - hitbox untouched)', minSy < -0.05 && E(s, 'tome').hp < hp0, `spring min ${f(minSy)}, hp ${f(hp0)} -> ${f(E(s, 'tome').hp)}`);
  let maxP = 0; await H((g) => g.resetCooldowns()); await aimAt(300, 400); await tap(60);
  await watch(200, (st) => { maxP = Math.max(maxP, st.feel.playerSpring); });
  check('attacking stretches the player tall for a moment', maxP > 0.04, `spring max +${f(maxP)}`);
  // wind-up crouch
  await fresh(300, 300); await spawn('spitter', 470, 300); await H((g) => g.setEnemyChase(true));
  let crouch = 2, pop2 = 0, wasWind = false;
  await watch(5000, (st, t) => { const e = E(st, 'spitter'); if (!e) return; if (e.state === 'wind' && e.tele && e.tele.k > 0.7) { crouch = Math.min(crouch, e.sy); wasWind = true; } if (wasWind && e.state !== 'wind') { pop2 = Math.max(pop2, e.sy); if (pop2 > 1.05) return true; } });
  check('wind-up: the enemy crouches as the telegraph fills, then pops tall when the attack comes out', crouch < 0.92 && pop2 > 1.05, `crouch ${f(crouch)}, pop ${f(pop2)}`);
  s = await S();
  check('runs smoothly with all the feel effects on', s.fps > 30, `fps ${f(s.fps)}`);
} catch (err) {
  check('playtest crashed', false, err.stack);
}

check('no console errors / page errors / failed requests', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
if (server) await new Promise((r) => server.httpServer.close(r));
const pass = results.filter(Boolean).length;
console.log(`\nM2.8 ${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
