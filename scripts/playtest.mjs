// Headless autoplay for 萬卷迷城 M0. Usage: npm run playtest  (builds first)
// Serves ./dist with vite preview, drives the game with simulated keys, reads
// window.__GAME_STATE__, fails on any console error, writes screenshots to ./playtest-output.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync, rmSync } from 'node:fs';

const OUT = 'playtest-output';
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f = (n) => Number(n).toFixed(1);

const server = await preview({ preview: { port: 4173, strictPort: false, open: false } });
const url = server.resolvedUrls.local[0];
console.log('serving', url);

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--mute-audio'],
});
const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });

const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`console.error: ${m.text()}`); });
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
page.on('requestfailed', (r) => consoleErrors.push(`requestfailed: ${r.url()}`));
page.on('response', (r) => { if (r.status() >= 400) consoleErrors.push(`http ${r.status()}: ${r.url()}`); });

const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__)));
const T = (fnBody, arg) => page.evaluate(`(${fnBody})(${JSON.stringify(arg ?? null)})`);
const shot = (name) => page.screenshot({ path: `${OUT}/${name}.png` });
const resetRun = async () => { await T(() => window.__GAME_TEST__.reset()); await sleep(80); };
const parkEnemy = () => T(() => { window.__GAME_TEST__.setEnemyChase(false); window.__GAME_TEST__.teleportEnemy(700, 60); });

