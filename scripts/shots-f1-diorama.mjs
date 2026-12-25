import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';

const outDir = '/workspace/wanjuan-labyrinth-shots-m3/dec25-c';
mkdirSync(outDir, { recursive: true });
const server = await preview({ preview: { port: 4265, open: false } });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 860 } });
  await page.goto(base + '?seed=3&res=2');
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 25000 });
  await sleep(350);

  // Close start-room intro box with H so full room is visible
  await page.keyboard.press('KeyH');
  await sleep(250);
  const canvas = page.locator('canvas');
  await canvas.screenshot({ path: outDir + '/f1-start-room.png' });

  // Find a combat room with obstacles & enemies, and the exit (boss) room
  const rooms = await page.evaluate(() => window.__GAME_STATE__.dungeon.rooms);
  const combatRoom = rooms.find((r) => r.type === 'combat' && r.doors && Object.values(r.doors).some((v) => v >= 0));
  const exitRoom = rooms.find((r) => r.type === 'exit');
  console.log('Rooms:', { combat: combatRoom?.id, combatDoors: combatRoom?.doors, exit: exitRoom?.id, exitDoors: exitRoom?.doors });

  if (combatRoom) {
    await page.evaluate((id) => window.__GAME_TEST__.gotoRoom(id), combatRoom.id);
    await sleep(650);
    await canvas.screenshot({ path: outDir + '/f1-combat-room.png' });
  }
  if (exitRoom) {
    await page.evaluate((id) => window.__GAME_TEST__.gotoRoom(id), exitRoom.id);
    await sleep(650);
    await canvas.screenshot({ path: outDir + '/f1-boss-room.png' });
  }
  console.log('Captured all 3 Floor 1 diorama screenshots.');
} finally {
  await browser.close();
  server.httpServer.close();
}
