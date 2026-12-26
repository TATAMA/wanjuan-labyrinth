// 2026-12-27: 5 Floors x 5 Unique Regular Enemies = 25 Distinct Enemies & 25 Distinct Movesets verification.
// Usage: node scripts/playtest-enemies-diversity.mjs [--live] [--shots]
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';

const LIVE = process.argv.includes('--live');
const SHOTS = process.argv.includes('--shots');
const OUT = '/workspace/wanjuan-labyrinth-shots-m3/dec27-enemies';
if (SHOTS) mkdirSync(OUT, { recursive: true });

let pass = 0, fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`PASS  ${name}${detail ? '  (' + detail + ')' : ''}`); }
  else { fail++; console.error(`FAIL  ${name}${detail ? '  (' + detail + ')' : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = LIVE ? null : await preview({ preview: { port: 4261, open: false } });
const base = LIVE ? 'https://tatama.github.io/wanjuan-labyrinth/' : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });

const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

const S = () => page.evaluate(() => window.__GAME_STATE__);
const H = (fn, ...args) => page.evaluate(([s, a]) => (0, eval)(s)(window.__GAME_TEST__, ...a), [fn.toString(), args]);

await page.goto(base + '?seed=7&weapon=quill', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.__GAME_STATE__?.ready === true && !!window.__GAME_TEST__, null, { timeout: 20000 });
await sleep(400);

// 1. Static tuning checks: 5 floors x 5 unique regular enemies, 0 overlap, 25 unique moveIds
const tuningCheck = await page.evaluate(async () => {
  const res = await fetch('tuning.json?v=' + Date.now());
  const t = await res.json();
  const regulars = Object.entries(t.enemyTypes).filter(([k, d]) => k !== 'guardian' && k !== 'boss');
  const byFloor = { 1: [], 2: [], 3: [], 4: [], 5: [] };
  for (const [k, d] of regulars) {
    if (d.floor >= 1 && d.floor <= 5) byFloor[d.floor].push({ id: k, moveId: d.moveId, zhName: d.zhName });
  }
  const spawnByFloor = {};
  for (let f = 1; f <= 5; f++) {
    const s = new Set();
    for (const pool of Object.values(t.dungeon.spawnTable)) {
      for (const r of pool) {
        if (r.from <= f && (r.to === undefined || f <= r.to)) s.add(r.type);
      }
    }
    spawnByFloor[f] = [...s].sort();
  }
  return { regulars: regulars.map(([k, d]) => ({ id: k, floor: d.floor, moveId: d.moveId, zhName: d.zhName })), byFloor, spawnByFloor };
});

check('total regular enemies === 25', tuningCheck.regulars.length === 25, `count=${tuningCheck.regulars.length}`);
for (let f = 1; f <= 5; f++) {
  check(`floor ${f}: >= 5 unique regular enemies in defs & spawnTable`,
    tuningCheck.byFloor[f].length === 5 && tuningCheck.spawnByFloor[f].length === 5,
    tuningCheck.spawnByFloor[f].join(','));
}

// Disjointness across all 5 floors
const seenTypes = new Map();
let overlap = 0;
for (let f = 1; f <= 5; f++) {
  for (const id of tuningCheck.spawnByFloor[f]) {
    if (seenTypes.has(id)) overlap++;
    else seenTypes.set(id, f);
  }
}
check('strictly 0 enemy overlap across floors 1-5 (25 disjoint types)', overlap === 0 && seenTypes.size === 25, `unique=${seenTypes.size}, overlap=${overlap}`);

// Unique moveIds across all 25 regular enemies
const moveIds = tuningCheck.regulars.map((r) => r.moveId).filter(Boolean);
const uniqueMoves = new Set(moveIds);
check('strictly 25 unique moveIds (0 duplicate moves)', moveIds.length === 25 && uniqueMoves.size === 25, `moves=${uniqueMoves.size}/25`);

// 2. Live spawn & boss-add floor purity check across floors 1-5
await H((g) => g.god(true));
for (let f = 1; f <= 5; f++) {
  await H((g, fl) => g.setFloor(fl), f);
  await sleep(160);
  const s0 = await S();
  const allowed = new Set([...tuningCheck.spawnByFloor[f], 'guardian', 'boss']);
  const combatRooms = s0.dungeon.rooms.filter((r) => r.type === 'combat').slice(0, 3);
  const exitRoom = s0.dungeon.rooms.find((r) => r.type === 'exit');
  const seenOnFloor = new Set();
  const illegal = [];
  for (const r of [...combatRooms, exitRoom].filter(Boolean)) {
    await H((g, rid) => g.gotoRoom(rid), r.id);
    await sleep(120);
    const st = await S();
    for (const e of st.enemies) {
      seenOnFloor.add(e.type);
      if (!allowed.has(e.type)) illegal.push(`room${r.id}:${e.type}`);
    }
  }
  check(`floor ${f}: live combat + boss-add spawns strictly belong to floor ${f} pool`,
    illegal.length === 0, `seen=[${[...seenOnFloor].join(',')}] illegal=[${illegal.join(',')}]`);
}

// 3. Spawn every single one of the 25 enemies, verify texture renders & telegraphed attack fires cleanly
let teleTriggered = 0;
let missingTex = [];
for (let f = 1; f <= 5; f++) {
  await H((g, fl) => g.setFloor(fl), f);
  await sleep(120);
  const st0 = await S();
  const openRoom = st0.dungeon.rooms.find((r) => r.type === 'start') ?? st0.dungeon.rooms[0];
  if (openRoom) await H((g, rid) => g.gotoRoom(rid), openRoom.id);
  await sleep(100);

  // Showcase combat shot with all 5 floor enemies active + mid-telegraph!
  if (SHOTS) {
    const types = tuningCheck.spawnByFloor[f];
    await H((g, list) => {
      g.clearEnemies(); g.clearTraps(); g.setEnemyChase(true);
      g.teleportPlayer(400, 260);
      const pts = [[280, 195], [520, 195], [290, 320], [510, 320], [400, 165]];
      list.forEach((tp, i) => g.spawnEnemy(tp, pts[i][0], pts[i][1], 0));
    }, types);
    await sleep(480);
    const canvas = page.locator('canvas');
    await canvas.screenshot({ path: `${OUT}/combat-f${f}.png` });
  }

  for (const tp of tuningCheck.spawnByFloor[f]) {
    await H((g, type) => {
      g.clearEnemies(); g.clearTraps(); g.setEnemyChase(true);
      g.teleportPlayer(370, 240);
      g.spawnEnemy(type, 438, 240, 0);
    }, tp);
    let sawTele = false;
    let texOk = false;
    for (let i = 0; i < 25; i++) {
      await sleep(70);
      const st = await S();
      const e = st.enemies.find((k) => k.type === tp);
      if (e) {
        if (e.view && e.view.art === true) texOk = true;
        if (e.tele || e.state === 'wind' || e.state === 'act') sawTele = true;
      }
      if (sawTele && texOk) break;
    }
    if (!texOk) missingTex.push(tp);
    if (sawTele) teleTriggered++;
  }
}

check('all 25 regular enemies render with origami sprite textures', missingTex.length === 0, `missing=[${missingTex.join(',')}]`);
check('all 25 regular enemies trigger their unique telegraphed attack cleanly', teleTriggered === 25, `triggered=${teleTriggered}/25`);

// 4. Codex Enemy page (5th tab)
await page.keyboard.press('KeyC');
await sleep(150);
for (let i = 0; i < 4; i++) { await page.keyboard.press('ArrowRight'); await sleep(90); }
const cx = await S();
check('codex page 5 (敵人圖鑑) opens cleanly', cx.cards.codexOpen && cx.cards.codex.page === 4, `page=${cx.cards.codex.page}`);
if (SHOTS) {
  await page.locator('canvas').screenshot({ path: `${OUT}/codex-enemies.png` });
}
await page.keyboard.press('Escape');
await sleep(80);

check('zero console or page errors during full 25-enemy test', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();
if (server) server.httpServer.close();
console.log(`\nRESULT: ${pass}/${pass + fail} PASS`);
process.exit(fail === 0 ? 0 : 1);
