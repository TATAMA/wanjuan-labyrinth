// 2026-12-26 polish screenshots: hero cat (whiskers + held props), tiered hit VFX, bookworm + boss wind-up.
import fs from 'node:fs';
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';
const outDir = process.env.SHOTS_DIR ?? '/workspace/wanjuan-labyrinth-shots-m3/dec26-polish';
mkdirSync(outDir, { recursive: true });
const server = await preview({ preview: { port: 4271, open: false } });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1136 }, deviceScaleFactor: 1 });
  const canvas = page.locator('canvas');
  const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__)));
  const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
  const aim = async (x, y) => { const b = await canvas.boundingBox(); const q = await page.evaluate(([a, c]) => window.__GAME_TEST__.proj(a, c), [x, y]); await page.mouse.move(b.x + q.x * b.width / 800, b.y + q.y * b.height / 568); };
  const crop = async (name, wx, wy, ww, wh, scale = 3) => {
    const b = await canvas.boundingBox();
    const p0 = await page.evaluate(([a, c]) => window.__GAME_TEST__.proj(a, c), [wx, wy]);
    const buf = await page.screenshot({ clip: { x: b.x + p0.x * b.width / 800, y: b.y + p0.y * b.height / 568, width: ww * b.width / 800, height: wh * b.height / 568 } });
    return buf;
  };
  await page.goto(base + '?seed=3&res=2');
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 25000 });
  await sleep(500);
  await page.keyboard.press('KeyH'); await sleep(200);
  let s = await S();
  const combat = s.dungeon.rooms.find((r) => r.type === 'combat');
  await H((g, id) => g.gotoRoom(id), combat.id); await sleep(500);

  // ---- hero close-ups: each held weapon
  const crops = [];
  for (const w of ['quill', 'pen', 'whip', 'scissors', 'staff', 'tome', 'boomerang']) {
    await H((g, id) => { g.clearEnemies(); g.setEnemyChase(false); g.god(true); g.setWeapon(id); g.teleportPlayer(400, 270); }, w);
    await aim(700, 270); await sleep(350);
    s = await S();
    crops.push([w, await crop(w, s.player.x - 40, s.player.y - 52, 80, 72)]);
  }
  // compose hero sheet via page canvas
  const sheet = await page.evaluate(async (items) => {
    const ims = await Promise.all(items.map(async ([w, b64]) => { const im = new Image(); im.src = 'data:image/png;base64,' + b64; await im.decode(); return [w, im]; }));
    const cw = ims[0][1].width, ch = ims[0][1].height;
    const c = document.createElement('canvas'); c.width = cw * ims.length; c.height = ch + 22;
    const x = c.getContext('2d'); x.fillStyle = '#2a2118'; x.fillRect(0, 0, c.width, c.height);
    ims.forEach(([w, im], i) => { x.drawImage(im, i * cw, 0); x.fillStyle = '#f4efe2'; x.font = '14px sans-serif'; x.fillText(w, i * cw + 6, ch + 16); });
    return c.toDataURL('image/png').split(',')[1];
  }, crops.map(([w, b]) => [w, b.toString('base64')]));

  fs.writeFileSync(outDir + '/hero-cat-polish.png', Buffer.from(sheet, 'base64'));

  // ---- tiered hits (zoomed crops around the target)
  const tiers = async () => JSON.stringify((await S()).view.vfx.paperScraps);
  const zcrop = async (name) => {
    const b = await canvas.boundingBox();
    const p0 = await page.evaluate(() => window.__GAME_TEST__.proj(330, 200));
    await page.screenshot({ path: outDir + '/' + name, clip: { x: b.x + p0.x * b.width / 800, y: b.y + p0.y * b.height / 568, width: 200 * b.width / 800, height: 140 * b.height / 568 } });
  };
  const swing = async () => { await H((g) => { g.placeEnemy(0, 425, 270); g.resetCooldowns(); }); await page.mouse.down(); await sleep(20); await page.mouse.up(); };
  await H((g) => { g.setWeapon('quill'); g.resetCooldowns(); g.clearEnemies(); g.setEnemyChase(false); g.god(true); g.teleportPlayer(380, 270); g.spawnEnemy('turret', 425, 270, 0); });
  await aim(700, 270); await sleep(300);
  await swing(); await sleep(70); await zcrop('tier1-hit.png'); console.log('tier1', await tiers());
  await sleep(700);
  await H((g) => { g.clearEnemies(); g.spawnEnemy('turret', 425, 270, 0); g.setStamina(100); }); await sleep(200);
  await swing(); await sleep(230); await swing(); await sleep(230);
  await swing(); await sleep(70); await zcrop('tier2-finisher.png'); console.log('dbg', JSON.stringify((await S()).view.vfx.paperScraps.dbg)); console.log('finisher', await tiers(), (await S()).enemies.map(e=>e.hp));
  await sleep(600);
  await H((g) => { g.resetCooldowns(); g.setStamina(100); g.clearEnemies(); g.spawnEnemy('turret', 425, 270, 0); });
  await sleep(250);
  await page.mouse.down({ button: 'right' }); await sleep(20); await page.mouse.up({ button: 'right' }); await sleep(80);
  await zcrop('tier2-secondary.png'); console.log('secondary', await tiers());
  await sleep(600);
  await H((g) => { g.setWeapon('tome'); g.resetCooldowns(); g.setStamina(100); g.clearEnemies(); g.teleportPlayer(380, 270); g.spawnEnemy('turret', 440, 270, 0); g.spawnEnemy('scribe', 380, 330, 0); });
  await sleep(300);
  await page.mouse.down({ button: 'right' }); await sleep(800); await page.mouse.up({ button: 'right' }); await sleep(90);
  await zcrop('tier3-slam.png'); console.log('slam', await tiers());
  await sleep(700);
  // compose tier sheet

  const names = ['tier1-hit.png', 'tier2-finisher.png', 'tier2-secondary.png', 'tier3-slam.png'];
  const labels = ['Tier 1 普通命中', 'Tier 2 連擊終結', 'Tier 2 副攻擊', 'Tier 3 重壓'];
  const tierSheet = await page.evaluate(async (items) => {
    const ims = await Promise.all(items.map(async ([l, b64]) => { const im = new Image(); im.src = 'data:image/png;base64,' + b64; await im.decode(); return [l, im]; }));
    const cw = ims[0][1].width, ch = ims[0][1].height;
    const c = document.createElement('canvas'); c.width = cw * 2; c.height = (ch + 24) * 2;
    const x = c.getContext('2d'); x.fillStyle = '#2a2118'; x.fillRect(0, 0, c.width, c.height);
    ims.forEach(([l, im], i) => { const ox = (i % 2) * cw, oy = Math.floor(i / 2) * (ch + 24); x.drawImage(im, ox, oy); x.fillStyle = '#f4efe2'; x.font = '16px sans-serif'; x.fillText(l, ox + 8, oy + ch + 18); });
    return c.toDataURL('image/png').split(',')[1];
  }, names.map((n, i) => [labels[i], fs.readFileSync(outDir + '/' + n).toString('base64')]));
  fs.writeFileSync(outDir + '/tiered-hit-vfx.png', Buffer.from(tierSheet, 'base64'));

  // ---- bookworm + boss wind-up (floor 5 館長)
  await H((g) => { g.clearEnemies(); g.setEnemyChase(true); g.setFloor(5); }); await sleep(800);
  s = await S();
  const exit = s.dungeon.rooms.find((r) => r.type === 'exit');
  await H((g, id) => g.gotoRoom(id), exit.id); await sleep(800);
  await H((g) => { g.god(true); g.clearEnemies(); g.teleportPlayer(400, 300); g.spawnEnemy('boss', 470, 250, 0); g.spawnEnemy('worm', 330, 330, 0); g.spawnEnemy('worm', 560, 340, 0); });
  await sleep(300);
  let wind = false;
  for (let i = 0; i < 150 && !wind; i++) { s = await S(); wind = s.enemies.some((e) => e.type === 'boss' && (e.state === 'wind' || e.tele)); if (!wind) await sleep(100); }
  s = await S();
  console.log('floor5 exit', wind, JSON.stringify(s.enemies.map((e) => [e.type, Math.round(e.x), Math.round(e.y), e.state, e.view?.pose])));
  await canvas.screenshot({ path: outDir + '/enemies-boss-polish.png' });
  // wheel pop-up
  await page.mouse.wheel(0, 120); await sleep(120);
  const b = await canvas.boundingBox();
  const pp = await page.evaluate(() => window.__GAME_TEST__.proj(window.__GAME_STATE__.player.x, window.__GAME_STATE__.player.y));
  await page.screenshot({ path: outDir + '/wheel-pop.png', clip: { x: b.x + (pp.x - 60) * b.width / 800, y: b.y + (pp.y - 80) * b.height / 568, width: 120 * b.width / 800, height: 110 * b.height / 568 } });
  // death frames
  await H((g) => { g.placeEnemy(1, 380, 330); });
  await page.evaluate(() => { const e = window.__GAME_STATE__; });
} finally { await browser.close(); await server.close(); }
