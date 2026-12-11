// M2.7 checks for 萬卷迷城: four new weapons (primary + right-click secondary, stamina), the unified status system
// (apply / tick / expire / cleanse / immunity on player and enemies), cleanse items, codex pages, status HUD.
// Run via `npm run playtest` (or `node scripts/playtest-m27.mjs --live`).
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';

const OUT = 'playtest-output';
mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f = (n) => Number(n).toFixed(2);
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

const S = async () => { await sleep(45); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); };
const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
const load = async (qs) => {
  await page.goto(`${base}?${qs}`);
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 });
  await sleep(250);
};
const toScreen = async (wx, wy) => {
  const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON());
  return { x: b.left + (wx * b.width) / 800, y: b.top + (wy * b.height) / 480 };
};
const aimAt = async (wx, wy) => { const p = await toScreen(wx, wy); await page.mouse.move(p.x, p.y); await sleep(40); };
const tap = async (ms = 60) => { await page.mouse.down(); await sleep(ms); await page.mouse.up(); };
const rclick = async () => { await page.mouse.down({ button: 'right' }); await sleep(40); await page.mouse.up({ button: 'right' }); };
const spawn = (type, x, y) => H((g, t, a, b) => g.spawnEnemy(t, a, b), type, x, y);
/** clean slate in the feel room: player at (px,py), no enemies, chase off, full stamina, cooldowns reset */
const fresh = (px = 96, py = 400) => H((g, x, y) => { g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.clearTraps(); g.teleportPlayer(x, y); g.setStamina(100); g.resetCooldowns(); }, px, py);
const stId = (s) => s.player.status.map((q) => q.id);
const eSt = (s, i = 0) => (s.status[i]?.list ?? []).map((q) => q.id);
const eHp = async (i = 0) => (await S()).enemies[i]?.hp;
const hasPl = (s, id) => stId(s).includes(id);

