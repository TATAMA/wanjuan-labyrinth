// M2 page cards + weapons checks for 萬卷迷城. Run via `npm run playtest` (or `node scripts/playtest-cards.mjs --live`).
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';

const OUT = 'playtest-output';
mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f = (n) => Number(n).toFixed(1);
const near = (a, b, tol) => Math.abs(a - b) <= tol;

const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4197, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });

const S = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__)));
const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
const load = async (qs) => {
  await page.goto(`${base}?${qs}`);
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 });
  await sleep(250);
};
const toScreen = async (wx, wy) => {
  const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON());
  const q = await page.evaluate(([x, y]) => window.__GAME_TEST__.proj(x, y), [wx, wy]); return { x: b.left + (q.x * b.width) / 800, y: b.top + (q.y * b.height) / 568 };   // 3/4 view
};
const aimAt = async (wx, wy) => {
  const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON());
  let p = await toScreen(wx, wy);
  // Chromium reports pageX/pageY as integers, so nudge until the game's cursor is on the nearest reachable pixel
  for (let i = 0; i < 3; i++) {
    await page.mouse.move(p.x, p.y); await sleep(40);
    const c = (await S()).aim?.cursorWorld; if (!c) break;
    const dx = wx - c.x, dy = wy - c.y;
    if (Math.abs(dx) < 0.2 && Math.abs(dy) < 0.2) break;
    p = { x: p.x + (dx * b.width) / 800, y: p.y + (dy * b.height) / 568 };
  }
};
const click = async () => { await page.mouse.down(); await sleep(25); await page.mouse.up(); };
const enemyAt = (s, x, y) => s.enemies.find((e) => Math.hypot(e.x - x, e.y - y) < 6);
const byId = (s, id) => s.enemies.find((e) => e.id === id);
/** fresh feel-room setup: no M0 enemy, chase off, player placed */
const fresh = (px, py) => H((g, x, y) => { g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.teleportPlayer(x, y); }, px, py);
const spawn = (type, x, y) => H((g, t, a, b) => g.spawnEnemy(t, a, b), type, x, y);

