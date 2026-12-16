// M3 themed traps (docs/REDESIGN-M3.md section 5): each floor dresses the M2.7 trap mechanics in its theme (names + skins),
// red telegraphs unchanged, no input lock, sim / dungeon code stays Phaser-free. SHOTS_DIR=... writes one telegraph shot per floor.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';

const SHOTS = process.env.SHOTS_DIR ?? '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4255, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
const PLAN = { 1: [['pool', 'shallow-ink']], 2: [['blade', 'press'], ['pool', 'spilled-ink']], 3: [['vent', 'shredder'], ['plate', 'paper-arrow']], 4: [['blade', 'wax-seal'], ['vent', 'candle-jet']], 5: [['blade', 'gilt-blade'], ['pool', 'star-ink']] };
try {
  for (const dir of ['src/sim', 'src/dungeon']) {
    const bad = readdirSync(new URL(`../${dir}/`, import.meta.url)).filter((f) => f.endsWith('.ts') && /from 'phaser'/.test(readFileSync(new URL(`../${dir}/${f}`, import.meta.url), 'utf8')));
    check(`${dir} stays Phaser-free`, bad.length === 0, bad.join(','));
  }
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });
  const S = async () => { await sleep(45); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); };
  const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
  const full = async (name) => { if (!SHOTS) return; const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()); await page.screenshot({ path: `${SHOTS}/${name}`, clip: b }); };
  await page.goto(`${base}?seed=7&weapon=quill&res=2`);
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 }); await sleep(300);
  const toCombat = () => page.evaluate(() => { const g = window.__GAME_TEST__; const c = window.__GAME_STATE__.dungeon.rooms.find((r) => r.type === 'combat'); g.gotoRoom(c.id); g.clearEnemies(); g.clearTraps(); g.setEnemyChase(false); g.god(true); });
  const skinsOk = [], teleOk = [];
  for (let fl = 1; fl <= 5; fl++) {
    await H((g, n) => g.setFloor(n), fl); await sleep(150); await toCombat(); await sleep(1200);
    // two open floor tiles near the middle of the room
    const spots = await page.evaluate(() => { const s = window.__GAME_STATE__; return s.grid ?? null; });
    const plan = PLAN[fl];
    await H((g, p) => { g.teleportPlayer(400, 400); p.forEach(([k], i) => g.spawnTrap(k, 9 + i * 6, 7, { idleMs: 0 })); }, plan);
    await sleep(420);
    const s = await S();
    const got = s.floorTraps.map((t) => `${t.kind}:${t.skin}`);
    skinsOk.push(plan.every(([k, sk]) => got.includes(`${k}:${sk}`)) ? fl : `${fl}(${got.join(',')})`);
    const timed = s.floorTraps.filter((t) => t.kind === 'blade' || t.kind === 'vent');
    if (timed.length) teleOk.push(timed.every((t) => t.phase === 'warn') ? fl : `${fl}(${timed.map((t) => t.phase).join(',')})`);
    if (fl === 3) { await H((g) => g.teleportPlayer(15 * 32 + 16, 7 * 32 + 16)); await sleep(250); }   // step on the paper-arrow plate: lane telegraph
    await full(`m3e-floor${fl}-trap-telegraph.png`);
  }
  check('each floor dresses its traps in its theme (skins match doc section 5)', skinsOk.every((x) => typeof x === 'number'), skinsOk.join(' '));
  check('timed themed traps start with the red warn telegraph (never skipped)', teleOk.length >= 3 && teleOk.every((x) => typeof x === 'number'), teleOk.join(' '));
  // no input lock: get hit by a themed blade, then the player can move right away
  await H((g) => { g.setFloor(4); }); await sleep(150); await toCombat(); await sleep(900);
  await H((g) => { g.god(false); g.teleportPlayer(9 * 32 + 16, 7 * 32 + 16); g.spawnTrap('blade', 9, 7, { idleMs: 0 }); }); await sleep(1500);
  const before = (await S()).player;
  await page.keyboard.down('KeyD'); await sleep(350); await page.keyboard.up('KeyD');
  const after = (await S()).player;
  check('after a themed trap hit the player can still move (no input lock)', after.x > before.x + 20, `${Math.round(before.x)} -> ${Math.round(after.x)} hp ${before.hp}`);
  check('no console / page / http errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  check('script ran without exceptions', false, e.stack);
} finally {
  await browser.close();
  server?.httpServer.close();
  const pass = results.filter(Boolean).length;
  console.log(`\n${pass}/${results.length} passed`);
  process.exit(pass === results.length ? 0 : 1);
}
