// M3(a) checks for 萬卷迷城: 一般卡 / 指定卡 card model, 12-card binder, 3 hotkey cards (R / F / V),
// clear reward = pick 1 指定卡 into the permanent 指定口袋 (localStorage, no duplicates), death / refresh give nothing,
// carry up to 3 指定卡 into a run (weapon 指定卡 sets the starting weapon), pocket panel, codex paging, no errors.
// Run: `node scripts/playtest-m3a.mjs` (after vite build) or `--live`. SHOTS_DIR=... writes screenshots.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync, readFileSync } from 'node:fs';

const SHOTS = process.env.SHOTS_DIR ?? '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4243, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });
const S = async () => { await sleep(45); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); };
const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
const load = async (qs) => { await page.goto(`${base}?${qs}`); await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 }); await sleep(300); };
const full = async (name) => { if (!SHOTS) return; const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()); await page.screenshot({ path: `${SHOTS}/${name}`, clip: b }); };
const clickWorld = async (wx, wy) => { const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()); const k = b.width / 800; await page.mouse.move(b.left + wx * k, b.top + wy * k); await sleep(60); await page.mouse.down(); await sleep(40); await page.mouse.up(); await sleep(120); };
const fresh = (px = 400, py = 300) => H((g, x, y) => { g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.clearTraps(); g.teleportPlayer(x, y); g.resetCooldowns(); g.god(true); }, px, py);