// record swing timestamps (rAF) while holding the mouse
async function holdAndTime(ms) {
  await page.evaluate(() => {
    window.__SW__ = [];
    let last = window.__GAME_STATE__.attack.swings;
    const loop = () => { const n = window.__GAME_STATE__.attack.swings; if (n !== last) { window.__SW__.push(performance.now()); last = n; } if (window.__SW__.length < 60) requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  });
  await page.mouse.down();
  await sleep(ms);
  await page.mouse.up();
  await sleep(60);
  const t = await page.evaluate(() => window.__SW__);
  return t.slice(1).map((v, i) => v - t[i]);
}

// longest frozen-sim gap (hit-stop)
const watchStop = () => page.evaluate(() => {
  window.__STOP__ = 0;
  let lf = window.__GAME_STATE__.simSteps, lt = performance.now();
  const loop = () => { const s = window.__GAME_STATE__; const now = performance.now(); if (s.simSteps === lf && now - lt > 20) window.__STOP__ = Math.max(window.__STOP__, now - lt); if (s.simSteps !== lf) { lf = s.simSteps; lt = now; } requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
});

try {
  // ================================================================ data
  await load('mode=feel');
  const all = await H((g) => g.allCards());
  const rar = (r) => all.filter((c) => c.rarity === r).length;
  check(`card pool: ${all.length} cards (common ${rar('common')}, rare ${rar('rare')}, legendary ${rar('legendary')}), all with Chinese name + description + tags`,
    all.length >= 15 && all.length <= 60 && rar('common') && rar('rare') && rar('legendary') && all.every((c) => /[\u4e00-\u9fff]/.test(c.name) && c.desc.length > 4 && c.tags.length > 0));

  // ================================================================ weapons (feel room, open lane y=400)
  const tun = (await S()).tuning.weapons;
  for (const wid of ['quill', 'tome']) {
    await load(`mode=feel&weapon=${wid}`);
    const w = tun[wid];
    const s0 = await S();
    check(`${wid}: ?weapon= equips ${w.name}`, s0.weapon.id === wid && s0.weapon.name === w.name);
    // one swing to the right: in range+arc (hit), beyond range (miss), outside arc (miss), behind (miss)
    await fresh(200, 400);
    const dIn = w.rangePx * 0.75;
    const dArc = 36;
    const offDeg = w.arcDeg / 2 + (Math.asin(15 / dArc) * 180) / Math.PI + 14;
    const offA = (offDeg * Math.PI) / 180;
    const pos = {
      hit: [200 + dIn, 400], far: [200 + w.rangePx + 15 + 22, 400],
      side: [200 + Math.cos(offA) * dArc, 400 + Math.sin(offA) * dArc], back: [200 - dIn, 400],
    };
    if (pos.side[1] > 440) pos.side[1] = 400 - Math.sin(offA) * dArc;
    for (const p of Object.values(pos)) await spawn('tome', p[0], p[1]);
    await sleep(60);
    const before = await S();
    const ids = Object.fromEntries(Object.entries(pos).map(([k, p]) => [k, enemyAt(before, p[0], p[1])?.id]));
    await aimAt(600, 400);
    await watchStop();
    await click();
    if (wid === 'tome') { await sleep(45); await page.screenshot({ path: `${OUT}/m2-weapon-tome.png` }); }
    await sleep(Math.max(250, w.hitStopMs + 200));
    const after = await S();
    const hp = (k) => byId(after, ids[k])?.hp ?? -1;
    check(`${wid}: hits the enemy in the aim direction for ${w.damage} damage (range ${w.rangePx}px)`, near(hp('hit'), 10 - w.damage, 0.01), `hp 10 -> ${hp('hit')}`);
    check(`${wid}: misses the enemy just beyond its range`, hp('far') === 10, `far hp ${hp('far')}`);
    check(`${wid}: misses the enemy outside its ${w.arcDeg}° arc (at ${f(offDeg)}°)`, hp('side') === 10, `side hp ${hp('side')}`);
    check(`${wid}: misses the enemy behind`, hp('back') === 10, `back hp ${hp('back')}`);
    const stop = await page.evaluate(() => window.__STOP__);
    check(`${wid}: hit-stop ~${w.hitStopMs}ms`, stop >= w.hitStopMs * 0.5, `frozen ${f(stop)}ms`);
    const ek = byId(after, ids.hit);
    check(`${wid}: knockback along the aim (speed ${w.knockbackSpeed})`, ek && ek.x > pos.hit[0] + 4 && near(ek.y, 400, 3), `x ${f(pos.hit[0])} -> ${ek ? f(ek.x) : '?'}`);

    // cooldown while holding
    await fresh(200, 400);
    await aimAt(600, 400);
    const gaps = await holdAndTime(wid === 'tome' ? 2200 : 1500);
    if (wid === 'quill') {
      const fin = w.combo.finisher;
      // pattern: [cd, cd, finisherCd, cd, cd, finisherCd ...]
      const ok = gaps.length >= 4 && near(gaps[0], w.cooldownMs, 40) && near(gaps[1], w.cooldownMs, 40) && near(gaps[2], fin.cooldownMs, 45);
      check(`quill: hold = 3-hit combo rhythm ${w.cooldownMs}/${w.cooldownMs}/${fin.cooldownMs}ms`, ok, gaps.map((g) => f(g)).join(', '));
    } else {
      const avg = gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length);
      check(`${wid}: hold auto-repeats at its own cooldown ${w.cooldownMs}ms`, gaps.length >= 2 && near(avg, w.cooldownMs, 45), `${gaps.length + 1} swings, avg ${f(avg)}ms`);
    }
  }

  // quill finisher: 3rd hit of the combo deals finisher damage
  await load('mode=feel&weapon=quill');
  await fresh(200, 400);
  await spawn('tome', 236, 400);
  await aimAt(600, 400);
  await page.mouse.down();
  await page.waitForFunction(() => window.__GAME_STATE__.attack.swings >= 3, null, { polling: 'raf', timeout: 3000 }).catch(() => {});
  await page.mouse.up();
  await sleep(350);
  let s = await S();
  const fin = tun.quill.combo.finisher;
  check(`quill: combo finisher (3rd hit) deals ${fin.damage} damage`, s.attack.swings === 3 && near(s.enemies[0]?.hp, 10 - 1 - 1 - fin.damage, 0.01), `swings ${s.attack.swings}, hp ${s.enemies[0]?.hp}`);

  // ---------------------------------------------------------------- pen: ranged bolt, travel time, first enemy only
  await load('mode=feel&weapon=pen');
  await fresh(200, 400);
  await spawn('tome', 320, 400); await spawn('tome', 400, 400); await spawn('tome', 100, 400);
  await sleep(60);
  let b0 = await S();
  const [nearE, farE, backE] = [enemyAt(b0, 320, 400).id, enemyAt(b0, 400, 400).id, enemyAt(b0, 100, 400).id];
  await aimAt(700, 400);
  await click();
  await sleep(30);
  const mid = await S();
  check('pen: fires an ink bolt that travels (no instant hit)', mid.weapon.playerBolts.length === 1 && byId(mid, nearE).hp === 10, `bolts ${mid.weapon.playerBolts.length}, near hp ${byId(mid, nearE).hp}`);
  await page.screenshot({ path: `${OUT}/m2-weapon-pen-bolt.png` });
  await sleep(500);
  let pa = await S();
  check('pen: bolt hits the FIRST enemy only', byId(pa, nearE).hp === 10 - tun.pen.damage && byId(pa, farE).hp === 10 && byId(pa, backE).hp === 10 && pa.weapon.playerBolts.length === 0,
    `near ${byId(pa, nearE).hp}, far ${byId(pa, farE).hp}, behind ${byId(pa, backE).hp}`);
  // pierce card: passes through one more
  await H((g) => g.giveCard('piercing_mark'));
  await sleep(350);
  await click();
  await sleep(600);
  pa = await S();
  check('pen + 貫穿書籤: bolt pierces into the second enemy', byId(pa, nearE).hp === 10 - 2 * tun.pen.damage && byId(pa, farE).hp === 10 - tun.pen.damage, `near ${byId(pa, nearE).hp}, far ${byId(pa, farE).hp}`);
  // range limit
  await fresh(200, 400);
  await spawn('tome', 200 + tun.pen.rangePx + 60, 400);
  await aimAt(760, 400);
  await click();
  await sleep(1300);
  pa = await S();
  check(`pen: bolt expires after ${tun.pen.rangePx}px`, pa.enemies[0].hp === 10 && pa.weapon.playerBolts.length === 0, `hp ${pa.enemies[0].hp}`);

  // ================================================================ statuses
  // burn DoT ticks and expires
  await load('mode=feel&weapon=quill');
  await fresh(200, 400);
  await H((g) => g.giveCard('ember_footnote'));
  await spawn('tome', 236, 400);
  await aimAt(600, 400);
  await click();
  await sleep(150);
  let sb = await S();
  const hp0 = sb.enemies[0].hp;
  check('burn: hit applies 燃燒 status', sb.status[0].burnMs > 0 && near(hp0, 9, 0.01), `burnMs ${f(sb.status[0].burnMs)}, hp ${hp0}`);
  await page.screenshot({ path: `${OUT}/m2-status-burn.png` });
  await sleep(1100);
  sb = await S();
  check('burn: DoT keeps ticking without attacks', sb.enemies[0].hp < hp0 - 0.9, `hp ${hp0} -> ${f(sb.enemies[0].hp)}`);
  await sleep(1700);
  const sb2 = await S();
  await sleep(800);
  const sb3 = await S();
  check('burn: expires after its duration (2.5s, total 2.5 dmg) and stops ticking', sb2.status[0].burnMs === 0 && sb3.enemies[0].hp === sb2.enemies[0].hp && near(sb3.enemies[0].hp, 9 - 2.5, 0.01), `hp ${f(sb2.enemies[0].hp)} -> ${f(sb3.enemies[0].hp)}`);
  // burn applies on pen bolt hits too
  await load('mode=feel&weapon=pen');
  await fresh(200, 400);
  await H((g) => g.giveCard('ember_footnote'));
  await spawn('tome', 300, 400);
  await aimAt(700, 400);
  await click();
  await sleep(400);
  sb = await S();
  check('burn: also applied by 墨水筆 bolts', sb.status[0]?.burnMs > 0, `burnMs ${f(sb.status[0]?.burnMs ?? 0)}`);
  // ink-soak slows
  await fresh(200, 400);
  await H((g) => g.giveCard('ink_soak'));
  await spawn('inkblot', 300, 400);
  await click();
  await sleep(400);
  sb = await S();
  check('ink-soak: bolt hit applies 浸墨 (slow) status', sb.status[0]?.soakMs > 0, `soakMs ${f(sb.status[0]?.soakMs ?? 0)}`);

  // ink trap from dodge damages
  async function dodgeTrap(cards) {
    await load('mode=feel&weapon=quill');
    await fresh(200, 400);
    for (const c of cards) await H((g, id) => g.giveCard(id), c);
    await aimAt(700, 400);
    await page.keyboard.press('Space');
    await sleep(320);
    const st = await S();
    await spawn('tome', 200, 400);
    await sleep(700);
    return { st, after: await S() };
  }
  let tr = await dodgeTrap(['ink_trap']);
  check('ink trap: dodging leaves a 墨池 at the dodge start', tr.st.cards.traps.length === 1 && near(tr.st.cards.traps[0].x, 200, 2) && tr.st.player.x > 280, `traps ${tr.st.cards.traps.length}, player x ${f(tr.st.player.x)}`);
  check('ink trap: enemy standing in it takes damage', tr.after.enemies[0].hp < 10, `hp ${f(tr.after.enemies[0].hp)}`);
  check('ink trap alone does not ignite', tr.after.status[0].burnMs === 0);
  // synergy: 餘燼註腳 + 墨水陷阱 = 燃墨陷阱
  tr = await dodgeTrap(['ink_trap', 'ember_footnote']);
  check('synergy 燃墨陷阱 (ember + ink trap): active and the trap ignites enemies', tr.after.cards.synergies.includes('ignite_trap') && tr.after.status[0].burnMs > 0, `synergies ${tr.after.cards.synergies}, burnMs ${f(tr.after.status[0].burnMs)}`);
  await page.screenshot({ path: `${OUT}/m2-ignite-trap.png` });

  // shield blocks one hit
  await load('mode=feel&weapon=quill');
  await fresh(200, 400);
  await H((g) => g.giveCard('dust_jacket'));
  await sleep(60);
  s = await S();
  const hpFull = s.player.hp;
  check('shield: 書衣護盾 gives 1 block', s.cards.shield === 1);
  await spawn('inkblot', 200, 400);
  await sleep(150);
  s = await S();
  check('shield: first hit is blocked (no HP loss, shield used)', s.player.hp === hpFull && s.cards.shield === 0, `hp ${s.player.hp}/${hpFull}, shield ${s.cards.shield}`);
  await sleep(900);
  await H((g) => { g.clearEnemies(); g.spawnEnemy('inkblot', window.__GAME_STATE__.player.x, window.__GAME_STATE__.player.y); });
  await sleep(150);
  s = await S();
  check('shield: second hit lands', s.player.hp === hpFull - 1, `hp ${s.player.hp}`);

  // extra dodge charge
  await load('mode=feel&weapon=quill');
  await fresh(200, 400);
  await H((g) => g.giveCard('double_binding'));
  await aimAt(700, 400);
  await page.keyboard.press('Space');
  await sleep(300);
  await page.keyboard.press('Space');
  await sleep(40);
  s = await S();
  check('雙頁裝訂: second dodge right away (2 charges)', s.player.state === 'dodge' && s.cards.maxDodgeCharges === 2, `state ${s.player.state}, charges ${s.cards.dodgeCharges}/${s.cards.maxDodgeCharges}`);

  // ================================================================ dungeon: choice UI, determinism, drops, swap, codex
  const SEED = 4242;
  await load(`seed=${SEED}`);
  s = await S();
  check('start room has 3 distinct random weapon pedestals (2026-12-24); run starts with 羽毛筆短劍', s.cards.pedestals.length === 3 && new Set(s.cards.pedestals.map((p) => p.weapon)).size === 3 && s.weapon.id === 'quill', s.cards.pedestals.map((p) => p.weapon).join(','));
  const pedA = s.cards.pedestals.find((p) => p.weapon !== 'quill') ?? s.cards.pedestals[0];
  await H((g, x, y) => g.teleportPlayer(x, y), pedA.x, pedA.y);
  await sleep(120);
  s = await S();
  check(`walking onto a pedestal equips that weapon (${pedA.weapon})`, s.weapon.id === pedA.weapon, s.weapon.id);
  const pedB = s.cards.pedestals.find((p) => p.weapon !== pedA.weapon);
  await H((g, x, y) => g.teleportPlayer(x, y), pedB.x, pedB.y);
  await sleep(120);
  check(`another pedestal swaps again (${pedB.weapon})`, (await S()).weapon.id === pedB.weapon);
  await page.screenshot({ path: `${OUT}/m2-start-pedestals.png` });

  const tr0 = s.dungeon.rooms.find((r) => r.type === 'treasure');
  async function treasureOffer(seed) {
    await load(`seed=${seed}`);
    await H((g) => g.forceTonic(false)); // M2.5: ~20% of treasure rooms hold a tonic instead of a card; force the card here
    const st = await S();
    const t = st.dungeon.rooms.find((r) => r.type === 'treasure');
    await H((g, id) => g.gotoRoom(id), t.id);
    await sleep(60);
    const p = await H((g) => g.pageTile());
    await H((g, x, y) => g.teleportPlayer(x, y), p.x, p.y);
    await sleep(150);
    return { st: await S(), roomId: t.id };
  }
  const o1 = await treasureOffer(SEED);
  check('treasure page opens a pick-1-of-3 choice', o1.st.cards.choice.open && o1.st.cards.choice.source === 'treasure' && o1.st.cards.choice.offers.length === 3 && new Set(o1.st.cards.choice.offers).size === 3, o1.st.cards.choice.offers.join(','));
  await page.screenshot({ path: `${OUT}/m2-card-choice.png` });
  const steps0 = o1.st.simSteps;
  await sleep(400);
  const paused = await S();
  check('choice pauses the game (no sim steps, paused=true)', paused.paused && paused.simSteps === steps0, `simSteps ${steps0} -> ${paused.simSteps}`);
  await sleep(350); await page.keyboard.press('Digit2'); await sleep(100); await page.keyboard.press('Enter');   // 2026-12-25: select, then confirm
  await sleep(150);
  const picked = await S();
  const want = o1.st.cards.choice.offers[1];
  check('key 2 selects the 2nd card and Enter confirms it, applies it and resumes', !picked.cards.choice.open && picked.cards.owned.some((c) => c.id === want) && picked.simSteps > steps0 && picked.cards.choice.history[0]?.picked === want, `picked ${want}`);
  const o2 = await treasureOffer(SEED);
  const expect = await H((g, seed, id) => g.rollOffer(seed, 1, id, 'treasure'), SEED, o2.roomId);
  check('same ?seed= -> same offer after reload (and matches the seeded roll)', o2.st.cards.choice.offers.join() === o1.st.cards.choice.offers.join() && expect.join() === o1.st.cards.choice.offers.join(), o2.st.cards.choice.offers.join(','));
  const sets = new Set();
  for (const sd of [1, 2, 3, 5, 8]) sets.add((await H((g, seed) => g.rollOffer(seed, 1, 3, 'treasure'), sd)).join());
  check('different seeds give different offers', sets.size >= 3, `${sets.size} distinct of 5`);
  await sleep(350); await page.keyboard.press('Digit1'); await sleep(100); await page.keyboard.press('Enter');
  await sleep(100);

  // guardian offer, picked with a mouse click at the scaled canvas position
  s = await S();
  const exitRoom = s.dungeon.rooms.find((r) => r.type === 'exit');
  await H((g, id) => g.gotoRoom(id), exitRoom.id);
  await sleep(100);
  await H((g) => g.killAllEnemies());
  await sleep(120);
  s = await S();
  const gExpect = await H((g, seed, id) => g.rollOffer(seed, 1, id, 'guardian'), SEED, exitRoom.id);
  check('floor guardian always offers a pick-1-of-3 (seeded)', s.cards.choice.open && s.cards.choice.source === 'guardian' && s.cards.choice.offers.join() === gExpect.join(), s.cards.choice.offers.join(','));
  const third = s.cards.choice.offers[2];
  const ownedBefore = s.cards.owned.length;
  const cp = await toScreen(400 + 232, 250);
  await page.mouse.move(cp.x, cp.y);
  await sleep(80);
  await page.screenshot({ path: `${OUT}/m2-card-choice-guardian-hover.png` });
  await sleep(350); await page.mouse.click(cp.x, cp.y); await sleep(120);
  const cf = await toScreen(400, 420); await page.mouse.click(cf.x, cf.y);   // 2026-12-25: click selects, [確認選擇] confirms
  await sleep(150);
  s = await S();
  check('mouse click on the 3rd card selects it and [確認選擇] picks it (Scale.FIT coords) without swinging', !s.cards.choice.open && s.cards.owned.some((c) => c.id === third) && s.cards.owned.length >= ownedBefore, `picked ${third}, swings ${s.attack.swings}`);

  // TAB panel
  await page.keyboard.press('Tab');
  await sleep(120);
  const tab = await S();
  await page.screenshot({ path: `${OUT}/m2-tab-panel.png` });
  await page.keyboard.press('Tab');
  await sleep(120);
  const tab2 = await S();
  check('TAB opens the run-cards panel (paused) and TAB closes it', tab.cards.tabOpen && tab.paused && !tab2.cards.tabOpen && !tab2.paused);

  // combat room page drop (seeded) + pickup
  let dropOk = false, dropDetail = 'no combat drop in seeds 1..60';
  for (let sd = 1; sd <= 60 && !dropOk && dropDetail.startsWith('no'); sd++) {
   await load(`seed=${sd}`);
   s = await S();
   for (const r of s.dungeon.rooms.filter((q) => q.type === 'combat')) {
    await H((g, id) => g.gotoRoom(id), r.id);
    await sleep(40);
    await H((g) => g.killAllEnemies());
    await sleep(60);
    const st = await S();
    if (st.cards.drops.length) {
      const d = st.cards.drops[0];
      const n0 = st.cards.owned.reduce((a, c) => a + c.count, 0);
      await H((g, x, y) => g.teleportPlayer(x, y), d.x, d.y);
      await sleep(120);
      // 2026-12-24: card drops open a pickup confirmation; confirm with [撿起]
      const pk = (await S()).cards.pickup;
      if (pk) { const t = pk.rects.find((q) => q.act === 'take'); const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()); await page.mouse.click(b.left + ((t.x + t.w / 2) * b.width) / 800, b.top + ((t.y + t.h / 2) * b.height) / 568); }
      await sleep(120);
      const st2 = await S();
      const n1 = st2.cards.owned.reduce((a, c) => a + c.count, 0);
      dropOk = n1 === n0 + 1 && st2.cards.owned.some((c) => c.id === d.cardId) && st2.cards.drops.length === 0;
      dropDetail = `seed ${sd} room ${r.id} dropped ${d.cardId}`;
      break;
    }
   }
  }
  check('cleared combat room can drop a page card; walking over it asks, and [撿起] takes it', dropOk, dropDetail);

  // treasure ground weapon (rare, seeded): swap on pickup, old one dropped
  let swapOk = false, swapDetail = 'no seed with a treasure weapon in 1..40';
  for (let sd = 1; sd <= 40 && !swapOk; sd++) {
    await load(`seed=${sd}`);
    const st = await S();
    const t = st.dungeon.rooms.find((r) => r.type === 'treasure');
    await H((g, id) => g.gotoRoom(id), t.id);
    await sleep(40);
    const s1 = await S();
    if (!s1.cards.groundWeapons.length) continue;
    const gw = s1.cards.groundWeapons[0];
    await H((g, x, y) => g.teleportPlayer(x, y), gw.x, gw.y);
    await sleep(120);
    const s2 = await S();
    await H((g, x, y) => g.teleportPlayer(x, y - 64), gw.x, gw.y);
    await sleep(80);
    await H((g, x, y) => g.teleportPlayer(x, y), gw.x, gw.y);
    await sleep(120);
    const s3 = await S();
    swapOk = s2.weapon.id === gw.weapon && s2.cards.groundWeapons[0].weapon === 'quill' && s3.weapon.id === 'quill' && s3.cards.groundWeapons[0].weapon === gw.weapon;
    swapDetail = `seed ${sd}: quill -> ${s2.weapon.id} (ground now ${s2.cards.groundWeapons[0].weapon}) -> back ${s3.weapon.id}`;
    if (swapOk) await page.screenshot({ path: `${OUT}/m2-treasure-weapon.png` });
  }
  check('treasure-room weapon: pick up swaps weapons, old one is left on the ground', swapOk, swapDetail);

  // codex persists across reload
  s = await S();
  const known = (await page.evaluate(() => JSON.parse(localStorage.getItem('wanjuan.codex.v1') || '[]')));
  await load('seed=777');
  await page.keyboard.press('KeyC');
  await sleep(150);
  const cx = await S();
  await page.screenshot({ path: `${OUT}/m2-codex.png` });
  check(`codex (圖鑑) persists across reload: ${cx.cards.codex.collected.length}/${cx.cards.codex.total} collected, unknown shown as ？？？`,
    cx.cards.codexOpen && cx.paused && cx.cards.codex.collected.length >= 3 && known.every((id) => cx.cards.codex.collected.includes(id)) && cx.cards.owned.length === 0 &&
    cx.cards.codex.shown.filter((n) => n === '？？？').length === cx.cards.codex.total - cx.cards.codex.collected.length, `known ${known.join(',')}`);
  await page.keyboard.press('Escape');
  await sleep(100);
  check('Esc closes the codex', !(await S()).cards.codexOpen);

  // run resets on death
  await H((g) => { g.giveCard('sharp_edge'); g.giveCard('hard_spine'); });
  s = await S();
  const st0 = s.dungeon.rooms.find((r) => r.type === 'combat');
  await H((g, id) => g.gotoRoom(id), st0.id);
  await H((g) => g.setHp(1));
  await sleep(700);
  await H((g) => { const p = window.__GAME_STATE__.player; g.teleportEnemy(p.x, p.y); });
  await page.waitForFunction(() => window.__GAME_STATE__.player.dead, null, { polling: 'raf', timeout: 3000 }).catch(() => {});
  await sleep(800);   // 2026-12-27: end screens ignore restart input during a 650 ms grace period
  await page.keyboard.press('Enter');
  await sleep(150);
  s = await S();
  check('death resets the run: no cards, start weapon, base HP (codex kept)', s.cards.owned.length === 0 && s.weapon.id === 'quill' && s.player.maxHp === s.tuning.player.maxHp && s.cards.codex.collected.length >= 3, `owned ${s.cards.owned.length}, maxHp ${s.player.maxHp}`);
} catch (err) {
  check('cards playtest ran without exception', false, String(err?.stack ?? err));
} finally {
  await browser.close();
  if (server) await server.close();
}
check('no console errors / page errors (cards)', errors.length === 0, errors.slice(0, 5).join(' | '));
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} card/weapon checks passed. Screenshots in ${OUT}/`);
process.exit(passed === results.length ? 0 : 1);
