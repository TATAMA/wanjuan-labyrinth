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
  await page.goto(url);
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

  // ---- 7. death & fps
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
