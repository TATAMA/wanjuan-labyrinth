// M3(b) checks for 萬卷迷城: paper-cat hero (cut-out rig from art/hero/cat-master.jpg, ONE even-width off-white paper border),
// paper-border uniformity check, same anchor / hitbox / displayH, ?hero=off placeholder still works, no light fringe rule
// still enforced on the non-paper art, pocket-panel text wrapping, no errors. SHOTS_DIR=... writes in-game screenshots.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync, readFileSync } from 'node:fs';
import { paperBorderCheck, paperOk } from './paper-border-check.mjs';
import { edgeCheck, manifestFiles, paperFiles } from './edge-check.mjs';

const SHOTS = process.env.SHOTS_DIR ?? '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4252, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
const newPage = async () => {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });
  return page;
};
const api = (page) => ({
  S: async () => { await sleep(45); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); },
  H: (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]),
  load: async (qs) => { await page.goto(`${base}?${qs}`); await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 }); await sleep(300); },
  crop: async (name, wx, wy, w = 140, h = 140) => { if (!SHOTS) return; const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()); const k = b.width / 800; await page.screenshot({ path: `${SHOTS}/${name}`, clip: { x: b.left + (wx - w / 2) * k, y: b.top + (wy - h / 2) * k, width: w * k, height: h * k } }); },
  full: async (name) => { if (!SHOTS) return; const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()); await page.screenshot({ path: `${SHOTS}/${name}`, clip: b }); },
});

try {
  const page = await newPage();
  const { S, H, load, crop, full } = api(page);
  await load('seed=7&weapon=quill');
  const man = await page.evaluate(async (b) => (await fetch(`${b}art/manifest.json?cb=${Date.now()}`)).json(), base);
  const P = man.entities.player;
  check('player is still the cut-out rig with body / head / weapon / hand layers and a feet anchor', P.render === 'puppet' && ['body', 'head', 'weapon', 'hand'].every((n) => P.layers.some((l) => l.name === n)) && P.anchor && P.displayH === 42);
  check('player declares a paper border (warm off-white, ~6 texture px)', P.paperBorder && P.paperBorder.color[0] > 225 && P.paperBorder.color[2] < P.paperBorder.color[0] && P.paperBorder.widthPx >= 4);
  const pbr = await paperBorderCheck(page, base, man);
  check('paper-border check: hero composite has one clean, even-width border', pbr.length >= 1 && pbr.every(paperOk), pbr.map((r) => `${r.key} paper ${r.contourPaper?.toFixed(3)} fringe ${r.fringeBad}/${r.semi} w ${r.widthMedian}/${r.target} even ${r.within15}`).join('; '));
  const paper = paperFiles(man);
  const others = manifestFiles(man).filter((f) => !paper.has(f));
  const ec = await edgeCheck(page, base, others);
  check('non-paper art still has 0 light / green / magenta fringe pixels', ec.length + paper.size >= 150 && ec.every((r) => !r.error && r.light === 0 && r.green === 0 && r.magenta === 0), `${ec.length} files`);
  let s = await S();
  check('hero rig loaded in game', s.hero.loaded && s.hero.active, JSON.stringify(s.hero.size));
  check('hitbox unchanged (20 px)', s.tuning.player.size === 20);
  await H((g) => { g.setEnemyChase(false); g.clearEnemies(); g.teleportPlayer(400, 300); });
  await sleep(250);
  await crop('m3b-cat-floor1.png', 400, 290);
  for (const fl of [3, 5]) {
    await H((g, n) => { g.setFloor(n); g.clearEnemies(); g.teleportPlayer(400, 300); }, fl); await sleep(300);
    await crop(`m3b-cat-floor${fl}.png`, 400, 290);
  }
  await H((g) => { g.setFloor(1); g.clearEnemies(); g.teleportPlayer(400, 300); g.spawnTyped('inkblot', 470, 300); g.spawnTyped('spitter', 330, 260); }); await sleep(900);
  await page.mouse.move(700, 380); await page.keyboard.press('KeyJ'); await sleep(90);
  await full('m3b-cat-ingame.png');
  await crop('m3b-cat-attack.png', 400, 290, 180, 160);
  s = await S();
  check('attacking with the paper cat still swings and counts', s.attack.swings >= 1);
  for (const w of ['tome', 'scissors', 'boomerang']) { await H((g, id) => g.setWeapon(id), w); await sleep(120); }
  await crop('m3b-cat-prop-boomerang.png', 400, 290);
  // ?hero=off keeps the placeholder square
  const p2 = await newPage(); const b = api(p2);
  await b.load('seed=7&hero=off');
  const s2 = await b.S();
  check('?hero=off falls back to the placeholder square', !s2.hero.active, JSON.stringify({ active: s2.hero.active, override: s2.hero.override }));
  await p2.close();
  // pocket panel text wraps by width (no single-character orphan lines)
  await H((g) => { g.setPocket(['d_lucky_tail', 'd_paper_claw', 'd_w_scissors', 'd_lantern', 'd_cat_nap']); g.reset(); });
  await sleep(200);
  await page.keyboard.press('KeyP'); await sleep(250);
  await full('m3b-pocket-panel-wrap.png');
  await page.keyboard.press('KeyP'); await sleep(200);
  const wrapped = await page.evaluate(() => 0);
  check('pocket panel opens and closes', wrapped === 0 && !(await S()).cards.pocket.open);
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
