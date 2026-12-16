// Mouse-wheel cycling (2026-12-17): main weapon (1) + up to 3 hotkey card slots (2-4), empty slots skipped, one direction only,
// either wheel direction = next; the attack button uses the selection; head pop-up ~0.6 s; one notch = one step (trackpad bursts);
// page scroll prevented; R/F/V still work as a silent fallback. SHOTS_DIR=... writes screenshots.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';
const SHOTS = process.env.SHOTS_DIR ?? '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4258, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
try {
  const page = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  const S = async () => { await sleep(40); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); };
  const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
  const load = async (cards) => {
    await page.goto(`${base}?seed=7&weapon=quill&cb=${Date.now()}`);
    await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 30000 });
    await page.mouse.move(683, 384); await sleep(300);
    for (const c of cards) { await H((g, id) => g.giveCard(id), c); await sleep(80); }
    await H((g) => { g.clearEnemies(); g.teleportPlayer(400, 240); }); await sleep(200);
  };
  const notch = async (dy) => { await page.mouse.wheel(0, dy); await sleep(220); return (await S()).wheel.sel; };
  // 1 entry
  await load([]);
  let st = await S();
  check('1 entry (weapon only): selection stays on the weapon', st.wheel.entries.join() === '0' && (await notch(100)) === 0 && (await notch(-100)) === 0, JSON.stringify(st.wheel));
  // 2 entries: weapon + 1 card
  await load(['n_gust']);
  st = await S();
  const seq2 = []; for (const dy of [100, -100, 100, -100]) seq2.push(await notch(dy));
  check('2 entries: wheel goes 1→2→1→2 (either direction advances)', st.wheel.entries.join() === '0,1' && seq2.join() === '1,0,1,0', `entries ${st.wheel.entries} seq ${seq2}`);
  // 4 entries
  await load(['n_gust', 'n_tear', 'n_patch']);
  st = await S();
  const seq4 = []; for (const dy of [100, 100, -100, 100, 100]) seq4.push(await notch(dy));
  check('4 entries: wheel goes 1→2→3→4→1→2 (wraps, never reverses)', st.wheel.entries.join() === '0,1,2,3' && seq4.join() === '1,2,3,0,1', `entries ${st.wheel.entries} seq ${seq4}`);
  // trackpad burst: many small deltas in a row = one step
  const before = (await S()).wheel.steps;
  for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 8); await sleep(12); }
  await sleep(300);
  const after = (await S()).wheel.steps;
  check('trackpad burst (12 small events) = one step', after - before === 1, `${before} -> ${after}`);
  const prevented = await page.evaluate(() => { const e = new WheelEvent('wheel', { deltaY: 100, cancelable: true }); document.querySelector('canvas').dispatchEvent(e); return e.defaultPrevented; });
  check('wheel over the canvas does not scroll the page (default prevented)', prevented);
  // head pop-up
  await notch(100);
  const p1 = await S();
  await sleep(750);
  const p2 = await S();
  check('switch shows a pop-up above the cat for about 0.6 s', !!p1.wheel.pop && p1.wheel.pop.y < p1.player.y - 20 && !p2.wheel.pop, JSON.stringify([p1.wheel.pop, p2.wheel.pop]));
  if (SHOTS) { await notch(100); const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()); await page.screenshot({ path: `${SHOTS}/wheel-popup.png`, clip: b }); }
  // attack button uses the selected card
  await load(['n_gust']);
  await H((g) => g.damageEnemyIdx ? null : null);
  let s0 = await S();
  await notch(100);   // -> card slot 1
  const hpBefore = (await S()).cards.binder.hot;
  await page.keyboard.press('j'); await sleep(250);
  let s1 = await S();
  check('selected card: J uses the card (uses go down), no weapon swing needed', s1.wheel.sel === 1 && JSON.stringify(s1.cards.binder.hot) !== JSON.stringify(hpBefore), `${JSON.stringify(hpBefore)} -> ${JSON.stringify(s1.cards.binder.hot)}`);
  const sw = s1.attack.swings;
  await page.mouse.down(); await sleep(400); await page.mouse.up(); await sleep(200);
  s1 = await S();
  check('selected card: holding the left button does not swing the weapon', s1.attack.swings === sw, `${sw} -> ${s1.attack.swings}`);
  // movement still works right after a switch (no input lock)
  await notch(100);
  const a = (await S()).player.x; await page.keyboard.down('ArrowRight'); await sleep(250); await page.keyboard.up('ArrowRight');
  check('switching never blocks movement', (await S()).player.x - a > 15);
  // R/F/V fallback
  await load(['n_gust']);
  const h0 = JSON.stringify((await S()).cards.binder.hot);
  await page.keyboard.press('r'); await sleep(250);
  check('R still uses hotkey slot 1 (silent fallback)', JSON.stringify((await S()).cards.binder.hot) !== h0);
  const ui = await page.evaluate(() => document.body.innerText);
  check('no page errors', errors.length === 0, errors.join(' | '));
} finally { await browser.close(); server?.close(); }
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
