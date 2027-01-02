// 2027-01-03 batch: obstacle cells each carry a visible prop (floors 1-5, every room); shielded enemies (~25%, super armour
// until 3 hits break the shield); enemy telegraphs -500 ms with a 350 ms floor; stamina costs halved.
// Usage: node scripts/playtest-jan03-batch.mjs [--live]
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';
const SHOTS = process.env.SHOTS_DIR ?? '/workspace/wanjuan-labyrinth-shots-m3/jan03-batch';
mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4273, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
async function open(seed) {
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 720 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${base}?seed=${seed}&weapon=quill&cb=${Date.now()}`);
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 30000 });
  await sleep(700);
  return { ctx, page };
}
const H = (page, fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
const S = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__)));
try {
  // ---------------- Part A: every interior obstacle cell is covered by a visible prop
  {
    const { ctx, page } = await open(7);
    await page.keyboard.press('Escape'); await sleep(200);
    for (let f = 1; f <= 5; f++) {
      await H(page, (g, f) => { g.setFloor(f); }, f); await sleep(300);
      const rooms = await page.evaluate(() => window.__GAME_STATE__.dungeon.rooms.map((r) => ({ id: r.id, type: r.type })));
      let cells = 0, uncovered = [], shots = 0;
      for (const rm of rooms) {
        await H(page, (g, rid) => g.gotoRoom(rid), rm.id); await sleep(220);
        const info = await page.evaluate(() => {
          const T = window.__GAME_TEST__;
          const grid = T.roomGrid();
          const pcs = T.decorPieces().filter((p) => p.key && !String(p.key).includes('__MISSING'));
          const vis = T.pieceVisibility();
          let n = 0; const unc = [];
          for (let r = 1; r < grid.length - 1; r++) for (let c = 1; c < grid[r].length - 1; c++) if (grid[r][c] === '1') {
            n++;
            const cx = c * 32 + 16, cy = r * 32 + 16;
            if (!pcs.some((p) => cx >= p.x && cx <= p.x + p.w && cy >= p.y && cy <= p.y + p.h)) unc.push(c + ',' + r);
          }
          return { n, unc, invisible: vis.filter((d) => !d.visible || d.alpha < 0.25).length };
        });
        cells += info.n;
        if (info.unc.length) uncovered.push(`room ${rm.id} (${rm.type}): ${info.unc.join(' ')}`);
        if (info.invisible) uncovered.push(`room ${rm.id}: ${info.invisible} invisible pieces`);
        if (shots < 3 && info.n > 0 && (rm.type === 'combat' || rm.type === 'exit' || rm.type === 'start')) {
          await H(page, (g) => { g.clearEnemies(); }); await sleep(250);
          await page.screenshot({ path: `${SHOTS}/obstacles-f${f}-room${rm.id}-${rm.type}.png` }); shots++;
        }
      }
      check(`floor ${f}: every obstacle cell in all ${rooms.length} rooms is covered by a visible papercraft prop`, cells > 0 && uncovered.length === 0, `cells ${cells}${uncovered.length ? ' — ' + uncovered.join('; ') : ''}`);
    }
    await ctx.close();
  }

  // ---------------- Part B
  {
    const { ctx, page } = await open(7);
    await page.keyboard.press('Escape'); await sleep(200);
    const ct = await H(page, (g) => g.combatTuning());
    const half = { practice: 1, quill: 0.8, quillFinisher: 1.5, tome: 3, pen: 1, dodge: 4, thrust: 5, slam: 7.5, spread: 4, whip: 1.75, scissors: 0.5, staff: 3, boomerang: 2.25, lasso: 5, snip: 4.5, drench: 7, whirl: 7.5 };
    const badCosts = Object.entries(half).filter(([k, v]) => Math.abs(ct.costs[k] - v) > 1e-9).map(([k]) => k + '=' + ct.costs[k]);
    check('stamina: every action cost is half the old value; max 100 and regen 32/s unchanged; walk drain halved', badCosts.length === 0 && ct.max === 100 && ct.regenPerSec === 32 && ct.walkDrainPerSec === 1.25, badCosts.join(' ') || JSON.stringify({ dodge: ct.costs.dodge, quill: ct.costs.quill, walk: ct.walkDrainPerSec }));

    // a quill 3-hit string then a dodge: stamina left must cover the dodge
    await H(page, (g) => { const r = window.__GAME_STATE__.dungeon.rooms.find((q) => q.type === 'combat'); g.gotoRoom(r.id); }); await sleep(400);
    await H(page, (g) => { g.clearEnemies(); g.clearTraps?.(); g.god(true); g.teleportPlayer(400, 300); g.setStamina(100); }); await sleep(200);
    for (let i = 0; i < 3; i++) { await page.keyboard.press('j'); await sleep(330); }
    let st = await S(page);
    const afterString = st.stamina.value;
    await page.keyboard.press('Space'); await sleep(250);
    st = await S(page);
    check('stamina: after a 3-hit quill string the player can still dodge', afterString >= ct.costs.dodge && st.stamina.value < afterString, `after string ${afterString.toFixed(1)}, after dodge ${st.stamina.value.toFixed(1)}`);

    // telegraphs
    const old = { tome: 680, worm: 740, bookmark: 620, scrollcrab: 620, lexicon: 820, guardian: 800, boss: 800 };
    const exp = (v) => Math.max(350, v - 500);
    const tb = Object.entries(old).filter(([k, v]) => ct.windups[k].windupMs !== exp(v)).map(([k]) => `${k}=${ct.windups[k].windupMs}`);
    const all = Object.entries(ct.windups).flatMap(([k, w]) => Object.values(w).filter((v) => v !== null).map((v) => [k, v]));
    const under = all.filter(([, v]) => v < 350);
    check('telegraphs: regular + boss windups = old - 500 ms (620 -> 350 floor, 680 -> 350 floor)', tb.length === 0, tb.join(' ') || Object.entries(old).map(([k, v]) => `${k} ${v}->${ct.windups[k].windupMs}`).join(', '));
    check('telegraphs: no enemy windup below the 350 ms floor', under.length === 0, `${all.length} values, min ${Math.min(...all.map(([, v]) => v))}`);
    check('telegraphs: boss slam / ring / charge and boss-add summon ring shortened', ct.windups.guardian.slamWindupMs === 400 && ct.windups.guardian.ringWindupMs === 350 && ct.windups.boss.slamWindupMs === 400 && ct.bossAddTelegraphMs === 350 && ct.bossMinTelegraphMs === 350, JSON.stringify({ slam: ct.windups.guardian.slamWindupMs, ring: ct.windups.guardian.ringWindupMs, add: ct.bossAddTelegraphMs, bossMin: ct.bossMinTelegraphMs }));

    // shield spawn rate over many seeds / floors / rooms
    let total = 0, shielded = 0, bossShielded = 0;
    for (const seed of [7, 11, 23, 42, 99, 123]) {
      await page.goto(`${base}?seed=${seed}&weapon=quill&cb=${Date.now()}`);
      await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 30000 });
      await sleep(400);
      for (let f = 1; f <= 5; f++) {
        await H(page, (g, f) => { g.setFloor(f); }, f); await sleep(150);
        const rooms = await page.evaluate(() => window.__GAME_STATE__.dungeon.rooms.filter((r) => r.type === 'combat' || r.type === 'exit').map((r) => r.id));
        for (const rid of rooms) {
          await H(page, (g, rid) => g.gotoRoom(rid), rid); await sleep(60);
          const info = await H(page, (g) => g.shieldInfo());
          for (const e of info) {
            if (e.type === 'guardian' || e.type === 'boss') { if (e.shieldHits) bossShielded++; continue; }
            total++; if (e.shieldHits) shielded++;
          }
        }
      }
    }
    const rate = shielded / Math.max(1, total);
    check('shields: about 25% of regular enemies spawn shielded; bosses never', total >= 150 && rate > 0.17 && rate < 0.33 && bossShielded === 0, `${shielded}/${total} = ${(rate * 100).toFixed(1)}%, bosses shielded ${bossShielded}`);
    await ctx.close();
  }

  // shield behaviour: hits do not interrupt while the shield is up; after 3 hits it breaks and hits interrupt
  {
    const { ctx, page } = await open(7);
    await page.keyboard.press('Escape'); await sleep(200);
    await H(page, (g) => { const r = window.__GAME_STATE__.dungeon.rooms.find((q) => q.type === 'combat'); g.gotoRoom(r.id); }); await sleep(400);
    const setup = async (wantShield) => {
      await H(page, (g) => { g.clearEnemies(); g.clearTraps?.(); g.god(true); g.setEnemyChase(true); g.teleportPlayer(400, 300); });
      for (let k = 0; k < 80; k++) {
        await H(page, (g) => { g.clearEnemies(); g.spawnTyped('tome', 470, 300); });
        const inf = (await H(page, (g) => g.shieldInfo()))[0];
        if (!!inf.shieldHits === wantShield) return inf;
      }
      return null;
    };
    const waitWind = async () => {
      for (let k = 0; k < 120; k++) { const e = (await S(page)).enemies[0]; if (e && (e.state === 'wind' || e.tele)) return true; await sleep(40); }
      return false;
    };
    const sh = await setup(true);
    check('shields: found a shielded enemy to test', !!sh, JSON.stringify(sh));
    const log = [];
    let shotDone = false;
    for (let hit = 1; hit <= 3; hit++) {
      const w = await waitWind();
      await H(page, (g) => g.hitEnemyIdx(0, 0.1)); await sleep(60);
      const inf = (await H(page, (g) => g.shieldInfo()))[0];
      const e = (await S(page)).enemies[0];
      log.push({ hit, windingBefore: w, state: e?.state, shield: inf?.shieldHits });
      if (!shotDone && hit === 1) { await page.screenshot({ path: `${SHOTS}/shielded-enemy.png` }); shotDone = true; }
    }
    const kept = log.every((l) => l.windingBefore && l.state === 'wind');
    check('shields: 3 hits while shielded never interrupt the wind-up', kept && log[2].shield === 0, JSON.stringify(log));
    const w4 = await waitWind();
    await H(page, (g) => g.hitEnemyIdx(0, 0.1)); await sleep(60);
    const e4 = (await S(page)).enemies[0];
    check('shields: after the shield breaks, a hit interrupts the wind-up', w4 && e4 && e4.state !== 'wind' && !e4.tele, JSON.stringify({ w4, state: e4?.state, tele: !!e4?.tele }));

    const ns = await setup(false);
    const w = await waitWind();
    await H(page, (g) => g.hitEnemyIdx(0, 0.1)); await sleep(60);
    const en = (await S(page)).enemies[0];
    check('shields: an unshielded enemy is still interrupted by a hit', !!ns && w && en && en.state !== 'wind', JSON.stringify({ ns, w, state: en?.state }));
    await ctx.close();
  }
  check('zero page / console errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close();
  server?.httpServer.close();
}
const pass = results.filter(Boolean).length;
console.log(`${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
