import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';

const tag = process.argv[2] || 'after';
const outDir = '/workspace/wanjuan-labyrinth-shots-m3/jan01-ui';
mkdirSync(outDir, { recursive: true });

const server = await preview({ preview: { port: 4291, open: false } });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = [];

// Check a PNG screenshot's UI regions for any pure/strong red pixels (r > 155 && r > g * 1.55 && r > b * 1.55)
async function countRedPixels(page, clip) {
  const buf = await page.screenshot(clip ? { clip } : {});
  const b64 = buf.toString('base64');
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let red = 0, total = c.width * c.height;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], gr = d[i + 1], b = d[i + 2], a = d[i + 3];
      if (a > 128 && r > 155 && r > gr * 1.55 && r > b * 1.55) red++;
    }
    return { red, total };
  }, b64);
}

try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1136 } });
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  const canvas = page.locator('canvas');
  const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__)));
  const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
  const aim = async (x, y) => {
    const b = await canvas.boundingBox();
    const q = await page.evaluate(([a, c]) => window.__GAME_TEST__.proj(a, c), [x, y]);
    await page.mouse.move(b.x + q.x * b.width / 800, b.y + q.y * b.height / 568);
  };

  // 1. Start dialog + HUD
  await page.goto(base + '?seed=3&res=2');
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 25000 });
  await sleep(600);
  await canvas.screenshot({ path: `${outDir}/${tag}-start-dialog.png` });

  // Check zero red on bottom HUD strip & top-left HP/status & start dialog
  const cb = await canvas.boundingBox();
  const hudRed = await countRedPixels(page, { x: cb.x, y: cb.y + cb.height * (480 / 568), width: cb.width, height: cb.height * (88 / 568) });
  const topLeftRed = await countRedPixels(page, { x: cb.x, y: cb.y, width: cb.width * 0.65, height: cb.height * (42 / 568) });
  console.log('UI RED CHECK -> bottomHUD:', hudRed.red, 'topLeftHUD:', topLeftRed.red);

  // Dismiss start dialog
  await page.keyboard.press('KeyH');
  await sleep(250);

  // 2. Combat HUD
  let s = await S();
  const combat = s.dungeon.rooms.find((r) => r.type === 'combat');
  await H((g, id) => g.gotoRoom(id), combat.id);
  await sleep(400);
  await H((g) => {
    g.clearEnemies(); g.setEnemyChase(false); g.god(true);
    g.teleportPlayer(330, 300);
    g.spawnEnemy('tome', 440, 260, 0);
    g.spawnEnemy('inkblot', 490, 310, 0);
  });
  for (const c of ['n_gust', 'n_tear', 'n_spark']) await H((g, id) => g.giveCard(id), c);
  await sleep(250);
  await aim(440, 260);
  await page.mouse.down(); await sleep(20); await page.mouse.up();
  await sleep(100);
  await canvas.screenshot({ path: `${outDir}/${tag}-combat-hud.png` });

  // 3. Card pickup popup
  await H((g) => g.clearEnemies());
  await sleep(200);
  if ((await S()).cards?.choice?.open) { await page.keyboard.press('Digit1'); await sleep(80); await page.keyboard.press('Enter'); await sleep(250); }
  await H((g) => g.teleportPlayer(360, 200));
  await sleep(80);
  await H((g) => g.dropCard('n_gust', 460, 290));
  await sleep(80);
  await H((g) => g.teleportPlayer(460, 290));
  await sleep(300);
  await canvas.screenshot({ path: `${outDir}/${tag}-card-pickup.png` });
  await page.keyboard.press('Escape');
  await sleep(200);

  // 4. Binder (Tab)
  await page.keyboard.press('Tab');
  await sleep(300);
  await canvas.screenshot({ path: `${outDir}/${tag}-binder.png` });
  await page.keyboard.press('Escape');
  await sleep(200);

  // 5. Codex (KeyC)
  await page.keyboard.press('KeyC');
  await sleep(300);
  await canvas.screenshot({ path: `${outDir}/${tag}-codex.png` });
  await page.keyboard.press('Escape');
  await sleep(200);

  // 6. Boss bar & Boss victory card select
  const exit = s.dungeon.rooms.find((r) => r.type === 'exit');
  await H((g, id) => g.gotoRoom(id), exit.id);
  await sleep(700);
  await canvas.screenshot({ path: `${outDir}/${tag}-boss-bar.png` });
  await H((g) => g.killAllEnemies());
  await sleep(1000);
  if (!(await S()).cards?.choice?.open) { await H((g) => g.openChoice()); await sleep(400); }
  await page.keyboard.press('Digit2');
  await sleep(250);
  await canvas.screenshot({ path: `${outDir}/${tag}-boss-choice.png` });
  await page.close();

  // 7. Mobile landscape (844x390)
  const mLand = await browser.newPage({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await mLand.goto(base + '?seed=3&mobile=1');
  await mLand.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 25000 });
  await sleep(500);
  await mLand.keyboard.press('KeyH');
  await sleep(300);
  await mLand.screenshot({ path: `${outDir}/${tag}-mobile-landscape.png` });
  const mLandRed = await countRedPixels(mLand, { x: 0, y: 0, width: 120, height: 390 });
  const mLandRedR = await countRedPixels(mLand, { x: 700, y: 0, width: 144, height: 390 });
  console.log('MOBILE LANDSCAPE UI RED -> left:', mLandRed.red, 'right:', mLandRedR.red);
  await mLand.close();

  // 8. Mobile portrait (390x844)
  const mPort = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await mPort.goto(base + '?seed=3&mobile=1');
  await mPort.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 25000 });
  await sleep(500);
  await mPort.keyboard.press('KeyH');
  await sleep(300);
  await mPort.screenshot({ path: `${outDir}/${tag}-mobile-portrait.png` });
  const mPortRed = await countRedPixels(mPort, { x: 0, y: 450, width: 390, height: 394 });
  console.log('MOBILE PORTRAIT DECK RED ->', mPortRed.red);
  await mPort.close();

  console.log('Captured', tag, 'errs:', errs.length);
  if (errs.length) console.error(errs);
} finally {
  await browser.close();
  server.httpServer.close();
}
