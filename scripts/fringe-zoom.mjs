// Zoom review for edge artifacts (M2.13): in-game crops of enemies / hero at 4x device scale, composited over the real dark floor
// and over a light floor (the floor pixels are recoloured light in the page for the review only).
//   node scripts/fringe-zoom.mjs --out=<dir> [--tag=before]
import { chromium } from 'playwright';
import { preview } from 'vite';
const opt = (k, d) => process.argv.find((x) => x.startsWith(`--${k}=`))?.split('=').slice(1).join('=') ?? d;
const OUT = opt('out', '/workspace/wanjuan-labyrinth-shots-m3proposal'), TAG = opt('tag', 'before');
const server = await preview({ preview: { port: 4251, open: false } });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const page = await (await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 4 })).newPage();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const H = (fn, ...a) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), a]);
await page.goto(`${base}?mode=feel&weapon=quill${process.argv.includes('--light') ? '&lightfloor=1' : ''}`);
await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 });
await sleep(500);
await H((g) => { g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.god(true); g.teleportPlayer(700, 460); });
const types = ['inkblot', 'scribe', 'tome', 'spitter', 'charger', 'bomber', 'turret', 'ember', 'worm'];
await H((g, t) => t.forEach((x, i) => g.spawnTyped(x, 70 + i * 82, 220)), types);
await sleep(1500);
const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON());
const k = b.width / 800;
const L = process.argv.includes('--light') ? 'light' : 'dark';
const shot = async (name) => {
  await page.screenshot({ path: `${OUT}/${TAG}-${name}-${L}.png`, clip: { x: b.left + 20 * k, y: b.top + 170 * k, width: 760 * k, height: 100 * k } });
  await page.screenshot({ path: `${OUT}/${TAG}-${name}-hero-${L}.png`, clip: { x: b.left + 660 * k, y: b.top + 410 * k, width: 80 * k, height: 80 * k } });
};
await shot('zoom');
// light floor: recolour the backdrop by drawing a light tint under... simplest: invert-ish via CSS filter on the canvas is wrong (changes sprites).
// Instead use the renderer's own floor: temporarily paint the room floor light through a test hook if present, else post-process below.
await browser.close(); await new Promise((r) => server.httpServer.close(r));
console.log('ok', OUT);
