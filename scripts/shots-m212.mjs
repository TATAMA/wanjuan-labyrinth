// M2.12 screenshot capture (raw crops). The labelled sheets are composed by art/tools/make_sheets_m212.py.
//   node scripts/shots-m212.mjs --out=/workspace/wanjuan-labyrinth-shots-m212 [--dist=<dir of an older build>] [--prefix=after|before]
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';
const opt = (k, d) => process.argv.find((x) => x.startsWith(`--${k}=`))?.split('=').slice(1).join('=') ?? d;
const OUT = opt('out', '/workspace/wanjuan-labyrinth-shots-m212') + '/_raw', DIST = opt('dist', ''), PFX = opt('prefix', 'after');
mkdirSync(OUT, { recursive: true });
const server = await preview({ ...(DIST ? { build: { outDir: DIST } } : {}), preview: { port: DIST ? 4247 : 4246, open: false } });
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mk = async (dsf) => {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: dsf });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  const S = async () => { await sleep(45); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); };
  const H = (fn, ...a) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), a]);
  const load = async (qs) => { await page.goto(`${base}?${qs}`); await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 }); await sleep(400); };
  const clip = async (name, wx, wy, w, h) => { const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()); const k = b.width / 800; await page.screenshot({ path: `${OUT}/${PFX}-${name}.png`, clip: { x: b.left + (wx - w / 2) * k, y: b.top + (wy - h / 2) * k, width: w * k, height: h * k } }); };
  const full = async (name) => { const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()); await page.screenshot({ path: `${OUT}/${PFX}-${name}.png`, clip: b }); };
  return { page, S, H, load, clip, full, errs };
};
{ // ---- dark floor: ordinary enemies at 4x
  const { H, load, clip, S } = await mk(4);
  await load('mode=feel&weapon=quill');
  await H((g) => { g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.god(true); g.teleportPlayer(700, 460); });
  const types = ['inkblot', 'scribe', 'tome', 'spitter', 'charger', 'bomber', 'turret', 'ember', 'worm'];
  await H((g, t) => t.forEach((x, i) => g.spawnTyped(x, 70 + i * 82, 220)), types);
  await sleep(1600);
  for (const [i, t] of types.entries()) await clip(`dark-${t}`, 70 + i * 82, 214, 64, 64);
  await clip('dark-lineup', 400, 214, 800, 80);
  // hero with each weapon
  await H((g) => { g.clearEnemies(); g.teleportPlayer(400, 300); });
  for (const w of ['quill', 'tome', 'pen', 'whip', 'scissors', 'staff', 'boomerang']) { await H((g, id) => g.setWeapon(id), w); await sleep(300); await clip(`hero-${w}`, 405, 288, 64, 64); }
}
if (PFX === 'after') {
  // ---- frame sequences (in-game): spitter windup -> attack, charger windup -> dash, hit -> hurt; death sequences
  const { H, load, clip, S, page } = await mk(4);
  await load('mode=feel&weapon=quill');
  const seqShot = async (tag, type, pos, wanted, setup, box = 72) => {
    await H((g) => { g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.god(true); g.setStamina(100); });
    await H(setup, type, pos[0], pos[1]);
    const got = new Set(); let n = 0;
    for (let i = 0; i < 400 && got.size < wanted.length; i++) {
      const st = await S(); const e = st.enemies[0]; if (!e) continue;
      const key = e.view.pose;
      if (wanted.includes(key) && !got.has(key)) { got.add(key); await clip(`seq-${tag}-${String(wanted.indexOf(key)).padStart(2, '0')}-${key}`, e.x, e.y - 4, box, box); n++; }
      if (type === 'charger') await H((g) => g.teleportPlayer(300, 300));
    }
    return [...got];
  };
  console.log('spitter', await seqShot('spitter', 'spitter', [470, 300], ['idle', 'move1', 'windup', 'attack'], (g, t, x, y) => { g.teleportPlayer(300, 300); g.spawnTyped(t, x, y); g.setEnemyChase(true); }));
  console.log('charger', await seqShot('charger', 'charger', [560, 300], ['idle', 'move1', 'move2', 'windup', 'attack'], (g, t, x, y) => { g.teleportPlayer(300, 300); g.spawnTyped(t, x, y); g.setEnemyChase(true); }));
  // hurt
  await H((g) => { g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.god(true); g.teleportPlayer(400, 420); g.spawnTyped('tome', 300, 200); }); await sleep(600);
  await page.evaluate(async () => { window.__GAME_TEST__.damageEnemyIdx(0, 0.5); });
  for (let i = 0; i < 3; i++) await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  await clip('seq-tome-hurt', 300, 196, 72, 72);
  // death sequences (a screenshot every ~45 ms)
  const death = async (tag, type, x, y, n, step, box) => {
    await H((g) => { g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.god(true); g.teleportPlayer(700, 460); });
    await H((g, t, x, y) => g.spawnTyped(t, x, y), type, x, y); await sleep(1100);
    await clip(`death-${tag}-00-alive`, x, y - 8, box, box);
    await H((g) => { g.damageEnemyIdx(0, 9999); g.damageEnemyIdx(0, 9999); });
    for (let i = 1; i <= n; i++) { await clip(`death-${tag}-${String(i).padStart(2, '0')}`, x, y - 8, box, box); await sleep(step); }
  };
  await death('inkblot', 'inkblot', 300, 200, 8, 25, 72);
  await death('tome', 'tome', 300, 200, 8, 25, 80);
  await death('ember', 'ember', 300, 200, 8, 25, 72);
  await death('guardian', 'guardian', 300, 200, 9, 40, 120);
  await death('boss', 'boss', 300, 220, 9, 60, 150);
}
{ // ---- dungeon: pool trap + card choice (ink_sea, light_paper, sharp_edge) + items on the dark floor
  const { H, load, clip, full, S } = await mk(2);
  await load('seed=7&weapon=quill');
  await H((g) => { g.setFloor(1); g.god(true); }); await sleep(300);
  const cr = (await S()).dungeon.rooms.find((r) => r.type === 'combat');
  await H((g, id) => g.gotoRoom(id), cr.id); await sleep(1200);
  await H((g) => { g.god(true); g.clearEnemies(); g.clearTraps(); g.teleportPlayer(400, 460); });
  await H((g) => { g.spawnTrap('pool', 8, 6); g.spawnTrap('pool', 17, 6); g.spawnTrap('vent', 12, 4); });
  await sleep(4000);
  await clip('pool-ingame', 400, 190, 420, 130);
  await H((g) => g.openChoice(['light_paper', 'sharp_edge', 'ink_sea'])); await sleep(400);
  await full('card-choice');
}
await browser.close(); await new Promise((r) => server.httpServer.close(r));
console.log('shots in', OUT);
