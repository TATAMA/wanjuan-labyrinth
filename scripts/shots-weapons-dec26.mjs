import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';
const outDir = '/workspace/wanjuan-labyrinth-shots-m3/dec26';
mkdirSync(outDir, { recursive: true });
const server = await preview({ preview: { port: 4266, open: false } });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1136 }, deviceScaleFactor: 1 });
  const canvas = page.locator('canvas');
  const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__)));
  const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
  const aim = async (x, y) => { const b = await canvas.boundingBox(); const q = await page.evaluate(([a, c]) => window.__GAME_TEST__.proj(a, c), [x, y]); await page.mouse.move(b.x + q.x * b.width / 800, b.y + q.y * b.height / 568); };
  await page.goto(base + '?seed=3&res=2');
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 25000 });
  await sleep(400);
  await page.keyboard.press('KeyH');
  await sleep(300);
  let s = await S();
  console.log('pedestals', JSON.stringify(s.cards.pedestals));
  await canvas.screenshot({ path: outDir + '/weapons-start-room.png' });
  // close-up of pedestals
  const cb = await canvas.boundingBox();
  await page.screenshot({ path: outDir + '/weapons-start-pedestals-zoom.png', clip: { x: cb.x + cb.width * 0.25, y: cb.y + cb.height * 0.55, width: cb.width * 0.5, height: cb.height * 0.25 } });

  const rooms = s.dungeon.rooms;
  const combat = rooms.find((r) => r.type === 'combat');
  await H((g, id) => g.gotoRoom(id), combat.id);
  await sleep(500);
  await H((g) => { g.clearEnemies(); g.setEnemyChase(false); g.god(true); g.teleportPlayer(360, 260); g.spawnEnemy('tome', 440, 250, 0); g.spawnEnemy('inkblot', 470, 300, 0); });
  await sleep(300);
  await H((g) => { g.setWeapon('tome'); g.resetCooldowns(); g.clearEnemies(); g.teleportPlayer(360, 260); g.spawnEnemy('tome', 440, 250, 0); });
  await sleep(250);
  await aim(650, 260);
  await page.mouse.down(); await sleep(20); await page.mouse.up();
  await sleep(80);
  await canvas.screenshot({ path: outDir + '/weapon-attack-combat.png' });
  await page.screenshot({ path: outDir + '/weapon-attack-zoom.png', clip: { x: cb.x + cb.width * 0.33, y: cb.y + cb.height * 0.3, width: cb.width * 0.36, height: cb.height * 0.36 } });

  // skill card: 翻頁風 push
  await H((g) => { g.giveCard('n_gust'); g.giveCard('n_tear'); });
  await sleep(200);
  s = await S();
  console.log('cards', JSON.stringify(s.cards).slice(0, 400));
  await H((g) => g.useCard(0));
  await sleep(45);
  await canvas.screenshot({ path: outDir + '/skill-card-combat.png' });

  // extra: other weapons mid attack
  for (const w of ['tome', 'whip', 'scissors', 'pen', 'staff', 'boomerang']) {
    await H((g, id) => { g.setWeapon(id); g.resetCooldowns(); g.clearEnemies(); g.teleportPlayer(360, 260); g.spawnEnemy('tome', 440, 250, 0); }, w);
    await sleep(250);
    await aim(650, 260);
    await page.mouse.down(); await sleep(20); await page.mouse.up();
    await sleep(w === 'pen' || w === 'staff' || w === 'boomerang' ? 160 : 80);
    await page.screenshot({ path: outDir + '/extra-' + w + '.png', clip: { x: cb.x + cb.width * 0.3, y: cb.y + cb.height * 0.28, width: cb.width * 0.42, height: cb.height * 0.4 } });
  }
  // wheel pop
  await H((g) => g.setWeapon('whip'));
  await page.mouse.wheel(0, 100); await sleep(120);
  await canvas.screenshot({ path: outDir + '/extra-wheel.png' });
  // shield

  // items / drops: HP ink, stamina tea, cleanse bookmark, purify ink, card drops, ground weapon
  await H((g) => { g.clearEnemies(); g.dropItem('hp', 300, 330); g.dropItem('stamina', 350, 330); g.dropItem('cleanse_small', 400, 330); g.dropItem('cleanse_all', 450, 330); g.dropCard('sharp_edge', 500, 330); g.dropCard('d_w_tome', 550, 330); g.teleportPlayer(400, 230); });
  await sleep(400);
  await canvas.screenshot({ path: outDir + '/items-drops-combat.png' });
  await page.screenshot({ path: outDir + '/items-drops-zoom.png', clip: { x: cb.x + cb.width * 0.3, y: cb.y + cb.height * 0.55, width: cb.width * 0.42, height: cb.height * 0.22 } });
  // item use: drink HP ink -> paper scrap burst
  await H((g) => { g.giveItem('hp', 2); g.setHp(2); g.spawnEnemy('tome', 470, 240, 0); });
  await sleep(200);
  await page.keyboard.press('KeyQ');
  await sleep(60);
  await canvas.screenshot({ path: outDir + '/item-use-hp.png' });
  // shield jacket
  console.log('items done');
  console.log('done');
} finally { await browser.close(); server.httpServer.close(); }
