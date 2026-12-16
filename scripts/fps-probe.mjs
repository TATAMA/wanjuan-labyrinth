// Rendering-cost probe (M3 3/4 view): rAF frames/s and sim steps/s per floor in a combat room with 3 enemies, software GL.
// usage: node scripts/fps-probe.mjs [distDir] [extraQuery]
import { chromium } from 'playwright';
import { preview } from 'vite';
const dir = process.argv[2] ?? 'dist', q = process.argv[3] ?? '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = await preview({ build: { outDir: dir }, preview: { port: 4290 + Math.floor(Math.random() * 50), open: false } });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const page = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
await page.goto(`${server.resolvedUrls.local[0]}?seed=7&weapon=quill${q}`);
await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 });
const out = [];
for (let fl = 1; fl <= 5; fl++) {
  await page.evaluate((n) => { const g = window.__GAME_TEST__; g.setFloor(n); }, fl); await sleep(300);
  await page.evaluate(() => { const g = window.__GAME_TEST__; const c = window.__GAME_STATE__.dungeon.rooms.find((r) => r.type === 'combat'); g.gotoRoom(c.id); g.clearTraps(); g.teleportPlayer(400, 330); g.spawnTyped('scribe', 300, 250); g.spawnTyped('charger', 500, 250); g.spawnTyped('spitter', 400, 200); });
  await sleep(800);
  const r = await page.evaluate(() => new Promise((res) => { let n = 0; const s0 = window.__GAME_STATE__.steps ?? 0, t0 = performance.now(); let worst = 0, last = t0;
    const f = (t) => { n++; worst = Math.max(worst, t - last); last = t; if (t - t0 < 3000) requestAnimationFrame(f); else res({ fps: n / ((t - t0) / 1000), worst, steps: ((window.__GAME_STATE__.steps ?? 0) - s0) / ((t - t0) / 1000), res: window.__GAME_STATE__.decor ? 1 : 0 }); }; requestAnimationFrame(f); }));
  out.push(`floor${fl}: fps ${r.fps.toFixed(1)} worstFrame ${r.worst.toFixed(0)}ms simSteps/s ${r.steps.toFixed(1)}`);
}
console.log(dir, q, '\n' + out.join('\n'));
await browser.close(); await server.close();