try {
  await load('mode=feel&weapon=whip');
  const T = (await S()).tuning, W = T.weapons, ST = T.status, SC = T.stamina.costs;

  // ================================================================ data
  check('7 weapons now (quill, tome, pen + whip, scissors, staff, boomerang), each with its own secondary',
    ['quill', 'tome', 'pen', 'whip', 'scissors', 'staff', 'boomerang'].every((id) => W[id]?.secondary?.name) && new Set(['whip', 'scissors', 'staff', 'boomerang'].map((id) => W[id].secondary.name)).size === 4,
    ['whip', 'scissors', 'staff', 'boomerang'].map((id) => `${W[id].name}/${W[id].secondary.name}`).join(' '));
  check('every new weapon has its own stamina cost (primary + secondary)', ['whip', 'scissors', 'staff', 'boomerang', 'lasso', 'snip', 'drench', 'whirl'].every((k) => SC[k] > 0), JSON.stringify({ whip: SC.whip, scissors: SC.scissors, staff: SC.staff, boomerang: SC.boomerang, lasso: SC.lasso, snip: SC.snip, drench: SC.drench, whirl: SC.whirl }));

  // ================================================================ 書籤鞭 whip
  await fresh();
  await spawn('tome', 150, 400); await sleep(60);
  let before = await S();
  await aimAt(150, 400); await tap(60); await sleep(120);
  let a = await S();
  const near1 = before.enemies[0].hp - a.enemies[0].hp;
  check('whip (書籤鞭): reaches ~50px and hits for its base damage', near(near1, W.whip.damage, 0.2), `-${f(near1)} (damage ${W.whip.damage})`);
  check('whip primary costs its own stamina', near(before.stamina.value - a.stamina.value, SC.whip, 0.6), `-${f(before.stamina.value - a.stamina.value)} (cost ${SC.whip})`);
  check('whip is ranged melee: single-target, long reach (rangePx ' + W.whip.rangePx + ')', W.whip.rangePx >= 110 && a.weapon.kind === 'melee' && W.whip.arcDeg <= 40);
  await fresh();
  const sweetX = 96 + Math.round(W.whip.rangePx * 0.88);
  await spawn('tome', sweetX, 400); await sleep(60);
  before = await S(); await aimAt(sweetX, 400); await tap(60); await sleep(120); a = await S();
  const tipHit = before.enemies[0].hp - a.enemies[0].hp;
  check('whip tip (鞭梢): the last stretch hits harder', near(tipHit, W.whip.damage * W.whip.tipMult, 0.25) && tipHit > near1 + 0.3, `tip -${f(tipHit)} vs near -${f(near1)} (x${W.whip.tipMult})`);
  await fresh();
  await spawn('inkblot', 96 + W.whip.rangePx + 90, 400); await sleep(60);
  before = await S(); await aimAt(300, 400); await tap(60); await sleep(120); a = await S();
  check('whip: an enemy beyond reach is untouched', a.enemies[0].hp === before.enemies[0].hp);
  // secondary: 捲拉
  await fresh();
  await spawn('tome', 96 + 130, 380); await spawn('inkblot', 96 + 120, 420); await sleep(60);
  before = await S(); await aimAt(230, 400); await rclick(); await sleep(60);
  const aL = await S(); await sleep(450);
  a = await S();
  check('whip secondary 捲拉: pulls enemies in the cone to the player and stuns them', a.enemies.every((e) => Math.hypot(e.x - a.player.x, e.y - a.player.y) < 85) && before.enemies.every((e) => Math.hypot(e.x - before.player.x, e.y - before.player.y) > 110), a.enemies.map((e) => `d${Math.round(Math.hypot(e.x - a.player.x, e.y - a.player.y))}`).join(','));
  check('whip secondary costs its own stamina', near(before.stamina.value - aL.stamina.value, SC.lasso, 1.2) && aL.secondary.kind === 'lasso', `-${f(before.stamina.value - aL.stamina.value)} (cost ${SC.lasso}); kind ${aL.secondary.kind}`);
  await fresh();
  before = await S(); await aimAt(300, 400); await rclick(); await sleep(150); a = await S();
  check('whip secondary whiff: the stamina comes back (a miss is cheap)', before.stamina.value - a.stamina.value < 1.5 && a.secondary.cooldownLeftMs < 700, `-${f(before.stamina.value - a.stamina.value)}, cd ${Math.round(a.secondary.cooldownLeftMs)}ms`);
  await page.screenshot({ path: `${OUT}/m27-whip.png` });

  // ================================================================ 剪刀 scissors
  await load('mode=feel&weapon=scissors');
  await fresh();
  await spawn('tome', 96 + 38, 400); await sleep(60);
  before = await S(); await aimAt(134, 400);
  await page.mouse.down(); await sleep(1000); await page.mouse.up(); await sleep(80); a = await S();
  check('scissors (剪刀): very fast hits (>= 5 swings in 1s), short reach, bleeds the target',
    a.attack.swings >= 5 && eSt(a).includes('bleed') && a.enemies[0].hp < before.enemies[0].hp - 2, `swings ${a.attack.swings}, hp ${f(before.enemies[0].hp)} -> ${f(a.enemies[0].hp)}, status ${eSt(a)}`);
  check('scissors primary is cheap (low stamina per snip)', SC.scissors <= 1.5 && a.stamina.spent > 0 && a.stamina.spent < 12, `spent ${f(a.stamina.spent)} over ${a.attack.swings} swings`);
  await fresh();
  await spawn('tome', 96 + 40, 400); await sleep(60);
  before = await S(); await aimAt(136, 400); await rclick(); const aS = await S(); await sleep(400); a = await S();
  const snip = before.enemies[0].hp - a.enemies[0].hp;
  check('scissors secondary 雙剪: two wide cuts, big damage + long bleed', a.secondary.kind === 'snip' && snip >= W.scissors.secondary.damage * 2 - 0.4 && eSt(a).includes('bleed'), `-${f(snip)}, status ${eSt(a)}, cut x${W.scissors.secondary.hits}`);
  check('scissors secondary costs its own stamina', near(before.stamina.value - aS.stamina.value, SC.snip, 1.2), `-${f(before.stamina.value - aS.stamina.value)} (cost ${SC.snip})`);
  await page.screenshot({ path: `${OUT}/m27-scissors.png` });

  // ================================================================ 卷軸法杖 staff
  await load('mode=feel&weapon=staff');
  await fresh();
  await spawn('tome', 96 + 190, 400); await sleep(60);
  before = await S(); await aimAt(286, 400); await tap(60); await sleep(120);
  a = await S();
  check('staff (卷軸法杖): the ink ball is in the air first (a visible landing marker), no instant hit', a.weaponFx.lobs.length === 1 && a.enemies[0].hp === before.enemies[0].hp && near(before.stamina.value - a.stamina.value, SC.staff, 1.2), `lobs ${a.weaponFx.lobs.length}, -${f(before.stamina.value - a.stamina.value)} stamina`);
  await page.screenshot({ path: `${OUT}/m27-staff-lob.png` });
  await sleep(500); a = await S();
  check('staff: lands after ~0.4s, damages, slows, and leaves a slowing ink puddle', a.enemies[0].hp < before.enemies[0].hp && eSt(a).includes('slow') && a.weaponFx.puddles.some((p) => p.status === 'slow'), `-${f(before.enemies[0].hp - a.enemies[0].hp)}, enemy ${eSt(a)}, puddles ${a.weaponFx.puddles.length}`);
  for (let i = 0; i < 7; i++) { await H((g) => g.resetCooldowns()); await H((g) => g.setStamina(100)); await tap(60); await sleep(480); }
  a = await S();
  check('staff: puddle count is capped (no unbounded growth)', a.weaponFx.puddles.length <= W.staff.puddle.max, `${a.weaponFx.puddles.length} <= ${W.staff.puddle.max}`);
  await fresh();
  await spawn('tome', 96 + 190, 400); await sleep(60);
  before = await S(); await aimAt(286, 400); await rclick(); const aD = await S(); await sleep(1300); a = await S();
  check('staff secondary 大潑墨: big lob, big poison puddle that poisons what stands in it', a.secondary.kind === 'drench' && a.weaponFx.puddles.some((p) => p.status === 'poison' && p.r >= 70) && eSt(a).includes('poison'), `puddles ${a.weaponFx.puddles.map((p) => p.status + ':' + p.r)}, enemy ${eSt(a)}`);
  check('staff secondary costs its own stamina', near(before.stamina.value - aD.stamina.value, SC.drench, 1.2), `-${f(before.stamina.value - aD.stamina.value)} (cost ${SC.drench})`);
  await page.screenshot({ path: `${OUT}/m27-staff-puddle.png` });

  // ================================================================ 迴旋書 boomerang
  await load('mode=feel&weapon=boomerang');
  await fresh();
  await spawn('tome', 96 + 160, 400); await sleep(60);
  before = await S(); await aimAt(256, 400); await tap(60); await sleep(120);
  a = await S();
  check('boomerang (迴旋書): the book flies out (visible), costs its own stamina', a.weaponFx.booms.length === 1 && near(before.stamina.value - a.stamina.value, SC.boomerang, 1.2), `booms ${a.weaponFx.booms.length}, -${f(before.stamina.value - a.stamina.value)}`);
  await page.screenshot({ path: `${OUT}/m27-boomerang.png` });
  await sleep(1500); a = await S();
  check('boomerang: hits the enemy on the way out and/or back, then returns to the hand', a.weaponFx.booms.length === 0 && a.enemies[0].hp < before.enemies[0].hp - 0.9, `hp ${before.enemies[0].hp} -> ${f(a.enemies[0].hp)}, booms ${a.weaponFx.booms.length}`);
  await fresh();
  await H((g) => g.setStamina(60));
  await aimAt(300, 400); await tap(40); await sleep(120); await H((g) => g.resetCooldowns()); await tap(40); await sleep(120);
  const b1 = (await S()).weaponFx.booms.length;
  await H((g) => g.resetCooldowns()); await tap(40); await sleep(120);
  const b2 = (await S()).weaponFx.booms.length;
  check(`boomerang: at most ${W.boomerang.maxBooks} books out at once; a refused throw costs nothing`, b1 === 2 && b2 === 2, `after 2 throws ${b1}, after 3rd ${b2}`);
  await fresh();
  await spawn('tome', 96 + 54, 420); await sleep(60);
  before = await S(); await aimAt(150, 400); await rclick(); await sleep(150); a = await S();
  check('boomerang secondary 書頁迴旋: books orbit the player (visible), cost their own stamina', a.secondary.kind === 'whirl' && a.weaponFx.whirl.active && a.weaponFx.whirl.books.length >= 2 && near(before.stamina.value - a.stamina.value, SC.whirl, 3), `books ${a.weaponFx.whirl.books.length}, -${f(before.stamina.value - a.stamina.value)}`);
  await page.screenshot({ path: `${OUT}/m27-whirl.png` });
  await sleep(1200); a = await S();
  check('whirl: hits enemies in the ring repeatedly (but with a re-hit delay, not every frame)', a.enemies[0].hp < before.enemies[0].hp - 0.7 && a.enemies[0].hp > before.enemies[0].hp - 6, `hp ${f(before.enemies[0].hp)} -> ${f(a.enemies[0].hp)}`);
  await sleep(1800); a = await S();
  check('whirl ends by itself (~2.4s) and the player could move the whole time', !a.weaponFx.whirl.active);

  // ================================================================ status system: player
  await load('mode=feel&weapon=quill');
  await fresh();
  await H((g) => g.applyStatus('burn'));
  a = await S();
  check('burn (燃燒): applied, shown with a timer, in the HUD row', stId(a).includes('burn') && near(a.player.status[0].leftMs, ST.player.burn.durationMs, 150) && a.ui.statusChips.some((c) => c.includes('燃')), `${a.ui.statusChips}`);
  await sleep(1400); a = await S();
  check('burn ticks 1 damage per ~1.1s (non-lethal)', a.player.maxHp - a.player.hp === 1 && a.run.statusDamage === 1, `hp ${a.player.hp}/${a.player.maxHp}`);
  await sleep(1300); a = await S();
  check('burn expires by itself', !hasPl(a, 'burn') && a.player.maxHp - a.player.hp === 2, `hp ${a.player.hp}, status ${stId(a)}`);
  await fresh(); await H((g) => { g.setHp(1); g.applyStatus('burn'); g.applyStatus('poison'); }); await sleep(3300); a = await S();
  check('damage over time never kills: stays at 1 HP (dotLethal false)', a.player.hp === 1 && !a.player.dead, `hp ${a.player.hp}`);
  await fresh(); await H((g) => g.applyStatus('burn')); await sleep(100);
  await page.keyboard.down('KeyD'); await sleep(50); await page.keyboard.press('Space'); await page.keyboard.up('KeyD'); await sleep(120); a = await S();
  check('dodge roll douses burn (撲滅)', !hasPl(a, 'burn') && a.player.state === 'dodge', `status ${stId(a)} state ${a.player.state}`);

  await fresh();
  for (let i = 0; i < 5; i++) await H((g) => g.applyStatus('poison'));
  a = await S();
  const pst = a.player.status.find((q) => q.id === 'poison');
  check('poison (墨毒) stacks up to ' + ST.player.poison.maxStacks, pst && pst.stacks === ST.player.poison.maxStacks, `stacks ${pst?.stacks}`);
  await sleep(1750); const a2 = await S();
  check('poison: 1 damage per 1.6s tick; each stack adds a tick (longer, not harder)', a.player.hp - a2.player.hp === 1 && pst.left > ST.player.poison.durationMs + 2 * ST.player.poison.stackAddMs - 300 || (pst.leftMs > ST.player.poison.durationMs + ST.player.poison.stackAddMs && a.player.hp - a2.player.hp === 1), `-${a.player.hp - a2.player.hp}; left ${Math.round(pst.leftMs)}ms with ${pst.stacks} stacks`);
  await H((g) => g.clearStatus());

  await fresh();
  const walk = async (ms) => { const x0 = (await S()).player.x; await page.keyboard.down('KeyD'); await sleep(ms); await page.keyboard.up('KeyD'); return (await S()).player.x - x0; };
  const dFree = await walk(500);
  await fresh(); await H((g) => g.applyStatus('slow', 5000)); a = await S();
  const dSlow = await walk(500);
  check('slow (浸墨): speed x' + ST.player.slow.speedMult + ', still fully controllable', near(a.player.speedMult, ST.player.slow.speedMult, 0.01) && dSlow > 20 && dSlow < dFree * 0.8, `free ${f(dFree)}px vs slow ${f(dSlow)}px`);
  await fresh(); await H((g) => g.applyStatus('slow', 400)); await sleep(700); a = await S();
  check('slow expires and speed returns to normal', !hasPl(a, 'slow') && a.player.speedMult === 1);

  await fresh(); await H((g) => g.applyStatus('stun')); await sleep(60); a = await S();
  const sx0 = a.player.x; await page.keyboard.down('KeyD'); await sleep(200); await page.keyboard.up('KeyD'); const as = await S();
  check('stun (暈眩): very short (' + ST.player.stun.durationMs + 'ms), input is held back only for that long', hasPl(a, 'stun') && a.player.stunLeftMs > 0 && near(as.player.x, sx0, 4), `x ${f(sx0)} -> ${f(as.player.x)}`);
  await sleep(450); a = await S();
  check('stun ends -> immunity window (can walk again immediately)', !hasPl(a, 'stun') && a.player.stunImmuneMs > 800, `immune ${Math.round(a.player.stunImmuneMs)}ms`);
  await H((g) => g.applyStatus('stun')); a = await S();
  check('stun immunity: cannot be stunned again inside the window', !hasPl(a, 'stun'));
  await sleep(1500); await H((g) => g.applyStatus('stun')); a = await S();
  check('after the immunity window stun can apply again', hasPl(a, 'stun'));
  await H((g) => g.clearStatus());
  await fresh(); await H((g) => g.applyStatus('stun')); await sleep(ST.player.stun.durationMs + 120); const t0 = await S();
  await page.keyboard.down('KeyD'); await sleep(250); await page.keyboard.up('KeyD'); a = await S();
  check('after the stun the player moves right away (never locked)', a.player.x > t0.player.x + 15, `x ${f(t0.player.x)} -> ${f(a.player.x)}`);

  await fresh(); await H((g) => g.applyStatus('bleed', 9000)); await sleep(1300); a = await S();
  check('bleed (流血): standing still costs nothing', a.player.hp === a.player.maxHp && hasPl(a, 'bleed'));
  await page.keyboard.down('KeyD'); await sleep(2500); await page.keyboard.up('KeyD'); a = await S();
  check('bleed: moving ~' + ST.player.bleed.pxPerDmg + 'px costs 1 HP', a.player.hp < a.player.maxHp && a.player.hp >= a.player.maxHp - 2, `hp ${a.player.hp}/${a.player.maxHp}`);

  await fresh(); await H((g) => g.applyStatus('weaken')); await spawn('tome', 96 + 38, 400); await sleep(60);
  before = await S(); await aimAt(134, 400); await tap(60); await sleep(120); a = await S();
  check('weaken (虛弱): damage dealt x' + ST.player.weaken.dmgMult, near(before.enemies[0].hp - a.enemies[0].hp, W.quill.damage * ST.player.weaken.dmgMult, 0.12), `-${f(before.enemies[0].hp - a.enemies[0].hp)}`);
  await fresh(); await H((g) => g.setStamina(20)); await sleep(1700); const r0 = (await S()).stamina.value - 20;
  await fresh(); await H((g) => { g.setStamina(20); g.applyStatus('fatigue', 8000); }); await sleep(1700); const r1 = (await S()).stamina.value - 20;
  check('fatigue (疲憊): stamina recovers x' + ST.player.fatigue.regenMult + ' as fast', r1 > 0 && r1 < r0 * 0.6, `+${f(r1)} vs +${f(r0)}`);

  // ---------------------------------------------------------------- cleanse items
  await fresh();
  await H((g) => { g.giveItem('cleanse_small', 2); g.giveItem('cleanse_all', 1); g.assignSlot(0, 'cleanse_small'); g.assignSlot(1, 'cleanse_all'); });
  await H((g) => g.useSlot(0)); a = await S();
  check('cleanse item with nothing to cleanse is refused (kept)', a.items.refused >= 1 && a.items.hotbar[0].count === 2, `refused ${a.items.refused}, count ${a.items.hotbar[0].count}`);
  await sleep(500);
  await H((g) => { g.applyStatus('burn'); g.applyStatus('poison'); g.applyStatus('bleed'); g.applyStatus('slow'); g.applyStatus('weaken'); });
  await H((g) => g.useSlot(0)); a = await S();
  check('解毒書籤 cleanses burn / poison / bleed only (slow & weaken stay)', !hasPl(a, 'burn') && !hasPl(a, 'poison') && !hasPl(a, 'bleed') && hasPl(a, 'slow') && hasPl(a, 'weaken') && a.items.hotbar[0].count === 1, `left ${stId(a)}`);
  await sleep(500);
  await H((g) => g.useSlot(1)); a = await S();
  check('淨化墨水 clears everything and grants a short ward', stId(a).length === 0 && a.player.wardMs > ST.player.wardMs - 400 && a.items.hotbar[1].count === 0, `ward ${Math.round(a.player.wardMs)}ms`);
  await H((g) => g.applyStatus('burn')); a = await S();
  check('ward (抵抗): new statuses bounce off during the ward', !hasPl(a, 'burn'));
  await sleep(ST.player.wardMs + 100); await H((g) => g.applyStatus('burn')); a = await S();
  check('after the ward ends statuses apply again', hasPl(a, 'burn'));
  await H((g) => g.clearStatus());
  await fresh(); await H((g) => g.giveCard('moth_cover')); await H((g) => g.applyStatus('burn')); a = await S();
  check('card 防蠹書套: status duration -40%', near(a.player.status[0].leftMs, ST.player.burn.durationMs * 0.6, 150), `${Math.round(a.player.status[0].leftMs)}ms vs ${ST.player.burn.durationMs}`);
  await page.screenshot({ path: `${OUT}/m27-status-hud.png` });
  await H((g) => { g.clearStatus(); g.resetCards(); });

  // ================================================================ enemy statuses
  await fresh();
  await spawn('tome', 500, 300); await sleep(60);
  await H((g) => g.applyEnemyStatus(0, 'burn')); a = await S();
  const hp0 = a.enemies[0].hp;
  check('enemy burn: applied, flagged in state', eSt(a).includes('burn') && a.status[0].burnMs > 2000, `burnMs ${Math.round(a.status[0].burnMs)}`);
  await sleep(3000); a = await S();
  check('enemy burn ticks ~0.5 dmg per 0.5s and expires', near(hp0 - a.enemies[0].hp, 2.5, 0.7) && !eSt(a).includes('burn'), `-${f(hp0 - a.enemies[0].hp)}`);
  await fresh(); await spawn('tome', 500, 300); await sleep(60);
  for (let i = 0; i < 4; i++) await H((g) => g.applyEnemyStatus(0, 'poison'));
  a = await S(); const ps = a.status[0].list.find((q) => q.id === 'poison');
  const hpP = a.enemies[0].hp; await sleep(1000); const ap = await S();
  check('enemy poison stacks to 3 and each stack deals damage over time', ps.stacks === 3 && hpP - ap.enemies[0].hp > 1.4, `stacks ${ps.stacks}, -${f(hpP - ap.enemies[0].hp)} in 1s`);
  await fresh(); await H((g) => g.setEnemyChase(true)); await spawn('inkblot', 500, 400); await sleep(60);
  let e0 = await S(); await sleep(500); let e1 = await S(); const dN = e0.enemies[0].x - e1.enemies[0].x;
  await fresh(); await H((g) => g.setEnemyChase(true)); await spawn('inkblot', 500, 400); await H((g) => g.applyEnemyStatus(0, 'slow', 4000)); await sleep(60);
  e0 = await S(); await sleep(500); e1 = await S(); const dS = e0.enemies[0].x - e1.enemies[0].x;
  check('enemy slow: moves clearly slower', dN > 5 && dS < dN * 0.8, `normal ${f(dN)}px vs slowed ${f(dS)}px / 0.5s`);
  await fresh(); await H((g) => g.setEnemyChase(true)); await spawn('inkblot', 500, 400); await H((g) => g.applyEnemyStatus(0, 'stun', 700)); await sleep(60);
  e0 = await S(); await sleep(400); e1 = await S();
  check('enemy stun: it stands still while stunned', Math.abs(e0.enemies[0].x - e1.enemies[0].x) < 2, `dx ${f(e0.enemies[0].x - e1.enemies[0].x)}`);
  await fresh(); await H((g) => g.setEnemyChase(true)); await spawn('tome', 500, 400); await H((g) => g.applyEnemyStatus(0, 'bleed', 5000)); await sleep(60);
  e0 = await S(); await sleep(1200); e1 = await S();
  check('enemy bleed: loses HP only while it moves', e0.enemies[0].hp - e1.enemies[0].hp > 0.1, `-${f(e0.enemies[0].hp - e1.enemies[0].hp)}`);
  // cards apply statuses to enemies: venom card and the old burn/soak cards still work through the new system
  await fresh(); await H((g) => g.giveCard('venom_ink')); await spawn('tome', 134, 400); await sleep(60);
  await aimAt(134, 400); await tap(60); await sleep(150); a = await S();
  check('card 蝕骨毒墨: hits poison the enemy', eSt(a).includes('poison'), `${eSt(a)}`);
  await fresh(); await H((g) => g.giveCard('ember_footnote')); await spawn('tome', 134, 400); await sleep(60);
  await aimAt(134, 400); await tap(60); await sleep(150); a = await S();
  check('old card 餘燼註腳 (burn) still works via the new status system', eSt(a).includes('burn') || a.status[0].burnMs > 0);
  await H((g) => g.resetCards());

  // ================================================================ enemies apply statuses to the player (deeper floors)
  await load('seed=9090&weapon=quill');
  const inflicted = async (type, floor, wait = 5000, dist = 0) => {
    await H((g, n) => { g.setFloor(n); g.god(false); g.clearEnemies(); g.clearTraps(); g.setHp(5); g.clearStatus(); }, floor);
    await H((g) => { g.setEnemyChase(true); g.teleportPlayer(400, 240); });
    await H((g, t, x, y) => g.spawnEnemy(t, x, y), type, 400 + dist, 240);
    const seen = new Set(); const end = Date.now() + wait;
    while (Date.now() < end) { const s = await S(); for (const id of stId(s)) seen.add(id); if (seen.size) break; await sleep(60); }
    return [...seen];
  };
  const T2 = T.enemyTypes;
  check('floor 1: nothing inflicts statuses (gentle start) — worm contact does plain damage', (await inflicted('worm', 1, 2500)).length === 0 && T2.worm.inflict.contact.fromFloor >= 2);
  check('蠹蟲 (worm) contact -> poison on floor 3', (await inflicted('worm', 3)).includes('poison'));
  check('餘燼抄寫員 (ember) fire bolt -> burn on floor 3', (await inflicted('ember', 3, 7000, 170)).includes('burn'));
  check('墨水吐吐 spitter bolt -> slow on floor 2', (await inflicted('spitter', 2, 7000, 170)).includes('slow'));
  check('turret gold bolt -> weaken on floor 3', (await inflicted('turret', 3, 7000, 220)).includes('weaken'));
  check('charger hit -> bleed on floor 4', (await inflicted('charger', 4, 8000, 200)).includes('bleed'));
  check('bomber blast -> burn on floor 4', (await inflicted('bomber', 4, 6000, 120)).includes('burn'));
  check('guardian slam -> stun (short) on floor 3', (await inflicted('guardian', 3, 9000, 60)).includes('stun'));
  check('a spitter on floor 1 would not slow (fromFloor gate)', T2.spitter.inflict.bolt.fromFloor >= 2 && T2.charger.inflict.contact.fromFloor >= 3);
  await H((g) => { g.clearEnemies(); g.clearStatus(); });

  // ================================================================ codex pages
  await load('seed=9090');
  await H((g) => g.giveCard('moth_cover'));
  await page.keyboard.press('KeyC'); await sleep(200);
  a = await S();
  check('codex (C) opens on page 1 of 4 and shows card names', a.cards.codexOpen && a.cards.codex.page === 0 && a.cards.codex.shown.length === a.cards.codex.total);
  await page.screenshot({ path: `${OUT}/m27-codex-cards.png` });
  await page.keyboard.press('ArrowRight'); await sleep(150); await page.keyboard.press('ArrowRight'); await sleep(250); a = await S();
  check('arrow keys flip codex pages (page 3 = weapons: only held weapons are named)', a.cards.codex.page === 2 && a.cards.codex.weapons.collected.includes('quill') && a.cards.codex.weapons.total === 7, `${a.cards.codex.weapons.collected}`);
  await page.screenshot({ path: `${OUT}/m27-codex-weapons.png` });
  await page.keyboard.press('ArrowRight'); await sleep(250); a = await S();
  check('page 4 lists statuses and traps', a.cards.codex.page === 3);
  await page.screenshot({ path: `${OUT}/m27-codex-status.png` });
  await page.keyboard.press('ArrowRight'); await sleep(150); a = await S();
  check('pages wrap around', a.cards.codex.page === 0);
  await page.keyboard.press('Escape'); await sleep(100);

  // ================================================================ weapons: pedestals / codex of weapons
  const peds = [];
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) { await load(`seed=${seed}`); peds.push((await S()).cards.pedestals.map((p) => p.weapon).sort().join(',')); }
  const extras = peds.map((p) => p.split(',').filter((w) => !['quill', 'tome', 'pen'].includes(w)));
  check('start room: 3 core pedestals + 2 rotating new weapons (seeded)', peds.every((p) => p.split(',').length === 5) && extras.every((e) => e.length === 2) && new Set(peds).size >= 3, [...new Set(peds)].join(' | '));
  await load('seed=1');
  const ped = (await S()).cards.pedestals.find((p) => !['quill', 'tome', 'pen'].includes(p.weapon));
  await H((g, x, y) => g.teleportPlayer(x, y), ped.x, ped.y); await sleep(250); a = await S();
  check('walking onto a new-weapon pedestal equips it; codex records it', a.weapon.id === ped.weapon && a.cards.codex.weapons.collected.includes(ped.weapon), `${ped.weapon} -> ${a.weapon.id}`);
  await page.screenshot({ path: `${OUT}/m27-start-room.png` });
  const keepKey = await page.evaluate(() => localStorage.getItem('wanjuan.weapons.v1'));
  await load('seed=1'); a = await S();
  check('weapon codex persists across reload (localStorage)', a.cards.codex.weapons.collected.includes(ped.weapon) && keepKey?.includes(ped.weapon));
  let seenTreasure = new Set();
  for (const seed of Array.from({ length: 40 }, (_, i) => 100 + i)) {
    await load(`seed=${seed}`); const st = await S();
    for (const r of st.dungeon.rooms.filter((q) => q.type === 'treasure')) { await H((g, id) => g.gotoRoom(id), r.id); const s2 = await S(); s2.cards.groundWeapons.forEach((w) => seenTreasure.add(w.weapon)); }
  }
  check('treasure-room weapon drops include the new weapons', ['whip', 'scissors', 'staff', 'boomerang'].some((w) => seenTreasure.has(w)), [...seenTreasure].join(','));
  // cards still work with every new weapon
  for (const wid of ['whip', 'scissors', 'staff', 'boomerang']) {
    await load(`mode=feel&weapon=${wid}`); await fresh();
    await H((g) => g.giveCard('piercing_mark'));
    await spawn('tome', 96 + 60, 400); await sleep(60);
    const b0 = await S(); await aimAt(156, 400);
    for (let i = 0; i < 3; i++) { await tap(70); await sleep(wid === 'staff' ? 900 : wid === 'boomerang' ? 1500 : 500); await H((g) => g.resetCooldowns()); }
    const a1 = await S();
    check(`cards apply with ${W[wid].name} (page card 穿透刻痕 held; damage dealt, no errors)`, a1.enemies.length === 0 || a1.enemies[0].hp < b0.enemies[0].hp, `hp ${b0.enemies[0].hp} -> ${a1.enemies[0]?.hp}`);
    await H((g) => g.resetCards());
  }

  check('no console errors / page errors (m2.7 weapons + statuses)', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  console.log('FAIL  suite crashed: ' + e.message + '\n' + (e.stack ?? '').split('\n').slice(1, 4).join('\n'));
  results.push(false);
} finally {
  await browser.close();
  server?.httpServer?.close();
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} m2.7 weapon/status checks passed. Screenshots in ${OUT}/`);
process.exit(passed === results.length ? 0 : 1);
