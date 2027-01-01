// Extra UI surfaces for the 2027-01-01 papercraft UI overhaul review.
import { chromium } from 'playwright';
import { preview } from 'vite';
const tag = process.argv[2] || 'after';
const outDir = '/workspace/wanjuan-labyrinth-shots-m3/jan01-ui';
const server = await preview({ preview: { port: 4293, open: false } });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const page = await browser.newPage({ viewport: { width: 1600, height: 1136 } });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
const canvas = page.locator('canvas');
const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__)));
const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
const shot = (n) => canvas.screenshot({ path: `${outDir}/${tag}-${n}.png` });
const open = async (q) => { await page.goto(base + '?' + q); await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 25000 }); await sleep(500); await page.keyboard.press('KeyH'); await sleep(250); };

await open('seed=3&res=2');
await H((g) => { g.god(true); g.giveItem('hp'); g.giveItem('hp'); g.giveItem('stamina'); });
await page.keyboard.press('KeyB'); await sleep(350); await shot('bag'); await page.keyboard.press('Escape'); await sleep(200);
await page.keyboard.press('KeyP'); await sleep(350); await shot('pocket'); await page.keyboard.press('Escape'); await sleep(200);
for (const [pg, name] of [[2, 'codex-weapons'], [3, 'codex-status'], [4, 'codex-enemies']]) {
  await page.keyboard.press('KeyC'); await sleep(250);
  await H((g, p) => g.setCodexPage(p), pg); await sleep(300); await shot(name);
  await page.keyboard.press('Escape'); await sleep(200);
}
// full binder replace
const ids = await page.evaluate(() => window.__GAME_TEST__.allCards().filter((c) => c.kind !== 'designated').map((c) => c.id));
for (const id of ids.slice(0, 14)) await H((g, id) => g.giveCard(id), id);
await sleep(200);
await H((g, id) => g.dropCard(id, 460, 290), ids[15] ?? ids[3]);
await sleep(80);
await H((g) => g.teleportPlayer(460, 290)); await sleep(400);
await shot('pickup-full');
console.log('binder', JSON.stringify((await S()).cards?.binder));
await page.keyboard.press('Escape'); await sleep(200);
// death
await H((g) => { g.god(false); g.setHp(1); });
await H((g) => g.spawnEnemy('tome', 400, 240, 0));
for (let k = 0; k < 60 && !(await S()).player.dead; k++) { await H((g) => g.setHp(0)); await sleep(100); }
await sleep(900); await shot('death');

// edicts
await open('seed=7&res=2&clears=1');
await H((g) => { const c = window.__GAME_STATE__.expansion.counter; g.teleportPlayer(c.x, c.y + 40); }); await sleep(200);
await page.keyboard.press('KeyP'); await sleep(350); await shot('edicts'); await page.keyboard.press('Escape'); await sleep(200);

// events
for (const kind of ['shop', 'exchange']) {
  let done = false;
  await open(`seed=${kind === 'shop' ? 15 : 10}&res=2`);
  { const ids = await page.evaluate(() => window.__GAME_TEST__.allCards().filter((c) => c.id.startsWith('d_')).map((c) => c.id)); await H((g, o) => { g.setPocket(o, []); g.reset(); }, ids.slice(0, kind === 'shop' ? 2 : 4)); await sleep(300); }
  for (let f = 1; f <= 5 && !done; f++) {
    await H((g, f) => g.setFloor(f), f); await sleep(200);
    const ev = (await page.evaluate(() => window.__GAME_STATE__.expansion.events)).find((e) => e.kind === kind);
    if (!ev) continue;
    await H((g, r) => g.gotoRoom(r), ev.roomId); await sleep(300);
    await H((g) => { g.killAllEnemies(); g.god(true); }); await sleep(300);
    await H((g) => { const e = window.__GAME_STATE__.expansion.eventHere; g.teleportPlayer(e.x, e.y + 36); }); await sleep(200);
    if (kind === 'exchange') await H((g) => g.giveCard('sharp_edge'));
    await page.keyboard.press('KeyG'); await sleep(450); await shot(kind);
    done = true;
  }
  console.log(kind, done);
}
// victory
await H((g) => g.forceVictory()); await sleep(1200); await shot('victory');
console.log('errs', errs);
await browser.close(); await server.close();
