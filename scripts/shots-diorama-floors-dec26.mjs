import { chromium } from 'playwright';
import { preview } from 'vite';
const outDir = '/workspace/wanjuan-labyrinth-shots-m3/dec26-diorama';
const server = await preview({ preview: { port: 4271, open: false } });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 860 } });
  await page.goto(base + '?seed=3&res=2');
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 25000 });
  await sleep(350);
  await page.evaluate(() => { window.__GAME_TEST__.god(true); window.__GAME_TEST__.setEnemyChase(false); });
  const canvas = page.locator('canvas');
  await canvas.screenshot({ path: outDir + '/f1-start-check.png' });
  for (const f of [1, 2, 3, 4, 5]) {
    await page.evaluate((n) => window.__GAME_TEST__.setFloor(n), f);
    await sleep(600);
    const rooms = await page.evaluate(() => window.__GAME_STATE__.dungeon.rooms);
    const combat = rooms.find((r) => r.type === 'combat');
    const exit = rooms.find((r) => r.type === 'exit');
    if (combat && f !== 5) {
      await page.evaluate((id) => window.__GAME_TEST__.gotoRoom(id), combat.id);
      await sleep(700);
      await canvas.screenshot({ path: `${outDir}/f${f}-diorama.png` });
    }
    if (exit) {
      await page.evaluate((id) => window.__GAME_TEST__.gotoRoom(id), exit.id);
      await sleep(1500);
      await canvas.screenshot({ path: f === 5 ? `${outDir}/f5-curator-diorama.png` : `${outDir}/f${f}-boss.png` });
    }
    if (f === 5 && combat) {
      await page.evaluate((id) => window.__GAME_TEST__.gotoRoom(id), combat.id);
      await sleep(700);
      await canvas.screenshot({ path: `${outDir}/f5-combat.png` });
    }
    console.log('floor', f, 'combat', combat?.id, 'exit', exit?.id);
  }
} finally {
  await browser.close();
  server.httpServer.close();
}
