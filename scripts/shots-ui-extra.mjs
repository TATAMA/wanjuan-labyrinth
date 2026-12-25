import { chromium } from 'playwright';
import { preview } from 'vite';
const outDir = '/workspace/wanjuan-labyrinth-shots-m3/dec26-ui';
const server = await preview({ preview: { port: 4268, open: false } });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1136 } });
  const canvas = page.locator('canvas');
  const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__)));
  const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
  await page.goto(base + '?seed=3&res=2');
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 25000 });
  await sleep(500);
  let s = await S();
  const combat = s.dungeon.rooms.find((r) => r.type === 'combat');
  await H((g, id) => g.gotoRoom(id), combat.id); await sleep(500);
  await H((g) => { g.killAllEnemies(); }); await sleep(600);
  if ((await S()).cards?.choice?.open) { await page.keyboard.press('Digit1'); await sleep(80); await page.keyboard.press('Enter'); await sleep(300); }
  await H((g) => g.teleportPlayer(400, 200)); await sleep(100);
  await H((g) => g.dropCard('n_gust', 470, 300)); await sleep(100);
  await H((g) => g.teleportPlayer(470, 300)); await sleep(300);
  console.log('pickup', JSON.stringify((await S()).cards.pickup?.cardId));
  await canvas.screenshot({ path: outDir + '/extra-pickup.png' });
  await page.keyboard.press('Escape'); await sleep(200);
  // boss choice board
  const exit = s.dungeon.rooms.find((r) => r.type === 'exit');
  await H((g, id) => g.gotoRoom(id), exit.id); await sleep(800);
  await H((g) => g.killAllEnemies()); await sleep(1200);
  console.log('choice', JSON.stringify((await S()).cards.choice?.open));
  await canvas.screenshot({ path: outDir + '/ui-card-modal.png' });
  // shallow pool: find a floor-1 room with a size>1 trap
  await page.keyboard.press('Digit1'); await sleep(80); await page.keyboard.press('Enter'); await sleep(300);
  for (const rm of s.dungeon.rooms) {
    await H((g, id) => g.gotoRoom(id), rm.id); await sleep(400);
    const st = await S();
    const ft = st.floorTraps ?? [];
    if (ft.some((t) => t.size > 1)) { await H((g) => { g.clearEnemies(); g.god(true); }); await sleep(300); await canvas.screenshot({ path: outDir + '/extra-shallow-pool.png' }); console.log('pool room', rm.id, JSON.stringify(ft.map((t) => [t.kind, t.size, t.skin]))); break; }
  }
  // damage numbers
  await H((g, id) => g.gotoRoom(id), combat.id); await sleep(400);
  await H((g) => { g.clearEnemies(); g.setEnemyChase(false); g.god(true); g.teleportPlayer(380, 260); g.spawnEnemy('tome', 440, 250, 0); g.damageEnemyIdx(0, 3); });
  await sleep(80);
  const cb = await canvas.boundingBox();
  await page.screenshot({ path: outDir + '/extra-damage-zoom.png', clip: { x: cb.x + cb.width * 0.3, y: cb.y, width: cb.width * 0.4, height: cb.height * 0.6 } });
  await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2);
  await page.mouse.wheel(0, 100); await sleep(150);
  await page.screenshot({ path: outDir + '/extra-wheel-pop.png', clip: { x: cb.x + cb.width * 0.3, y: cb.y + cb.height * 0.2, width: cb.width * 0.4, height: cb.height * 0.4 } });
} finally { await browser.close(); server.close(); }
