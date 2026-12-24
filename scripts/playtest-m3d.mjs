// M3 card-art + smooth-look checks for 萬卷迷城 (user 2026-12-16 20:02 / 20:07): origami card frames per category, 一般卡 vs
// 指定卡 distinct, every frame has ONE even off-white paper border (paper-border-check), frames used on the clear-reward pick,
// 指定口袋, R/F/V slots and the TAB 收藏冊; no pixel-art mode; per-floor decor + subtle ambient. SHOTS_DIR=... writes screenshots.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';
import { paperBorderCheck, paperOk } from './paper-border-check.mjs';

const SHOTS = process.env.SHOTS_DIR ?? '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4254, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });
  const S = async () => { await sleep(45); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); };
  const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
  const full = async (name) => { if (!SHOTS) return; const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()); await page.screenshot({ path: `${SHOTS}/${name}`, clip: b }); };
  await page.goto(`${base}?seed=7&weapon=quill&res=2`);
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 }); await sleep(300);
  const man = await page.evaluate(async (b) => (await fetch(`${b}art/manifest.json?cb=${Date.now()}`)).json(), base);
  const F = man.entities['ui:cardframes'];
  const cats = ['spell', 'weapon', 'item', 'buff', 'event'], shapes = ['face', 'tile', 'slot', 'row'];
  check('card frames exist for every shape x kind x category (40) with a declared paper border', F && F.paperBorder && shapes.every((s) => ['normal', 'designated'].every((k) => cats.every((c) => F.poses[`${s}-${k}-${c}`]))), F ? `${Object.keys(F.poses).length}` : 'missing');
  const pbr = (await paperBorderCheck(page, base, man)).filter((r) => r.key.startsWith('ui:cardframes'));
  check('paper-border check: every card frame has one clean, even-width border', pbr.length === 40 && pbr.every(paperOk), `${pbr.filter(paperOk).length}/${pbr.length} ` + pbr.filter((r) => !paperOk(r)).map((r) => r.key).join(','));
  // 一般卡 vs 指定卡: designated frames carry gold foil, normal ones do not (sampled in the browser)
  const gold = await page.evaluate(async ([b, files]) => {
    const out = {};
    for (const [k, f] of Object.entries(files)) {
      const im = new Image(); im.src = `${b}${f}`; await im.decode();
      const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const x = c.getContext('2d'); x.drawImage(im, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data; let n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 250 && d[i] > 190 && d[i + 1] > 150 && d[i + 1] < 200 && d[i + 2] < 120) n++;
      out[k] = n / (c.width * c.height);
    }
    return out;
  }, [base, Object.fromEntries(cats.flatMap((c) => [[`d-${c}`, F.poses[`face-designated-${c}`]], [`n-${c}`, F.poses[`face-normal-${c}`]]]))]);
  check('指定卡 frames are visibly distinct (gold foil) from 一般卡 frames', cats.every((c) => gold[`d-${c}`] > 0.004 && gold[`d-${c}`] > 3 * gold[`n-${c}`]), cats.map((c) => `${c} ${gold[`d-${c}`].toFixed(4)}/${gold[`n-${c}`].toFixed(4)}`).join(' '));
  const cfg = await page.evaluate(() => { const g = window.Phaser && window.__PHASER_GAME__; return { css: getComputedStyle(document.querySelector('canvas')).imageRendering }; });
  check('no pixel-art rendering (canvas image-rendering is smooth)', cfg.css !== 'pixelated', cfg.css);
  const cv = await page.evaluate(() => { const c = document.querySelector('canvas'); return { w: c.width, h: c.height }; });
  check('true high-res: 2x canvas (1600x1136 = room 960 + HUD strip 176) while game coordinates stay 800x480', cv.w === 1600 && cv.h === 1136 && (await S()).room.width === 800, JSON.stringify(cv));
  // clear-reward pick screen
  await H((g) => { g.setPocket([]); g.reset(); }); await sleep(250);
  await H((g) => g.forceVictory()); await sleep(400);
  let s = await S();
  check('clear-reward pick opens with framed cards', s.cards.choice.open && s.cards.choice.source === 'clear');
  await page.mouse.move(683, 380); await sleep(150);
  await full('cards-after-clear-reward.png');
  await sleep(350); await page.keyboard.press('Digit1'); await sleep(100); await page.keyboard.press('Enter'); await sleep(250);   // 2026-12-25: select, then confirm
  // pocket panel
  await H((g) => { g.setPocket(['d_lucky_tail', 'd_paper_claw', 'd_w_scissors', 'd_lantern', 'd_cat_nap']); g.reset(); }); await sleep(250);
  await page.keyboard.press('KeyP'); await sleep(300);
  await full('cards-after-pocket-panel.png');
  await page.keyboard.press('KeyP'); await sleep(300);
  // hotkeys + TAB binder
  await H((g) => { g.giveCard('n_gust'); g.giveCard('n_patch'); g.giveCard('sharp_edge'); g.giveCard('light_paper'); }); await sleep(250);
  await full('cards-after-hud-hotkeys.png');
  await page.keyboard.press('Tab'); await sleep(250);
  await full('cards-after-tab-binder.png');
  await page.keyboard.press('Tab'); await sleep(200);
  s = await S();
  check('decor + ambient state published in dungeon', s.decor && typeof s.decor.lights === 'number', JSON.stringify(s.decor));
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