const doc = JSON.parse(readFileSync(new URL('../src/data/cards.json', import.meta.url), 'utf8'));
try {
  // ---------------------------------------------------------------- data model
  const C = doc.cards;
  const cats = new Set(['spell', 'weapon', 'item', 'buff', 'event']);
  check('every card has kind normal|designated and a valid category', C.every((c) => ['normal', 'designated'].includes(c.kind) && cats.has(c.cat)));
  const nos = C.map((c) => c.no);
  check('card numbers are unique and 1..N', new Set(nos).size === C.length && Math.min(...nos) === 1 && Math.max(...nos) === C.length, `${C.length} cards`);
  const D = C.filter((c) => c.kind === 'designated');
  check('at least 10 指定卡 covering 法術/武器/道具/人物效果/地圖事件', D.length >= 10 && ['spell', 'weapon', 'item', 'buff', 'event'].every((k) => D.some((c) => c.cat === k)), `${D.length} 指定卡`);
  check('weapon cards exist only as 指定卡', C.filter((c) => c.effect.weapon || c.cat === 'weapon').every((c) => c.kind === 'designated'));
  check('active (hotkey) cards all have uses >= 1', C.filter((c) => c.active).every((c) => c.active.uses >= 1) && C.some((c) => c.active && c.kind === 'normal'));

  await load('seed=5');
  await page.evaluate(() => window.localStorage.removeItem('wanjuan.pocket.v1'));
  await H((g) => g.reloadPocket());
  // ---------------------------------------------------------------- offers never contain 指定卡
  const dIds = new Set(D.map((c) => c.id));
  const offers = await H((g) => { const out = []; for (let seed = 1; seed <= 150; seed++) for (const src of ['guardian', 'treasure']) out.push(...g.rollOffer(seed, 1 + (seed % 5), seed % 9, src)); return out; });
  check('900 in-run offers contain no 指定卡', offers.length === 900 && offers.every((id) => !dIds.has(id)));

  // ---------------------------------------------------------------- binder (12) + full -> ink sticks
  await fresh();
  let s = await S();
  check('fresh run with empty pocket: binder 0/12, 3 empty hotkeys', s.cards.binder.count === 0 && s.cards.binder.max === 12 && s.cards.binder.hot.length === 3 && s.cards.binder.hot.every((h) => h === null));
  const normals = C.filter((c) => c.kind === 'normal' && !c.active).map((c) => c.id);
  await H((g, ids) => { for (const id of ids) g.giveCard(id); }, normals.slice(0, 12));
  s = await S();
  const gold0 = s.cards.gold;
  await H((g, id) => g.giveCard(id), normals[12]);
  s = await S();
  check('binder holds at most 12; the 13th card turns into 5 墨錠', s.cards.binder.count === 12 && s.cards.binder.refused === 1 && s.cards.gold === gold0 + 5, `count ${s.cards.binder.count} gold +${s.cards.gold - gold0}`);

  // ---------------------------------------------------------------- hotkey cards
  await fresh();
  await H((g) => { g.giveCard('n_gust'); g.giveCard('n_patch'); });
  s = await S();
  check('active cards go to hotkeys R, F in order with their uses', s.cards.binder.hot[0]?.id === 'n_gust' && s.cards.binder.hot[0].uses === 3 && s.cards.binder.hot[1]?.id === 'n_patch' && s.cards.binder.hot[2] === null);
  await H((g) => { g.spawnTyped('tome', 440, 300); });
  await sleep(900);
  s = await S();
  const e0 = s.enemies[0];
  await page.keyboard.press('KeyR'); await sleep(120);
  s = await S();
  const e1 = s.enemies[0];
  check('R uses 翻頁風: enemy takes damage and is pushed away, one use spent', e1 && e1.hp < e0.hp && Math.hypot(e1.x - 400, e1.y - 300) > Math.hypot(e0.x - 400, e0.y - 300) && s.cards.binder.hot[0].uses === 2, `hp ${e0.hp}->${e1?.hp}`);
  check('using a hotkey card does not lock input (player not stunned)', s.player.stunLeftMs === 0 && s.player.state !== 'stun');
  await H((g) => g.setHp(1)); await sleep(400);
  await page.keyboard.press('KeyF'); await sleep(120);
  s = await S();
  check('F uses 補頁膠帶: +1 生命', s.player.hp === 2 && s.cards.binder.hot[1].uses === 1);
  for (let i = 0; i < 3; i++) { await sleep(420); await page.keyboard.press('KeyR'); }
  await sleep(150);
  s = await S();
  check('a used-up hotkey card leaves the binder and its slot', !s.cards.owned.some((o) => o.id === 'n_gust') && s.cards.binder.hot[0] === null, JSON.stringify(s.cards.binder.hot));
  const used0 = s.cards.binder.used;
  await page.keyboard.press('KeyV'); await sleep(100);
  s = await S();
  check('an empty hotkey slot does nothing', s.cards.binder.used === used0);

  // ---------------------------------------------------------------- clear reward -> 指定口袋
  await fresh();
  await H((g) => g.forceVictory());
  s = await S();
  const off = s.cards.choice.offers;
  check('clear opens a pick-1 of 3 指定卡 choice', s.cards.choice.open && s.cards.choice.source === 'clear' && off.length === 3 && off.every((id) => dIds.has(id)), off.join(','));
  await full('m3a-clear-reward.png');
  await sleep(350); await page.keyboard.press('Digit2'); await sleep(100); await page.keyboard.press('Enter'); await sleep(150);   // 2026-12-25: select, then confirm
  s = await S();
  const got = off[1];
  const stored = await page.evaluate(() => JSON.parse(window.localStorage.getItem('wanjuan.pocket.v1') ?? 'null'));
  check('picked 指定卡 goes into the permanent 指定口袋 (localStorage)', s.cards.pocket.owned.length === 1 && s.cards.pocket.owned[0] === got && stored?.owned?.[0] === got && !s.cards.choice.open);
  check('the clear reward does not add the 指定卡 to this run binder', !s.cards.owned.some((o) => o.id === got));

  // refresh = death for the run, but the pocket survives and the card starts in hand
  await H((g) => { g.giveCard('sharp_edge'); g.giveCard('n_tear'); });
  await load('seed=5');
  s = await S();
  check('page refresh: 一般卡 gone, 指定口袋 kept, carried 指定卡 in hand', s.cards.pocket.owned[0] === got && s.cards.owned.length === 1 && s.cards.owned[0].id === got && s.cards.pocket.carriedThisRun[0] === got && !s.cards.owned.some((o) => o.id === 'sharp_edge'));

  // no duplicates: offers exclude owned
  const allD = D.map((c) => c.id);
  await H((g, o) => { g.setPocket(o); }, allD.slice(0, allD.length - 2));
  await fresh();
  await H((g) => g.forceVictory());
  s = await S();
  check('clear offers exclude owned 指定卡 (only 2 left -> 2 offers)', s.cards.choice.offers.length === 2 && s.cards.choice.offers.every((id) => allD.slice(-2).includes(id)), s.cards.choice.offers.join(','));
  await H((g, o) => { g.setPocket(o); }, allD);
  await fresh();
  await H((g) => g.forceVictory());
  s = await S();
  check('owning every 指定卡: no clear choice', !s.cards.choice.open && s.run.won);
  check('the 指定口袋 holds more than 12 (no 12-card cap)', allD.length > 12 && s.cards.pocket.owned.length === allD.length, `${allD.length} owned`);

  // death gives nothing
  await H((g) => g.setPocket(['d_cat_nap']));
  await fresh();
  await H((g) => { g.god(false); g.setHp(1); g.setEnemyChase(true); for (let i = 0; i < 4; i++) g.spawnTyped('inkblot', 380 + i * 14, 290); });
  const r = await H((g) => g.simulate(30000, 'dead'));
  s = await S();
  check('death: no choice, pocket unchanged', s.player.dead && !s.cards.choice.open && s.cards.pocket.owned.length === 1, `dead ${s.player.dead} after ${r.elapsedMs}ms`);

  // ---------------------------------------------------------------- carry rules
  const five = ['d_cat_nap', 'd_paper_claw', 'd_lucky_tail', 'd_w_scissors', 'd_eraser'];
  await H((g, o) => g.setPocket(o), five);
  await fresh();
  s = await S();
  check('default carry = newest 3 指定卡', JSON.stringify(s.cards.pocket.carriedThisRun.slice().sort()) === JSON.stringify(['d_eraser', 'd_lucky_tail', 'd_w_scissors'].sort()) && s.cards.binder.count === 3, s.cards.pocket.carriedThisRun.join(','));
  check('carried weapon 指定卡 sets the starting weapon', s.weapon.id === 'scissors', s.weapon.id);
  check('carried active 指定卡 sits on a hotkey', s.cards.binder.hot.some((h) => h?.id === 'd_eraser'));
  const c1 = await H((g) => g.toggleCarry('d_cat_nap'));
  check('carry is capped at 3', c1.length === 3 && !c1.includes('d_cat_nap'));
  await H((g) => { g.toggleCarry('d_w_scissors'); g.toggleCarry('d_cat_nap'); });
  await fresh();
  s = await S();
  check('toggled carry applies to the next run (no scissors -> start weapon)', s.cards.pocket.carriedThisRun.includes('d_cat_nap') && !s.cards.pocket.carriedThisRun.includes('d_w_scissors') && s.weapon.id !== 'scissors' && s.player.maxHp === s.tuning.player.maxHp + 1, `${s.cards.pocket.carriedThisRun} ${s.weapon.id} hp ${s.player.maxHp}`);
  await H((g, ids) => { for (const id of ids) g.giveCard(id); }, normals.slice(0, 12));
  s = await S();
  check('carried 指定卡 use binder slots (3 + 9 = 12)', s.cards.binder.count === 12 && s.cards.binder.refused === 3);

  // ---------------------------------------------------------------- pocket panel (P)
  await fresh();
  await page.keyboard.press('KeyP'); await sleep(200);
  s = await S();
  check('P opens the 指定口袋 panel and pauses', s.cards.pocket.open);
  await full('m3a-pocket-panel.png');
  // first card of the grid (d_cat_nap) is at x0..: cols 4, cw 172 -> x0 = 400 - (4*182-10)/2 = 41, y 92
  await clickWorld(41 + 86, 92 + 37);
  s = await S();
  check('clicking a carried card in the panel un-carries it', !s.cards.pocket.carry.includes('d_cat_nap'), s.cards.pocket.carry.join(','));
  await page.keyboard.press('KeyP'); await sleep(250);
  s = await S();
  check('closing the panel in the floor-1 start room restarts with the new hand', !s.cards.pocket.open && !s.cards.pocket.carriedThisRun.includes('d_cat_nap') && s.cards.binder.count === s.cards.pocket.carriedThisRun.length);

  // ---------------------------------------------------------------- HUD + codex
  await H((g) => { g.giveCard('n_gust'); g.giveCard('n_patch'); g.giveCard('sharp_edge'); });
  await sleep(200);
  await full('m3a-hud-hotkeys.png');
  await page.keyboard.press('KeyC'); await sleep(200);
  s = await S();
  check('codex lists every card (incl. 指定卡) over 2 pages', s.cards.codex.total === C.length && s.cards.codex.shown.length === C.length);
  await H((g) => g.setCodexPage(1)); await sleep(150);
  await full('m3a-codex-p2.png');
  await page.keyboard.press('Escape'); await sleep(100);
  await page.keyboard.press('Tab'); await sleep(200);
  await full('m3a-tab-binder.png');
  await page.keyboard.press('Tab'); await sleep(100);

  check('no console / page / http errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  check('script ran without exceptions', false, e.stack);
} finally {
  await browser.close();
  server?.httpServer.close();
  const pass = results.filter(Boolean).length;
  console.log(`\n${pass}/${results.length} passed`);
  process.exit(pass === results.length ? 0 : 1);
}
