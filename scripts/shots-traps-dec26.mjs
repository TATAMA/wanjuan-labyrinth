import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';
const outDir = '/workspace/wanjuan-labyrinth-shots-m3/dec26-traps';
mkdirSync(outDir, { recursive: true });
const server = await preview({ preview: { port: 4271, open: false } });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = [];
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1136 } });
  page.on('pageerror', (e) => errs.push(e.message));
  const canvas = page.locator('canvas');
  const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__)));
  const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
  const load = async (qs) => { await page.goto(base + '?' + qs); await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 25000 }); await sleep(700); };
  await load('seed=3&res=2');
  await canvas.screenshot({ path: outDir + '/start-intro-fixed.png' });
  for (const fl of [1, 2, 3, 4, 5]) {
    await load('seed=' + (fl * 7 + 3) + '&res=2');
    if (fl > 1) { await H((g, f) => g.setFloor(f), fl); await sleep(500); }
    let s = await S();
    let best = null;
    for (const rm of s.dungeon.rooms.filter((r) => r.type === 'combat')) {
      await H((g, id) => g.gotoRoom(id), rm.id); await sleep(350);
      const st = await S();
      if (!best || st.floorTraps.length > best.n) best = { id: rm.id, n: st.floorTraps.length };
    }
    if (!best) continue;
    await H((g, id) => g.gotoRoom(id), best.id); await sleep(300);
    await H((g) => { g.clearEnemies(); g.setEnemyChase(false); g.god(true); });
    // wait until timed traps are warning / active so telegraphs show
    for (let i = 0; i < 60; i++) { const st = await S(); if (st.floorTraps.some((t) => t.phase === 'warn' || t.phase === 'active') || st.floorTraps.every((t) => t.kind === 'pool' || t.kind === 'plate')) break; await sleep(100); }
    await sleep(200);
    const st = await S();
    console.log('floor', fl, 'room', best.id, JSON.stringify(st.floorTraps.map((t) => [t.kind, t.skin, t.size, t.c, t.r, t.phase, t.toxic])));
    await canvas.screenshot({ path: `${outDir}/traps-f${fl}-combat.png` });
  }
  console.log('errors', JSON.stringify(errs));
} finally { await browser.close(); server.httpServer.close(); }