let exitCode = 0;
try {
  await page.goto(url + '?mode=feel');
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 });
  await page.mouse.click(500, 350);
  await sleep(400);
  const s0 = await S();
  const tun = s0.tuning;
  console.log('tuning:', JSON.stringify(tun));
  check('game boots & tuning.json loaded', !!tun?.dodge && s0.player.hp === tun.player.maxHp, `hp ${s0.player.hp}/${tun.player.maxHp}`);

  // ---- 1. movement
  await parkEnemy();
  await page.keyboard.press('F3'); // debug overlay on for screenshots
  await shot('01-start-debug');
  const x0 = (await S()).player.x;
  await page.keyboard.down('KeyD');
  await sleep(500);
  const sMove = await S();
  await shot('02-moving');
  await page.keyboard.up('KeyD');
  check('player moves right with D', sMove.player.x - x0 > 40 && sMove.player.state === 'move', `dx=${f(sMove.player.x - x0)} state=${sMove.player.state} vx=${f(sMove.player.vx)}`);
  check('speed capped at maxSpeed', Math.hypot(sMove.player.vx, sMove.player.vy) <= tun.player.maxSpeed + 0.5, `|v|=${f(Math.hypot(sMove.player.vx, sMove.player.vy))}`);
  await sleep(500);
  const sStop = await S();
  check('friction stops player when keys released', Math.hypot(sStop.player.vx, sStop.player.vy) < 1 && sStop.player.state === 'idle', `state=${sStop.player.state}`);

  // 8-direction: diagonal speed not faster than cardinal
  await T(() => window.__GAME_TEST__.teleportPlayer(200, 240));
  await page.keyboard.down('KeyD'); await page.keyboard.down('KeyS');
  await sleep(400);
  const sDiag = await S();
  await page.keyboard.up('KeyD'); await page.keyboard.up('KeyS');
  check('diagonal movement normalized', Math.hypot(sDiag.player.vx, sDiag.player.vy) <= tun.player.maxSpeed + 0.5 && sDiag.player.vx > 50 && sDiag.player.vy > 50, `v=(${f(sDiag.player.vx)},${f(sDiag.player.vy)})`);
  await sleep(400);

  // ---- 2. wall / pillar collision
  await resetRun(); await parkEnemy();
  await T(() => window.__GAME_TEST__.teleportPlayer(300, 240)); // row of the centre pillar (x=384..416)
  await page.keyboard.down('KeyD'); await sleep(1200); await page.keyboard.up('KeyD');
  const sPillar = await S();
  const pillarLeft = 12 * s0.room.tile - tun.player.size / 2;
  check('pillar blocks movement', sPillar.player.x <= pillarLeft + 0.01 && sPillar.player.x > pillarLeft - 6, `x=${f(sPillar.player.x)} (limit ${pillarLeft})`);
  await T(() => window.__GAME_TEST__.teleportPlayer(300, 100));
  await page.keyboard.down('KeyD'); await sleep(3500); await page.keyboard.up('KeyD');
  const sWall = await S();
  const wallRight = s0.room.width - s0.room.tile - tun.player.size / 2;
  check('outer wall blocks movement', sWall.player.x <= wallRight + 0.01 && sWall.player.x > wallRight - 6, `x=${f(sWall.player.x)} (limit ${wallRight})`);
  await sleep(500);
  // dodge into wall cannot tunnel
  await T(() => window.__GAME_TEST__.teleportPlayer(700, 100));
  await page.keyboard.down('KeyD'); await page.keyboard.press('Space'); await sleep(450); await page.keyboard.up('KeyD');
  const sTunnel = await S();
  check('dodge cannot pass through wall', sTunnel.player.x <= wallRight + 0.01, `x=${f(sTunnel.player.x)}`);

  // ---- 3. dodge: distance, state, cooldown
  await resetRun(); await parkEnemy();
  await T(() => window.__GAME_TEST__.teleportPlayer(100, 240));
  await sleep(100);
  const dx0 = (await S()).player.x;
  await page.keyboard.down('KeyD');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => window.__GAME_STATE__.player.state === 'dodge', null, { polling: 'raf', timeout: 2000 });
  const sDodgeStart = await S();
  await sleep(100);
  await shot('03-dodge');
  await page.waitForFunction(() => window.__GAME_STATE__.dodge.elapsedMs < 0, null, { polling: 'raf', timeout: 3000 });
  await page.keyboard.up('KeyD');
  const sDodgeEnd = await S();
  const travelled = sDodgeEnd.player.x - dx0;
  check('dodge sets state=dodge and invulnerable at start', sDodgeStart.player.state === 'dodge' && sDodgeStart.player.invulnerable === true, `state=${sDodgeStart.player.state} inv=${sDodgeStart.player.invulnerable}`);
  check('dodge travels ~tuning distance', Math.abs(travelled - tun.dodge.distance) <= tun.dodge.distance * 0.15, `travelled=${f(travelled)} expected=${tun.dodge.distance}`);
  check('cooldown starts after dodge', sDodgeEnd.dodge.cooldownLeftMs > 0, `cooldownLeft=${f(sDodgeEnd.dodge.cooldownLeftMs)}ms`);
  await page.keyboard.press('Space');
  await sleep(60);
  check('cannot dodge during cooldown', (await S()).player.state !== 'dodge');
  await page.waitForFunction(() => window.__GAME_STATE__.dodge.cooldownLeftMs <= 0, null, { polling: 'raf', timeout: 3000 });
  await sleep(50);
  await page.keyboard.press('ShiftLeft');
  await sleep(50);
  check('can dodge again (Shift) after cooldown', (await S()).player.state === 'dodge');
  await sleep(400);

  // ---- 4. control: contact damage without dodge
  await resetRun(); await parkEnemy();
  await T(() => window.__GAME_TEST__.teleportPlayer(300, 100));
  await sleep(100); // let a frame publish the new position
  const hpBefore = (await S()).player.hp;
  await T(() => { const p = window.__GAME_STATE__.player; window.__GAME_TEST__.teleportEnemy(p.x, p.y); });
  await sleep(250);
  const sHit = await S();
  await shot('04-hurt');
  check('control: contact damage hurts when not dodging', sHit.player.hp === hpBefore - tun.enemy.contactDamage, `hp ${hpBefore} -> ${sHit.player.hp}`);
  await sleep(tun.hit.invulnMs - 250 - 100); // still inside post-hit invuln
  const sHit2 = await S();
  check('post-hit invulnerability prevents repeat hits', sHit2.player.hp === sHit.player.hp, `hp=${sHit2.player.hp}`);
  await sleep(300);
  await T(() => { const p = window.__GAME_STATE__.player; window.__GAME_TEST__.teleportEnemy(p.x, p.y); });
  await sleep(200);
  check('can be hit again after invuln expires', (await S()).player.hp < sHit.player.hp, `hp=${(await S()).player.hp}`);

  // ---- 5. i-frames: enemy glued to player during a dodge
  await resetRun(); await parkEnemy();
  await T(() => window.__GAME_TEST__.teleportPlayer(300, 100));
  await sleep(100);
  await T(() => {
    window.__LOG__ = [];
    const loop = () => {
      const s = window.__GAME_STATE__;
      const hurt = s.player.hp < s.player.maxHp;
      if (!hurt && (s.dodge.elapsedMs >= 0 || window.__LOG__.length > 0)) window.__GAME_TEST__.teleportEnemy(s.player.x, s.player.y);
      if (s.dodge.elapsedMs >= 0 || window.__LOG__.length > 0) window.__LOG__.push({ el: s.dodge.elapsedMs, inv: s.player.invulnerable, hp: s.player.hp, win: s.dodge.inIFrameWindow });
      if (window.__LOG__.length < 90) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  await page.keyboard.down('KeyD'); await page.keyboard.press('Space');
  await sleep(900); await page.keyboard.up('KeyD');
  const log = await page.evaluate(() => window.__LOG__);
  const maxHp = tun.player.maxHp;
  const win = log.filter((e) => e.el >= tun.dodge.iFrameStartMs && e.el < tun.dodge.iFrameEndMs - 20);
  const hpInWindow = Math.min(...win.map((e) => e.hp));
  const firstDmg = log.findIndex((e) => e.hp < maxHp);
  const finalHp = log[log.length - 1].hp;
  console.log(`i-frame log: ${log.length} frames, ${win.length} inside i-frame window, min hp in window=${hpInWindow}, first damage at frame #${firstDmg} (el=${firstDmg >= 0 ? f(log[firstDmg].el) : 'n/a'}ms)`);
  check('i-frames: no damage while enemy overlaps during i-frame window', win.length >= 5 && hpInWindow === maxHp && win.every((e) => e.inv), `frames=${win.length}, hp stayed ${hpInWindow}/${maxHp}`);
  const lastSafeEl = firstDmg > 0 ? log[firstDmg - 1].el : -1;
  check('i-frames: damage lands only after the window closes (recovery)', finalHp === maxHp - tun.enemy.contactDamage && firstDmg > 0 && lastSafeEl >= tun.dodge.iFrameEndMs - 40, `final hp=${finalHp}/${maxHp}, last safe frame at ${f(lastSafeEl)}ms (window ends ${tun.dodge.iFrameEndMs}ms)`);

  // ---- 6. no-dodge vs dodge, same overlap: summary comparison
  check('i-frame result differs from no-dodge control', hpInWindow > sHit.player.hp, `with dodge: ${hpInWindow}, without: ${sHit.player.hp}`);


  // ---- 8. death: stand still, let the chasing enemy hit until HP 0, then watch what happens
  await resetRun();
  await T(() => { window.__GAME_TEST__.setEnemyChase(true); window.__GAME_TEST__.teleportPlayer(300, 176); window.__GAME_TEST__.teleportEnemy(600, 176); });
  await page.evaluate(() => {
    window.__DEATHLOG__ = [];
    const loop = () => {
      const s = window.__GAME_STATE__;
      window.__DEATHLOG__.push({ t: s.time, hp: s.player.hp, st: s.player.state, d: Math.hypot(s.enemy.x - s.player.x, s.enemy.y - s.player.y), stun: s.player.stunLeftMs });
      if (window.__DEATHLOG__.length < 900) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  await page.waitForFunction(() => window.__GAME_STATE__.player.hp <= 0, null, { polling: 'raf', timeout: 20000 });
  await sleep(1500);
  const sDead = await S();
  await shot('06-death');
  const sep = Math.max(tun.enemy.separationPx ?? 0, (tun.player.size + tun.enemy.size) / 2);
  const dDead = Math.hypot(sDead.enemy.x - sDead.player.x, sDead.enemy.y - sDead.player.y);
  check('death: HP 0 enters a dead state', sDead.player.dead === true && sDead.player.state === 'dead', `state=${sDead.player.state} dead=${sDead.player.dead}`);
  check('death: overlay is visible', sDead.ui?.deathOverlayVisible === true, `overlay=${sDead.ui?.deathOverlayVisible}`);
  check('death: HP display shows 0 hearts', sDead.ui?.heartsFilled === 0 && sDead.player.hp === 0, `hearts=${sDead.ui?.heartsFilled}`);
  await sleep(1000);
  const sDead2 = await S();
  const dDead2 = Math.hypot(sDead2.enemy.x - sDead2.player.x, sDead2.enemy.y - sDead2.player.y);
  check('death: enemy frozen and not overlapping the player', Math.abs(dDead2 - dDead) < 1 && dDead2 >= sep - 0.5 && dDead2 > (tun.player.size + tun.enemy.size) / 2 - 0.5, `dist ${f(dDead)} -> ${f(dDead2)} (separation >= ${sep})`);
  // dead player cannot move or dodge
  await page.keyboard.press('ShiftLeft'); await sleep(60);
  await page.keyboard.down('KeyA'); await sleep(300); await page.keyboard.up('KeyA');
  const sDead3 = await S();
  check('death: dodge / movement ignored while dead', sDead3.player.dead === true && sDead3.dodge.elapsedMs < 0 && Math.hypot(sDead3.player.x - sDead2.player.x, sDead3.player.y - sDead2.player.y) < 0.5, `state=${sDead3.player.state}`);
  // enemy never sat on the player for long while alive either
  const dl = await page.evaluate(() => window.__DEATHLOG__);
  const overlapThresh = (tun.player.size + tun.enemy.size) / 2 - 2;
  let run = 0, maxRunMs = 0, prev = null;
  for (const e of dl) { if (e.d < overlapThresh) { if (prev !== null) run += e.t - prev; maxRunMs = Math.max(maxRunMs, run); } else run = 0; prev = e.t; }
  check('enemy never overlaps the player for long (push-out after hits)', maxRunMs < 250, `longest overlap streak ${f(maxRunMs)}ms over ${dl.length} frames`);
  // R while dead only reloads tuning, no restart
  await page.keyboard.press('KeyR'); await sleep(150);
  check('R while dead does not restart', (await S()).player.dead === true);
  // restart with Enter
  await page.keyboard.press('Enter'); await sleep(150);
  await T(() => window.__GAME_TEST__.setEnemyChase(false));
  const sRestart = await S();
  check('restart (Enter): HP full, alive, overlay hidden', sRestart.player.dead === false && sRestart.player.hp === tun.player.maxHp && sRestart.ui?.deathOverlayVisible === false && sRestart.ui?.heartsFilled === tun.player.maxHp, `hp=${sRestart.player.hp} dead=${sRestart.player.dead}`);
  check('restart (Enter): positions + cooldowns reset (enemy may have chased ~10px in 150ms)', Math.abs(sRestart.player.x - 96) < 1 && Math.abs(sRestart.enemy.x - 672) < 15 && sRestart.dodge.cooldownLeftMs === 0 && sRestart.dodge.elapsedMs < 0, `player x=${f(sRestart.player.x)} enemy x=${f(sRestart.enemy.x)}`);
  await page.keyboard.press('ShiftLeft'); await sleep(60);
  const sDodgeAfter = await S();
  check('restart (Enter): dodge works again', sDodgeAfter.player.state === 'dodge', `state=${sDodgeAfter.player.state}`);
  await sleep(900);

  // ---- 9. die again, restart with Space
  await T(() => { window.__GAME_TEST__.setEnemyChase(false); });
  for (let i = 0; i < tun.player.maxHp + 1; i++) {
    await T(() => { const p = window.__GAME_STATE__.player; window.__GAME_TEST__.teleportEnemy(p.x, p.y); });
    await sleep(tun.hit.invulnMs + 150);
  }
  const sDead4 = await S();
  check('death by rapid repeated teleported hits (HP never below 0)', sDead4.player.dead === true && sDead4.player.hp === 0, `hp=${sDead4.player.hp} dead=${sDead4.player.dead}`);
  await page.keyboard.press('Space'); await sleep(150);
  const sRestart2 = await S();
  check('restart (Space while dead): alive with full HP', sRestart2.player.dead === false && sRestart2.player.hp === tun.player.maxHp && sRestart2.dodge.elapsedMs < 0, `hp=${sRestart2.player.hp} state=${sRestart2.player.state}`);

  // ---- 10. hurt state always times out; dodge works after hurt
  await resetRun();
  await T(() => { window.__GAME_TEST__.setEnemyChase(false); window.__GAME_TEST__.teleportEnemy(700, 60); window.__GAME_TEST__.teleportPlayer(300, 240); });
  await sleep(100);
  await T(() => { const p = window.__GAME_STATE__.player; window.__GAME_TEST__.teleportEnemy(p.x, p.y); });
  await sleep(60);
  const sHurtNow = await S();
  await sleep(tun.hit.stunMs + 150);
  const sHurtLater = await S();
  check('hurt state times out after stunMs', sHurtNow.player.state === 'hurt' && sHurtLater.player.state !== 'hurt' && sHurtLater.player.stunLeftMs === 0, `${sHurtNow.player.state} -> ${sHurtLater.player.state}, stun=${sHurtLater.player.stunLeftMs}`);
  await page.keyboard.press('ShiftLeft'); await sleep(60);
  check('dodge works after hurt ends (during post-hit invuln)', (await S()).player.state === 'dodge');
  await sleep(900);
  const dSep = await S();
  const sepMin = Math.max(tun.enemy.separationPx ?? 0, (tun.player.size + tun.enemy.size) / 2);
  check('enemy pushed away from player after a hit', Math.hypot(dSep.enemy.x - dSep.player.x, dSep.enemy.y - dSep.player.y) >= sepMin - 0.5, `dist=${f(Math.hypot(dSep.enemy.x - dSep.player.x, dSep.enemy.y - dSep.player.y))}`);

  // ---- 11. hit during dodge recovery
  await resetRun(); await parkEnemy();
  await T(() => window.__GAME_TEST__.teleportPlayer(300, 240)); await sleep(100);
  await page.keyboard.down('KeyD'); await page.keyboard.press('Space');
  await page.waitForFunction((end) => window.__GAME_STATE__.dodge.elapsedMs >= end + 10, tun.dodge.iFrameEndMs, { polling: 'raf', timeout: 2000 });
  await T(() => { const p = window.__GAME_STATE__.player; window.__GAME_TEST__.teleportEnemy(p.x, p.y); });
  await sleep(50); await page.keyboard.up('KeyD');
  const sRec = await S();
  await sleep(tun.hit.stunMs + tun.dodge.cooldownMs + 200);
  await page.keyboard.press('ShiftLeft'); await sleep(60);
  const sRec2 = await S();
  check('hit during dodge recovery: hurts, cancels the roll, dodge usable after cooldown', sRec.player.hp === tun.player.maxHp - 1 && sRec.dodge.elapsedMs < 0 && sRec2.player.state === 'dodge', `hp=${sRec.player.hp} then state=${sRec2.player.state}`);
  await sleep(900);

  // ---- 12. dodge pressed at the cooldown edge
  await resetRun(); await parkEnemy();
  await page.keyboard.press('Space'); await sleep(40);
  await page.waitForFunction((cd) => { const c = window.__GAME_STATE__.dodge.cooldownLeftMs; return c > 0 && c < cd * 0.2; }, tun.dodge.cooldownMs, { polling: 'raf', timeout: 3000 });
  await page.keyboard.press('Space'); // within input buffer before cooldown ends
  await sleep(tun.dodge.inputBufferMs + 150);
  const sEdge = await S();
  check('dodge buffered at cooldown edge fires once cooldown ends', sEdge.dodge.elapsedMs >= 0, `dodge elapsed=${f(sEdge.dodge.elapsedMs)} cd=${f(sEdge.dodge.cooldownLeftMs)}`);
  await sleep(900);

  // ---- 7. fps
  await resetRun(); await parkEnemy();
  await sleep(1500);
  const sFps = await S();
  check('runs at playable FPS in headless (software GL)', sFps.fps >= 20, `fps=${f(sFps.fps)}`);
  await shot('05-final');
} catch (err) {
  check('playtest ran without exception', false, String(err?.stack ?? err));
} finally {
  await browser.close();
  await server.close();
}

check('no console errors / page errors / failed requests', consoleErrors.length === 0, consoleErrors.join(' | '));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots in ${OUT}/`);
if (failed.length) exitCode = 1;
process.exit(exitCode);
