
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';
const outDir = '/workspace/wanjuan-labyrinth-shots-m3/dec26-ui';
mkdirSync(outDir, { recursive: true });
const server = await preview({ preview: { port: 4267, open: false } });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = [];
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1136 } });
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  const canvas = page.locator('canvas');
  const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__)));
  const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
  const aim = async (x, y) => { const b = await canvas.boundingBox(); const q = await page.evaluate(([a, c]) => window.__GAME_TEST__.proj(a, c), [x, y]); await page.mouse.move(b.x + q.x * b.width / 800, b.y + q.y * b.height / 568); };
  await page.goto(base + '?seed=3&res=2');
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 25000 });
  await sleep(700);
  console.log('hint', JSON.stringify((await S()).ui?.startHintVisible));
  await canvas.screenshot({ path: outDir + '/ui-start-hud-intro.png' });

  let s = await S();
  const rooms = s.dungeon.rooms;
  const combat = rooms.find((r) => r.type === 'combat');
  await H((g, id) => g.gotoRoom(id), combat.id);
  await sleep(500);
  await H((g) => { g.clearEnemies(); g.setEnemyChase(false); g.god(true); g.teleportPlayer(330, 300); g.spawnEnemy('tome', 440, 250, 0); g.spawnEnemy('inkblot', 480, 310, 0);
    g.spawnTrap('blade', 8, 5); g.spawnTrap('plate', 17, 10); g.spawnTrap('pool', 6, 10); });
  await sleep(300);
  for (const c of ['n_gust', 'n_tear']) await H((g, id) => g.giveCard(id), c);
  await aim(470, 250);
  await page.mouse.down(); await sleep(20); await page.mouse.up();
  await sleep(90);
  await canvas.screenshot({ path: outDir + '/ui-combat-traps-hud.png' });
  s = await S();
  console.log('traps', JSON.stringify(s.floorTraps ?? s.traps ?? '').slice(0, 300), 'doorsLocked', s.dungeon.doorsLocked);

  const exit = rooms.find((r) => r.type === 'exit');
  await H((g, id) => g.gotoRoom(id), exit.id);
  await sleep(900);
  if ((await S()).cards?.choice?.open) { await page.keyboard.press('Digit1'); await sleep(80); await page.keyboard.press('Enter'); }
  await canvas.screenshot({ path: outDir + '/ui-boss-bar.png' });
  s = await S();
  console.log('boss room enemies', s.enemies.map((e) => e.type).join(','));

  // card modal: boss victory card selection
  await H((g) => g.killAllEnemies());
  await sleep(1200);
  s = await S();
  console.log('choice', JSON.stringify(s.cards?.choice));
  if (!s.cards?.choice?.open) { await H((g) => g.openChoice()); await sleep(500); }
  await page.keyboard.press('Digit2'); await sleep(300);
  await canvas.screenshot({ path: outDir + '/ui-card-modal.png' });

  // extra panels for inspection
  await page.keyboard.press('Enter'); await sleep(400);
  await page.goto(base + '?seed=3&res=2');
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 25000 });
  await sleep(500);
  await page.keyboard.press('Tab'); await sleep(300);
  await canvas.screenshot({ path: outDir + '/extra-tab-binder.png' });
  await page.keyboard.press('Escape'); await page.keyboard.press('KeyC'); await sleep(300);
  await canvas.screenshot({ path: outDir + '/extra-codex.png' });
  await page.keyboard.press('Escape'); await page.keyboard.press('KeyB'); await sleep(300);
  await canvas.screenshot({ path: outDir + '/extra-bag.png' });
  await page.keyboard.press('Escape');
  // ground pickup
  await H((g, id) => g.gotoRoom(id), combat.id); await sleep(400);
  await H((g) => { g.clearEnemies(); g.killAllEnemies(); }); await sleep(300);
  await H((g) => { const p = window.__GAME_STATE__.player; g.dropCard('n_gust', p.x + 60, p.y); });
  await page.keyboard.down('KeyD'); await sleep(500); await page.keyboard.up('KeyD'); await sleep(400);
  await canvas.screenshot({ path: outDir + '/extra-pickup.png' });
  console.log('pickup', JSON.stringify((await S()).ui?.pickupOpen ?? ''));
  console.log('errors', errs.join(' | '));
} finally { await browser.close(); server.close(); }
