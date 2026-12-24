// M3 2026-12-24 (b): start-room pedestals clear of props, closeable start-room intro box, card-drop pickup confirmation + 12-card replacement.
import { chromium } from 'playwright';
import { preview } from 'vite';

const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4263, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
const TILE = 32;
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  const S = async () => { await sleep(40); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); };
  const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
  const open = async (qs) => { await page.goto(`${base}?${qs}`); await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 }); await sleep(400); };
  const box = () => page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON());
  const clickFlat = async (x, y) => { const b = await box(); await page.mouse.click(b.left + (x * b.width) / 800, b.top + (y * b.height) / 568); await sleep(200); };

  // ---------------- 1. start room pedestals
  for (const seed of [1, 5, 9]) {
    await open(`seed=${seed}`);
    const info = await page.evaluate(() => ({ grid: window.__GAME_TEST__.roomGrid(), pieces: window.__GAME_TEST__.decorPieces(), peds: window.__GAME_STATE__.cards.pedestals, counter: window.__GAME_STATE__.expansion?.counter ?? null }));
    const grid = info.grid;
    const problems = [];
    for (const p of info.peds) {
      const pc = Math.floor(p.x / TILE), pr = Math.floor(p.y / TILE);
      // walkable floor on the pedestal tile and its 8 neighbours (generous clear space, radius 1 tile)
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (grid[pr + dr][pc + dc] === '#') problems.push(`${p.weapon}: wall at ${pc + dc},${pr + dr}`);
      // no set-piece art within 40 px of the pedestal centre (sim bounds)
      for (const b of info.pieces) {
        const nx = Math.max(b.x, Math.min(p.x, b.x + b.w)), ny = Math.max(b.y, Math.min(p.y, b.y + b.h));
        const d = Math.hypot(p.x - nx, p.y - ny);
        if (d < 40) problems.push(`${p.weapon}: prop at ${Math.round(b.x)},${Math.round(b.y)} dist ${d.toFixed(1)}`);
      }
      if (info.counter && Math.hypot(info.counter.x - p.x, info.counter.y - p.y) < 80) problems.push(`${p.weapon}: near counter`);
      // pedestal tile is not a door tile
      if (pr === 0 || pc === 0 || pr === grid.length - 1 || pc === grid[0].length - 1) problems.push(`${p.weapon}: on border`);
    }
    const xs = info.peds.map((p) => p.x);
    const even = xs.length === 3 && Math.abs((xs[1] - xs[0]) - (xs[2] - xs[1])) < 1;
    check(`seed ${seed}: 3 pedestals evenly spaced with clear floor (no wall / prop / counter within ~1 tile)`, problems.length === 0 && even, problems.join('; ') || JSON.stringify(info.peds.map((p) => [p.weapon, p.x, p.y])));
  }
  // walk onto each pedestal (real keyboard movement from spawn)
  await open('seed=5');
  let s = await S();
  let walkOk = true; const walkDetail = [];
  for (const p of s.cards.pedestals) {
    // go down to row of pedestals then sideways: teleport near, then walk with keys onto it
    await H((g, x, y) => g.teleportPlayer(x, y), p.x, p.y - 60);
    await page.keyboard.down('KeyS');
    for (let k = 0; k < 30 && (await S()).player.y < p.y - 6; k++) await sleep(50);   // walk down until on the pedestal row
    await page.keyboard.up('KeyS'); await sleep(150);
    const st = await S();
    const ok = st.weapon.id === p.weapon;
    walkOk &&= ok; walkDetail.push(`${p.weapon}:${st.weapon.id}@${st.player.x.toFixed(0)},${st.player.y.toFixed(0)}`);
  }
  check('walking onto each of the 3 pedestals equips its weapon', walkOk, walkDetail.join('  '));

  // ---------------- 2. closeable intro box
  await open('seed=5');
  s = await S();
  check('start-room intro box visible initially, reopen chip hidden', s.ui.startHintVisible === true && s.ui.startHintChipVisible === false);
  const cr = s.ui.startHintCloseRect, sw0 = s.attack.swings;
  await clickFlat(cr.x + cr.w / 2, cr.y + cr.h / 2);
  await sleep(200);
  s = await S();
  check('clicking × 關閉 hides the intro box and shows the ？ 操作說明 chip', s.ui.startHintVisible === false && s.ui.startHintChipVisible === true);
  check('clicking × 關閉 does not swing the weapon', s.attack.swings === sw0, `swings ${sw0} -> ${s.attack.swings}`);
  await page.keyboard.down('KeyD'); await sleep(300); await page.keyboard.up('KeyD'); await sleep(100);
  s = await S();
  check('closed box stays closed while moving around', s.ui.startHintVisible === false && s.ui.startHintChipVisible === true);
  const chip = s.ui.startHintChipRect, sw1 = s.attack.swings;
  await clickFlat(chip.x + chip.w / 2, chip.y + chip.h / 2);
  s = await S();
  check('clicking the chip reopens the intro box without attacking', s.ui.startHintVisible === true && s.attack.swings === sw1, `swings ${sw1} -> ${s.attack.swings}`);
  await page.keyboard.press('Escape'); await sleep(150);
  s = await S();
  check('Esc closes the intro box', s.ui.startHintVisible === false && s.ui.startHintChipVisible === true);
  await page.keyboard.press('h'); await sleep(150);
  s = await S();
  check('H reopens the intro box', s.ui.startHintVisible === true);
  await page.keyboard.press('h'); await sleep(150);
  s = await S();
  check('H closes it again', s.ui.startHintVisible === false);
  await H((g) => g.reset()); await sleep(300);
  s = await S();
  check('closed state is remembered after a restart in the same session', s.ui.startHintVisible === false && s.ui.startHintClosed === true);

  // ---------------- 3. card drop pickup confirmation
  const combat = async () => {
    await open('seed=3');
    const st = await S();
    const room = st.dungeon.rooms.find((r) => r.type === 'combat');
    await H((g, id) => g.gotoRoom(id), room.id); await sleep(100);
    await H((g) => g.killAllEnemies()); await sleep(300);
    await H((g) => g.clearEnemies());
    await H((g) => { g.god(true); });
  };
  await combat();
  // place a drop 70 px right of the player, then teleport onto it
  const place = async (id, dx = 70) => {
    const st = await S();
    const x = 400 + dx, y = 300;   // open floor in the room centre (away from doors)
    await H((g, a, b) => g.teleportPlayer(a, b), 400, 200); await sleep(100);
    await H((g, cid, a, b) => g.dropCard(cid, a, b), id, x, y);
    return { x, y };
  };
  let d = await place('n_gust');
  s = await S();
  check('a card drop on the floor is not picked up from afar', !s.cards.pickup && s.cards.drops.some((q) => q.cardId === 'n_gust'));
  await H((g, x, y) => g.teleportPlayer(x, y), d.x, d.y); await sleep(200);
  s = await S();
  check('walking onto a card drop opens the pickup confirmation and pauses the game', s.cards.pickup?.cardId === 'n_gust' && s.paused === true && s.cards.binder.count === 0 && s.cards.drops.length === 1, JSON.stringify(s.cards.pickup && { id: s.cards.pickup.cardId, full: s.cards.pickup.full }));
  let leave = s.cards.pickup.rects.find((r) => r.act === 'leave');
  await clickFlat(leave.x + leave.w / 2, leave.y + leave.h / 2);
  s = await S();
  check('[放著不撿] closes the panel and leaves the drop on the floor', !s.cards.pickup && s.cards.drops.length === 1 && s.cards.binder.count === 0 && !s.paused);
  await sleep(700);
  s = await S();
  check('standing still on the left drop does not re-open the panel', !s.cards.pickup && s.cards.ignoredDrops === 1);
  await H((g, x, y) => g.teleportPlayer(x, y), d.x + 30, d.y); await sleep(200);
  await H((g, x, y) => g.teleportPlayer(x, y), d.x, d.y); await sleep(200);
  s = await S();
  check('moving a little (still within radius + 16) does not re-open it', !s.cards.pickup);
  await H((g, x, y) => g.teleportPlayer(x, y), d.x + 60, d.y); await sleep(200);
  await H((g, x, y) => g.teleportPlayer(x, y), d.x, d.y); await sleep(200);
  s = await S();
  check('walking away (> radius + 16) and back re-opens the confirmation', s.cards.pickup?.cardId === 'n_gust');
  await page.keyboard.press('Escape'); await sleep(200);
  s = await S();
  await sleep(400);
  const s2 = await S();
  check('Esc = 放著不撿 and does not re-trigger while standing still', !s.cards.pickup && !s2.cards.pickup && s2.cards.drops.length === 1);
  await H((g, x, y) => g.teleportPlayer(x, y), d.x + 60, d.y); await sleep(150);
  await H((g, x, y) => g.teleportPlayer(x, y), d.x, d.y); await sleep(200);
  s = await S();
  const take = s.cards.pickup?.rects.find((r) => r.act === 'take');
  if (take) await clickFlat(take.x + take.w / 2, take.y + take.h / 2);
  s = await S();
  check('[撿起] adds the card to the binder, removes the drop and closes the panel', !!take && !s.cards.pickup && s.cards.drops.length === 0 && s.cards.owned.some((c) => c.id === 'n_gust') && s.cards.binder.count === 1 && !s.paused, JSON.stringify(s.cards.binder));

  // ---------------- 4. full binder replacement
  const fill = ['sharp_edge', 'speed_read', 'hard_spine', 'light_paper', 'ink_soak', 'bookworm_luck', 'paper_cut', 'thorn_bookmark', 'ember_footnote', 'ink_trap', 'double_binding'];
  await H((g, ids) => { for (const id of ids) g.giveCard(id); }, fill); await sleep(100);
  s = await S();
  check('binder filled to 12/12', s.cards.binder.count === 12, `${s.cards.binder.count}`);
  d = await place('n_patch', -80);
  await H((g, x, y) => g.teleportPlayer(x, y), d.x, d.y); await sleep(200);
  s = await S();
  check('full binder: walking onto a 13th card opens the replacement picker with all 12 cards', s.cards.pickup?.full === true && s.cards.pickup.binder.length === 12 && s.cards.pickup.rects.filter((r) => r.act === 'replace').length === 12 && s.cards.pickup.rects.some((r) => r.act === 'convert') && s.cards.pickup.rects.some((r) => r.act === 'leave'), JSON.stringify(s.cards.pickup && { full: s.cards.pickup.full, n: s.cards.pickup.binder.length }));
  const gold0 = s.cards.gold;
  // replace 翻頁風 (hotkey slot 2)
  const gi = s.cards.pickup.binder.indexOf('n_gust');
  const rr = s.cards.pickup.rects.find((r) => r.act === 'replace' && r.i === gi);
  await clickFlat(rr.x + rr.w / 2, rr.y + rr.h / 2);
  s = await S();
  check('clicking a binder card replaces it: still 12, new card in, old card out, drop removed', !s.cards.pickup && s.cards.binder.count === 12 && s.cards.owned.some((c) => c.id === 'n_patch') && !s.cards.owned.some((c) => c.id === 'n_gust') && s.cards.drops.length === 0, JSON.stringify(s.cards.owned.map((c) => c.id)));
  check('replaced card turns into 5 墨錠', s.cards.gold === gold0 + 5, `gold ${gold0} -> ${s.cards.gold}`);
  check('replaced hotkey card: its hotkey slot now holds the new hotkey card', s.cards.binder.hot[0]?.id === 'n_patch', JSON.stringify(s.cards.binder.hot));

  // replace with a passive card -> slot cleared
  d = await place('moth_cover', 80);
  await H((g, x, y) => g.teleportPlayer(x, y), d.x, d.y); await sleep(200);
  s = await S();
  const pi = s.cards.pickup.binder.indexOf('n_patch');
  const pr = s.cards.pickup.rects.find((r) => r.act === 'replace' && r.i === pi);
  await clickFlat(pr.x + pr.w / 2, pr.y + pr.h / 2);
  s = await S();
  check('replacing a hotkey card with a passive card clears that hotkey slot', s.cards.binder.count === 12 && s.cards.owned.some((c) => c.id === 'moth_cover') && !s.cards.binder.hot.some((h) => h?.id === 'n_patch'), JSON.stringify(s.cards.binder.hot));

  // convert
  d = await place('n_tear', -80);
  await H((g, x, y) => g.teleportPlayer(x, y), d.x, d.y); await sleep(200);
  s = await S();
  const g1 = s.cards.gold;
  const cv = s.cards.pickup.rects.find((r) => r.act === 'convert');
  await clickFlat(cv.x + cv.w / 2, cv.y + cv.h / 2);
  s = await S();
  check('[轉成 5 墨錠] removes the drop, grants +5 墨錠 and keeps the 12 cards', !s.cards.pickup && s.cards.drops.length === 0 && s.cards.gold === g1 + 5 && s.cards.binder.count === 12 && !s.cards.owned.some((c) => c.id === 'n_tear'), `gold ${g1} -> ${s.cards.gold}`);

  // leave when full
  d = await place('venom_ink', 80);
  await H((g, x, y) => g.teleportPlayer(x, y), d.x, d.y); await sleep(200);
  s = await S();
  leave = s.cards.pickup.rects.find((r) => r.act === 'leave');
  await clickFlat(leave.x + leave.w / 2, leave.y + leave.h / 2);
  await sleep(500);
  s = await S();
  check('full binder: [放著不撿] leaves the drop and does not re-open while standing on it', !s.cards.pickup && s.cards.drops.length === 1 && s.cards.binder.count === 12);

  check('0 console / page errors', errors.length === 0, errors.join(' | '));
} finally { await browser.close(); server?.close(); }
console.log(`\n${results.filter(Boolean).length}/${results.length} m3h checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
