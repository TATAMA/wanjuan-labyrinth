// Mouse-aim attack checks for 萬卷迷城. Run via `npm run playtest`.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';
const OUT = 'playtest-output';
mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f = (n) => Number(n).toFixed(1);
const wrapDeg = (d) => { while (d > 180) d -= 360; while (d < -180) d += 360; return d; };

const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4196, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const VIEWPORTS = [[1366, 768], [1920, 1080], [915, 412]];
// enemy offsets from the player (px), various angles incl. non-8-direction ones
const DIRS = [
  ['right', 40, 0], ['up', 0, -40], ['left', -40, 0], ['down', 0, 40],
  ['30deg', 40 * Math.cos(Math.PI / 6), 40 * Math.sin(Math.PI / 6)], ['-135deg', -28, -28],
];

try {
  for (const [vw, vh] of VIEWPORTS) {
    const ctx = await browser.newContext({ viewport: { width: vw, height: vh } });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
    await page.goto(`${base}?mode=feel`);
    await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 });
    await page.waitForTimeout(300);
    const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__)));
    const box = () => page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON());
    const toScreen = async (wx, wy) => { const b = await box(); const q = await page.evaluate(([x, y]) => window.__GAME_TEST__.proj(x, y), [wx, wy]); return { x: b.left + (q.x * b.width) / 800, y: b.top + (q.y * b.height) / 568 }; };   // 3/4 view: world -> projected screen
    const tag = `${vw}x${vh}`;

    // context menu + selection
    const cm = await page.evaluate(async () => {
      const c = document.querySelector('canvas');
      const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
      c.dispatchEvent(ev);
      await new Promise((r) => setTimeout(r, 150));
      return { prevented: ev.defaultPrevented, userSelect: getComputedStyle(c).userSelect, count: window.__GAME_STATE__.aim.contextMenuPrevented };
    });
    check(`${tag}: right-click context menu prevented on canvas, no text selection`, cm.prevented && cm.userSelect === 'none' && cm.count >= 1, JSON.stringify(cm));

    for (const [name, ox, oy] of DIRS) {
      await page.evaluate(() => {
        const g = window.__GAME_TEST__;
        g.reset(); g.setEnemyChase(false); g.clearEnemies();
        g.teleportPlayer(300, 200);
      });
      await sleep(80);
      // enemy in the aim direction, and a decoy in the opposite direction (same distance)
      await page.evaluate(([x, y]) => { window.__GAME_TEST__.spawnEnemy('inkblot', x, y); window.__GAME_TEST__.spawnEnemy('inkblot', 600 - x, 400 - y); }, [300 + ox, 200 + oy]);
      await sleep(700); // spawn grace
      const before = await S();
      const target = before.enemies.find((e) => Math.hypot(e.x - (300 + ox), e.y - (200 + oy)) < 1);
      const decoy = before.enemies.find((e) => e.id !== target.id);
      const cur = await toScreen(300 + ox * 4, 200 + oy * 4);
      await page.mouse.move(cur.x, cur.y);
      await sleep(60);
      const aimed = await S();
      const expDeg = (Math.atan2(oy, ox) * 180) / Math.PI;
      const err = Math.abs(wrapDeg(aimed.aim.angleDeg - expDeg));
      check(`${tag}: aim angle matches cursor (${name})`, aimed.aim.source === 'mouse' && err < 2.5, `aim ${f(aimed.aim.angleDeg)}° expected ${f(expDeg)}°`);
      if (name === '-135deg' && vw === 1366) await page.screenshot({ path: `${OUT}/aim-indicator-before-attack.png` });
      await page.mouse.down();
      await sleep(30);
      await page.mouse.up();
      if (name === '30deg' && vw === 1366) await page.screenshot({ path: `${OUT}/aim-slash-30deg.png` });
      await sleep(350);
      const after = await S();
      const tAfter = after.enemies.find((e) => e.id === target.id);
      const dAfter = after.enemies.find((e) => e.id === decoy.id);
      const tHp = tAfter ? tAfter.hp : 0;
      check(`${tag}: left click hits enemy toward cursor (${name})`, tHp === target.hp - 1, `hp ${target.hp} -> ${tHp}`);
      check(`${tag}: enemy opposite the cursor is not hit (${name})`, dAfter && dAfter.hp === decoy.hp, `decoy hp ${decoy.hp} -> ${dAfter ? dAfter.hp : 'gone'}`);
    }

    // hold to auto-repeat at cooldown
    await page.evaluate(() => { const g = window.__GAME_TEST__; g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.teleportPlayer(300, 200); });
    await sleep(80);
    const s0 = await S();
    const swings0 = s0.attack.swings;
    const cd = s0.tuning.attack.cooldownMs;
    const cur = await toScreen(600, 240);
    await page.mouse.move(cur.x, cur.y);
    await page.evaluate(() => {
      window.__SWING_T__ = [];
      let last = window.__GAME_STATE__.attack.swings;
      const loop = () => { const n = window.__GAME_STATE__.attack.swings; if (n !== last) { window.__SWING_T__.push(performance.now()); last = n; } if (window.__SWING_T__.length < 50) requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
    });
    await page.mouse.down();
    await sleep(1300);
    await page.mouse.up();
    await sleep(100);
    const times = await page.evaluate(() => window.__SWING_T__);
    const gaps = times.slice(1).map((t, i) => t - times[i]);
    const avg = gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length);
    const s1 = await S();
    check(`${tag}: holding left button auto-repeats at the attack cooldown`, times.length >= 4 && Math.abs(avg - cd) < 40 && s1.attack.swings - swings0 === times.length, `${times.length} swings, avg gap ${f(avg)}ms (cooldown ${cd}ms)`);
    await sleep(700);
    const s2 = await S();
    check(`${tag}: releasing the button stops attacking`, s2.attack.swings === s1.attack.swings, `${s1.attack.swings} -> ${s2.attack.swings}`);

    // keyboard fallback J aims at cursor
    await page.evaluate(() => { const g = window.__GAME_TEST__; g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.teleportPlayer(300, 200); g.spawnEnemy('inkblot', 300, 160); });
    await sleep(700);
    const up = await toScreen(300, 40);
    await page.mouse.move(up.x, up.y);
    await sleep(60);
    await page.keyboard.press('KeyJ');
    await sleep(300);
    const sj = await S();
    const ej = sj.enemies.find((e) => Math.abs(e.x - 300) < 3);
    check(`${tag}: J attacks toward the cursor`, ej && ej.hp === 2 && sj.attack.swings >= 1, `enemy hp ${ej ? ej.hp : '?'}`);

    // hit-stop + knockback along aim
    await page.evaluate(() => { const g = window.__GAME_TEST__; g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.teleportPlayer(300, 200); g.spawnEnemy('inkblot', 336, 200); });
    await sleep(700);
    const rt = await toScreen(600, 200);
    await page.mouse.move(rt.x, rt.y);
    await page.evaluate(() => {
      window.__STOP__ = 0;
      let lf = window.__GAME_STATE__.simSteps, lt = performance.now();
      const loop = () => { const s = window.__GAME_STATE__; const now = performance.now(); if (s.simSteps === lf && now - lt > 30) window.__STOP__ = Math.max(window.__STOP__, now - lt); if (s.simSteps !== lf) { lf = s.simSteps; lt = now; } requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
    });
    await page.mouse.down(); await sleep(30); await page.mouse.up();
    await sleep(250);
    const sk = await S();
    const stop = await page.evaluate(() => window.__STOP__);
    const ek = sk.enemies[0];
    check(`${tag}: enemy knocked back along the aim direction (to the right)`, ek && ek.x > 336 + 12 && Math.abs(ek.y - 200) < 3, `enemy x 336 -> ${ek ? f(ek.x) : '?'}`);
    check(`${tag}: short hit-stop on hit`, stop >= s0.tuning.attack.hitStopMs * 0.5, `longest frame gap ${f(stop)}ms (hitStopMs ${s0.tuning.attack.hitStopMs})`);

    // dodge toward cursor when standing still
    await page.evaluate(() => { const g = window.__GAME_TEST__; g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.teleportPlayer(300, 240); });
    await sleep(80);
    const dc = await toScreen(300, 40);
    await page.mouse.move(dc.x, dc.y);
    await sleep(60);
    await page.keyboard.press('Space');
    await sleep(350);
    const sd = await S();
    check(`${tag}: standing-still dodge goes toward the cursor (up)`, sd.player.y < 240 - 60 && Math.abs(sd.player.x - 300) < 3, `player y 240 -> ${f(sd.player.y)}, x ${f(sd.player.x)}`);
    check(`${tag}: no console errors`, errs.length === 0, errs.join(' | '));
    await ctx.close();
  }
} catch (err) {
  check('aim playtest ran without exception', false, String(err?.stack ?? err));
} finally {
  await browser.close();
  if (server) await server.close();
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} aim checks passed. Screenshots in ${OUT}/`);
process.exit(passed === results.length ? 0 : 1);
