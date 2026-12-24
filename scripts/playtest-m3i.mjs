// M3 2026-12-25 (i): attack VFX plan 1 (soft warm paper tones, whip not red / pink, warm enemy hit tint, paper-scrap hit particles)
// and card-choice confirmation (select a card, then [確認選擇] / Enter) for the floor boss (guardian) reward and the 通關 指定卡 reward.
// Run: `node scripts/playtest-m3i.mjs` (after vite build) or `--live`. SHOTS_DIR=... writes screenshots.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';

const SHOTS = process.env.SHOTS_DIR ?? '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4264, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
const hex = (c) => '#' + (c >>> 0).toString(16).padStart(6, '0');
const isWhite = (c) => ((c >> 16) & 255) >= 0xf0 && ((c >> 8) & 255) >= 0xf0 && (c & 255) >= 0xf0;
const isRedPink = (c) => { const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255; return r > g + 40 && b > g + 10; };
try {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });
  const S = async () => { await sleep(20); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); };
  const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
  const open = async (qs) => { await page.goto(`${base}?${qs}`); await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 }); await sleep(400); };
  const box = () => page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON());
  const moveSim = async (x, y) => { const b = await box(); const q = await page.evaluate(([a, c]) => window.__GAME_TEST__.proj(a, c), [x, y]); await page.mouse.move(b.left + q.x * b.width / 800, b.top + q.y * b.height / 568); await sleep(60); };
  const clickFlat = async (x, y) => { const b = await box(); await page.mouse.click(b.left + (x * b.width) / 800, b.top + (y * b.height) / 568); await sleep(150); };
  const shot = async (name) => { if (!SHOTS) return; const b = await box(); await page.screenshot({ path: `${SHOTS}/${name}`, clip: b }); };

  // ================================================================ 1. attack VFX plan 1
  const allColors = {};
  let whiteTotal = 0, scrapsTotal = 0, starsTotal = 0;
  const hitTints = {};
  for (const w of ['quill', 'scissors', 'whip', 'pen', 'staff', 'boomerang', 'tome']) {
    await open(`mode=feel&weapon=${w}`);
    await H((g) => { g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.clearTraps(); g.teleportPlayer(400, 260); g.spawnEnemy('tome', 446, 260, 0); });
    await sleep(500);
    await moveSim(650, 260);
    const cols = new Set(); const tints = new Set(); let peak = 0;
    const sample = async (ms) => { const end = Date.now() + ms; while (Date.now() < end) { const v = (await S()).view.vfx; for (const [k, arr] of Object.entries(v.weaponColors)) for (const c of arr) cols.add(`${k}:${c}`); peak = Math.max(peak, v.peakSlashFill); for (const t of v.enemyHitTints) if (t >= 0) tints.add(t); await sleep(15); } };
    const hp0 = (await S()).enemies[0]?.hp;
    // primary attacks (quill: 3 hits for the finisher)
    const hits = w === 'quill' ? 3 : 2;
    for (let i = 0; i < hits; i++) {
      await page.mouse.down(); await sleep(25); await page.mouse.up();
      if (SHOTS && i === 0 && w === 'quill') { await sleep(60); await shot('vfx-quill-paper-scraps.png'); }
      if (SHOTS && i === 0 && w === 'whip') { await sleep(50); await shot('vfx-whip-twine.png'); }
      await sample(420);
    }
    // secondary attack
    await H((g) => { g.resetCooldowns(); g.setStamina(100); });
    await page.mouse.down({ button: 'right' });
    if (w === 'tome') await sleep(500);
    await page.mouse.up({ button: 'right' });
    await sample(700);
    const hp1 = (await S()).enemies[0]?.hp;
    const v = (await S()).view.vfx;
    const list = [...cols].map((s) => Number(s.split(':')[1]));
    allColors[w] = [...new Set(list)].map(hex);
    whiteTotal += v.weaponWhite;
    scrapsTotal = Math.max(scrapsTotal, v.paperScraps.bursts); starsTotal += v.paperScraps.stars;
    hitTints[w] = [...tints].map(hex);
    const white = list.filter(isWhite);
    check(`${w}: attack VFX uses no pure-white colours`, v.weaponWhite === 0 && white.length === 0 && (list.length > 0 || w === 'tome'), `colours ${allColors[w].join(' ')} white=${v.weaponWhite}`);
    if (w === 'quill' || w === 'scissors') check(`${w}: slash peak fill alpha 0.36-0.42 (was 0.75)`, peak > 0.3 && peak <= 0.42, `peak ${peak.toFixed(3)}`);
    if (w === 'whip') check('whip: lash colours are warm twine / ochre / pale gold, never red or pink', list.length > 0 && !list.some(isRedPink) && list.includes(0xb8864b), allColors[w].join(' '));
    check(`${w}: attacks land on the enemy (damage dealt)`, hp0 != null && (hp1 == null || hp1 < hp0), `hp ${hp0} -> ${hp1}`);
    const bad = [...tints].filter((t) => t !== 0xf1e3c4);
    check(`${w}: enemy hit tint is warm parchment (0xf1e3c4), not a pure-white fill`, bad.length === 0, `tints seen ${hitTints[w].join(' ') || '(none)'}`);
    check(`${w}: hit feedback spawns paper scraps (no hex star)`, v.paperScraps.bursts > 0 && v.paperScraps.scraps >= 3 * v.paperScraps.bursts && v.paperScraps.stars === 0 && !v.paperScraps.colors.some(isWhite), JSON.stringify(v.paperScraps));
  }
  const tome = (await S()).view.tome;
  check('巨型書 keeps its soft sweep (peak fill <= 0.35, no white)', tome.peakFill <= 0.35 && tome.whiteFills === 0, JSON.stringify(tome));

  // ================================================================ 2. card choice confirmation
  const choiceState = async () => { const s = await S(); return { c: s.cards.choice, u: s.view.vfx.choiceUi, owned: s.cards.owned.map((o) => o.id), pocket: s.cards.pocket.owned, won: s.run.won }; };
  const cardCenter = (u, i) => { const r = u.cardRects[i]; return [r.x + r.w / 2, r.y + r.h / 2]; };
  const confirmCenter = (u) => [u.confirmRect.x + u.confirmRect.w / 2, u.confirmRect.y + u.confirmRect.h / 2];

  // ---- floor boss (guardian) reward
  await open('seed=4242&floors=3');
  await page.evaluate(() => window.localStorage.removeItem('wanjuan.pocket.v1'));
  await open('seed=4242&floors=3');
  let s = await S();
  const exit1 = s.dungeon.rooms.find((r) => r.type === 'exit');
  await H((g, id) => g.gotoRoom(id), exit1.id); await sleep(300);
  // grace guard: click a card immediately as the boss dies
  let st = await choiceState();
  const cc = cardCenter(st.u.cardRects.length ? st.u : { cardRects: [{ x: 400 - 232 - 102, y: 250 - 131, w: 204, h: 262 }] }, 0);
  const bb = await box();
  await page.mouse.move(bb.left + (cc[0] * bb.width) / 800, bb.top + (cc[1] * bb.height) / 568);
  await H((g) => g.killAllEnemies());
  await page.waitForFunction(() => window.__GAME_STATE__.cards.choice.open, null, { timeout: 5000, polling: 'raf' });
  await page.mouse.down(); await page.mouse.up();   // the click that killed the boss lands on a card right away
  await sleep(150);
  st = await choiceState();
  check('floor boss (guardian) clear opens the card choice', st.c.open && st.c.source === 'guardian' && st.c.offers.length === 3, `${st.c.source} ${st.c.offers.join(',')}`);
  st = await choiceState();
  check('input right after the panel opens is ignored (grace guard): nothing selected, panel open', st.c.open && st.u.selected === -1, JSON.stringify({ sel: st.u.selected, ignored: st.u.ignoredInputs, grace: st.u.grace }));
  await sleep(400);
  st = await choiceState();
  check('confirm button starts muted: 「請先點選一張卡片」', st.u.selected === -1 && !st.u.confirmEnabled && st.u.confirmLabel === '請先點選一張卡片', st.u.confirmLabel);
  const owned0 = st.owned.length;
  await clickFlat(...confirmCenter(st.u));
  st = await choiceState();
  check('clicking [確認選擇] with no card selected does nothing', st.c.open && st.owned.length === owned0 && st.u.selected === -1);
  await page.keyboard.press('Enter'); await sleep(150);
  st = await choiceState();
  check('Enter with no card selected does nothing', st.c.open && st.owned.length === owned0);
  await clickFlat(...cardCenter(st.u, 0));
  st = await choiceState();
  check('clicking a card highlights it WITHOUT closing / committing', st.c.open && st.u.selected === 0 && st.u.badges[0] === true && st.owned.length === owned0 && st.c.history.length === 0, JSON.stringify({ sel: st.u.selected, badges: st.u.badges }));
  check('with a card selected the button reads 「確認選擇（Enter）」', st.u.confirmEnabled && st.u.confirmLabel.startsWith('確認選擇'), st.u.confirmLabel);
  if (SHOTS) await shot('boss-card-select-confirm.png');
  await clickFlat(...cardCenter(st.u, 2));
  st = await choiceState();
  check('clicking another card switches the highlight', st.c.open && st.u.selected === 2 && st.u.badges[2] && !st.u.badges[0] && st.owned.length === owned0, JSON.stringify({ sel: st.u.selected, badges: st.u.badges }));
  await page.keyboard.press('Digit2'); await sleep(150);
  st = await choiceState();
  check('key 2 selects the 2nd card without committing', st.c.open && st.u.selected === 1 && st.owned.length === owned0);
  const wantG = st.c.offers[1];
  await clickFlat(...confirmCenter(st.u));
  st = await choiceState();
  check('[確認選擇] commits the highlighted card, adds it to the binder and closes the panel', !st.c.open && st.owned.includes(wantG) && st.c.history.at(-1)?.picked === wantG, `picked ${st.c.history.at(-1)?.picked}, want ${wantG}`);

  // ---- final clear: 通關選指定卡
  await H((g) => g.setFloor(3)); await sleep(300);
  s = await S();
  const exit3 = s.dungeon.rooms.find((r) => r.type === 'exit');
  await H((g, id) => { g.gotoRoom(id); g.god(true); }, exit3.id); await sleep(600);
  await H((g) => g.killAllEnemies()); await sleep(300);
  st = await choiceState();
  check('final boss clear opens the 通關選指定卡 panel', st.won && st.c.open && st.c.source === 'clear', `won ${st.won} ${st.c.source}`);
  await sleep(450);
  await clickFlat(...cardCenter(st.u, 1));
  st = await choiceState();
  check('clear reward: clicking a card only selects it (panel stays, pocket unchanged)', st.c.open && st.u.selected === 1 && st.pocket.length === 0, JSON.stringify({ sel: st.u.selected, pocket: st.pocket }));
  await clickFlat(...cardCenter(st.u, 0));
  st = await choiceState();
  check('clear reward: clicking another card switches the selection', st.c.open && st.u.selected === 0);
  await page.keyboard.press('Enter'); await sleep(100);
  st = await choiceState();
  const wantC = st.c.offers?.[0] ?? st.c.history.at(-1)?.picked;
  const stored = await page.evaluate(() => JSON.parse(window.localStorage.getItem('wanjuan.pocket.v1') ?? 'null'));
  check('clear reward: Enter confirms -> 指定卡 goes into 指定口袋, panel closes, run stays won (no restart)', !st.c.open && st.won && st.pocket.length === 1 && st.pocket[0] === wantC && stored?.owned?.[0] === wantC, JSON.stringify({ pocket: st.pocket, wantC, won: st.won }));

  check('0 console / page errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close(); await server?.close();
}
const pass = results.filter(Boolean).length;
console.log(`\n${pass}/${results.length} m3i checks passed`);
process.exit(pass === results.length ? 0 : 1);
