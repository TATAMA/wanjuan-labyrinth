// HUD placement (2026-12-17): the bottom HUD (wheel selection bar, gold frame, 「滾輪切換」 label, Q/E, items 1-4, binder,
// owned-card icons) must not overlap any door or the room floor, at res 1/2/3, in rooms with a south door; the wheel pop-up
// must draw above the start-room hint box. SHOTS_DIR=... writes screenshots.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';
const SHOTS = process.env.SHOTS_DIR ?? '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4259, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
const hit = (a, b) => a.x < b.x + b.w - 0.01 && a.x + a.w > b.x + 0.01 && a.y < b.y + b.h - 0.01 && a.y + a.h > b.y + 0.01;
try {
  for (const res of [1, 2, 3]) {
    const page = await (await browser.newContext({ viewport: { width: 1600, height: 1000 } })).newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${base}?seed=7&weapon=quill&res=${res}&cb=${Date.now()}`);
    await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 30000 });
    await sleep(500);
    for (const c of ['n_gust', 'n_tear']) await page.evaluate((id) => window.__GAME_TEST__.giveCard(id), c);
    const rooms = await page.evaluate(() => window.__GAME_STATE__.dungeon.rooms.filter((r) => r.doors.s >= 0).map((r) => r.id));
    let checked = 0, badDoor = [], badRoom = [], southRooms = 0;
    for (const id of rooms) {
      await page.evaluate((id) => { window.__GAME_TEST__.gotoRoom(id); window.__GAME_TEST__.clearEnemies?.(); }, id);
      await sleep(350);
      if ((await page.evaluate(() => window.__GAME_STATE__.cards?.choice?.open))) { await sleep(350); await page.keyboard.press('Digit1'); await sleep(80); await page.keyboard.press('Enter'); await sleep(100); }
      const h = await page.evaluate(() => window.__GAME_STATE__.hud);
      if (!h.doors.some((d) => d.dir === 's')) continue;
      southRooms++;
      for (const r of h.rects) {
        checked++;
        if (hit(r, h.room)) badRoom.push(`${id}:${r.bottom}@${r.x},${r.y}`);
        for (const d of h.doors) if (hit(r, d)) badDoor.push(`${id}:${d.dir}:${r.bottom}@${r.x},${r.y}`);
      }
      if (SHOTS && southRooms === 1) { const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()); await page.screenshot({ path: `${SHOTS}/hud-bottom-door-res${res}.png`, clip: b }); }
    }
    check(`res=${res}: rooms with a south door checked (${southRooms}), HUD objects ${checked}`, southRooms >= 1 && checked >= 5);
    check(`res=${res}: no bottom-HUD object overlaps any door`, badDoor.length === 0, badDoor.slice(0, 4).join(' '));
    check(`res=${res}: no bottom-HUD object overlaps the room floor area`, badRoom.length === 0, badRoom.slice(0, 4).join(' '));
    await page.close();
  }
  // pop-up above the hint box in the start room
  const page = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
  await page.goto(`${base}?seed=7&weapon=quill&cb=${Date.now()}`);
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 30000 });
  await page.mouse.move(683, 384); await sleep(400);
  const hint = await page.evaluate(() => window.__GAME_STATE__.ui.startHintVisible);
  await page.mouse.wheel(0, 100); await sleep(150);
  const dep = await page.evaluate(() => { const s = window.__GAME_STATE__; return s.wheel.pop; });
  const depths = await page.evaluate(() => window.__GAME_STATE__.wheel.popDepth ?? null);
  check('start room hint visible while testing the pop-up', hint === true);
  check('wheel pop-up shows in the start room above the hint box (depth 35 > hint 34)', !!dep && depths !== null && depths > 34, `pop ${JSON.stringify(dep)} depth ${depths}`);
  if (SHOTS) { await page.mouse.wheel(0, 100); await sleep(150); const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()); await page.screenshot({ path: `${SHOTS}/wheel-popup-start-room.png`, clip: b }); }
  check('no page errors', errors.length === 0, errors.join(' | '));
  await page.close();
} finally { await browser.close(); server?.close(); }
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
