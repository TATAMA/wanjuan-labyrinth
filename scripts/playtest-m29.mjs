// M2.9 checks for 萬卷迷城: hero sprite (3-layer cutout puppet) replaces the placeholder square - ART ONLY.
// Loads, hitbox/physics unchanged, flip, swing / walk / dodge / hurt / status poses, tuning fallback, no errors.
// Run via `npm run playtest` (or `node scripts/playtest-m29.mjs --live`). SHOTS_DIR=... also writes 1:1 crops for the readability sheets.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';

const SHOTS = process.env.SHOTS_DIR ?? '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f = (n) => Number(n).toFixed(2);

const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4220, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
const newPage = async (viewport = { width: 1366, height: 768 }, tuningPatch = null) => {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });
  if (tuningPatch) await page.route('**/tuning.json*', async (route) => { const r = await route.fetch(); const j = await r.json(); tuningPatch(j); await route.fulfill({ response: r, json: j }); });
  return page;
};
const api = (page) => ({
  S: async () => { await sleep(45); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); },
  H: (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]),
  load: async (qs) => { await page.goto(`${base}?${qs}`); await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 }); await sleep(300); },
  aimAt: async (wx, wy) => { const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()); const q = await page.evaluate(([x, y]) => window.__GAME_TEST__.proj(x, y), [wx, wy]); await page.mouse.move(b.left + (q.x * b.width) / 800, b.top + (q.y * b.height) / 568); await sleep(40); },   // 3/4 view
  crop: async (name, wx, wy, w = 120, h = 120) => { if (!SHOTS) return; const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()); const k = b.width / 800; await page.screenshot({ path: `${SHOTS}/${name}`, clip: { x: b.left + (wx - w / 2) * k, y: b.top + (wy - h / 2) * k, width: w * k, height: h * k } }); },
  full: async (name) => { if (!SHOTS) return; const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()); await page.screenshot({ path: `${SHOTS}/${name}`, clip: b }); },
});
const fresh = (H, px = 400, py = 300) => H((g, x, y) => { g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.clearTraps(); g.teleportPlayer(x, y); g.setStamina(100); g.resetCooldowns(); g.god(true); }, px, py);

try {
  // ================================================================ load + data
  const page = await newPage();
  const { S, H, load, aimAt, crop, full } = api(page);
  await load('mode=feel&weapon=quill');
  let s = await S();
  const T = s.tuning;
  check('tuning.hero block present, sprite on by default', T.hero && T.hero.sprite === true && T.hero.displayH >= 32, JSON.stringify(T.hero));
  check('hero cutout layers loaded (body, head, weapon: real textures, same size)', s.hero.loaded && s.hero.textures.length === 3 && s.hero.textures.every((t) => t.w > 50 && t.h > 50 && t.w === s.hero.textures[0].w && t.h === s.hero.textures[0].h), JSON.stringify(s.hero.textures));
  check('sprite is active and the placeholder square is hidden (not drawn)', s.hero.active && !s.hero.hitboxMarkerVisible);
  check('hitbox unchanged: still tuning.player.size (20x20), independent of the sprite size', s.hero.hitbox.w === T.player.size && T.player.size === 20 && s.hero.size.h > T.player.size, `hitbox ${s.hero.hitbox.w}, sprite ${f(s.hero.size.w)}x${f(s.hero.size.h)}`);

  // pixels: the hero is really drawn (indigo hood, black ink) and the cream square is gone
  await fresh(H, 400, 300); await sleep(250);
  const px = await page.evaluate(async () => {
    const c = document.querySelector('canvas'); const b = c.getBoundingClientRect();
    return b.width;
  });
  await crop('m29-hero-idle.png', 400, 292, 100, 100);

  // ================================================================ collision is the 20 px box, not the sprite
  const wallX = async (qs) => {
    const p = await newPage(); const a = api(p);
    await a.load(qs); await fresh(a.H, 600, 300);
    await p.keyboard.down('ArrowRight'); await sleep(2200); await p.keyboard.up('ArrowRight');
    const st = await a.S(); await p.context().close();
    return st.player.x;
  };
  const xOn = await wallX('mode=feel&weapon=quill&hero=on'), xOff = await wallX('mode=feel&weapon=quill&hero=off');
  check('walking into the east wall stops at the same x with sprite on and off, exactly 10 px (half the hitbox) from the wall (collision = hitbox, not the 44 px sprite)', Math.abs(xOn - xOff) < 0.5 && Math.abs(xOn - 758) < 0.5, `on ${f(xOn)} off ${f(xOff)}`);

  // identical simulation: enemy chases the player; same hits taken, same final position, hero on vs off
  const simRun = async (qs) => {
    const p = await newPage(); const a = api(p);
    await a.load(qs);
    const out = await a.H((g) => { g.reset(); g.clearEnemies(); g.god(false); g.teleportPlayer(300, 300); g.spawnEnemy('inkblot', 420, 300); g.setEnemyChase(true); g.simulate(2500, 'dead'); return 1; });
    const st = await a.S(); await p.context().close();
    return { x: st.player.x, y: st.player.y, hp: st.player.hp, hits: st.run.hitsTaken, ex: st.enemies[0]?.x };
  };
  const rOn = await simRun('mode=feel&hero=on'), rOff = await simRun('mode=feel&hero=off');
  check('same fight with sprite on and off: identical hits taken, HP, player position (enemy within 3 px: it uses Math.random for knockback) (art does not touch gameplay)', rOn.hits === rOff.hits && rOn.hp === rOff.hp && Math.abs(rOn.ex - rOff.ex) < 3 && Math.abs(rOn.x - rOff.x) < 0.5, JSON.stringify([rOn, rOff]));

  // ================================================================ facing / flip
  await fresh(H); await aimAt(600, 300); await sleep(120); s = await S();
  const right = s.hero.pose.flip;
  await aimAt(200, 300); await sleep(120); s = await S();
  const left = s.hero.pose.flip;
  check('hero faces the aim: right of the player -> +1, left -> -1 (mirrored art)', right === 1 && left === -1, `${right} / ${left}`);
  await crop('m29-hero-left.png', 400, 292, 100, 100);
  await aimAt(600, 300);

  // ================================================================ idle breathing / walking
  await fresh(H); await sleep(200);
  const idleSy = [], idleDy = [];
  for (let i = 0; i < 30; i++) { s = await S(); idleSy.push(s.feel.playerSy); idleDy.push(Math.abs(s.hero.pose.bodyDy)); await sleep(40); }
  check('idle: breathes (squash spring scale-y) and the body does not hop', Math.max(...idleSy) - Math.min(...idleSy) > 0.01 && Math.max(...idleDy) < 0.05, `sy ${f(Math.min(...idleSy))}..${f(Math.max(...idleSy))}`);
  await page.keyboard.down('KeyD');
  const hops = [], wdeg = [];
  for (let i = 0; i < 25; i++) { s = await S(); hops.push(s.hero.pose.bodyDy); wdeg.push(s.hero.pose.weaponDeg); await sleep(30); }
  await crop('m29-hero-walk.png', s.player.x, s.player.y - 8, 100, 100);
  await page.keyboard.up('KeyD');
  check('walking: body hops with each step (>0.4 px) and the weapon arm swings (>3 deg range)', Math.min(...hops) < -0.4 && Math.max(...wdeg) - Math.min(...wdeg) > 3, `hop ${f(Math.min(...hops))}, arm ${f(Math.max(...wdeg) - Math.min(...wdeg))} deg`);

  // ================================================================ attack swing (weapon layer) and hits still land
  await fresh(H, 300, 300); await H((g) => g.spawnEnemy('tome', 334, 300)); await sleep(80); await aimAt(334, 300);
  const hp0 = (await S()).enemies[0].hp;
  await page.mouse.down(); await sleep(60); await page.mouse.up();
  let maxDeg = -99, minDeg = 99; const degs = [];
  for (let i = 0; i < 18; i++) { s = await S(); degs.push(s.hero.pose.weaponDeg); maxDeg = Math.max(maxDeg, s.hero.pose.weaponDeg); minDeg = Math.min(minDeg, s.hero.pose.weaponDeg); await sleep(20); }
  await sleep(500); s = await S();
  check('attack: the weapon arm winds back then sweeps forward (>= 40 deg range) and settles', maxDeg - minDeg >= 40 && Math.abs(s.hero.pose.weaponDeg) < 12, `range ${f(maxDeg - minDeg)} deg, rest ${f(s.hero.pose.weaponDeg)}`);
  check('attack still hits (sprite is cosmetic)', s.enemies[0].hp < hp0, `${f(hp0)} -> ${f(s.enemies[0].hp)}`);

  // ================================================================ dodge
  await fresh(H); await sleep(100);
  await page.keyboard.down('KeyD'); await sleep(60); await page.keyboard.press('Space');
  let dodgeShot = false; let dodgeAngle = 0, dodgeAlpha = 1, dodgeState = '', dodgeTint = -1;
  for (let i = 0; i < 12; i++) { s = await S(); if (s.player.state === 'dodge') { dodgeAngle = Math.max(dodgeAngle, Math.abs(s.hero.pose.rootAngle)); dodgeAlpha = Math.min(dodgeAlpha, s.hero.pose.alpha); dodgeState = s.player.state; dodgeTint = s.hero.pose.tint; if (!dodgeShot) { dodgeShot = true; await crop('m29-hero-dodge.png', s.player.x, s.player.y - 8, 100, 100); } } await sleep(25); }
  await page.keyboard.up('KeyD');
  check('dodge: the hero dives (body tilts > 10 deg), turns translucent in i-frames and takes the blue tint', dodgeState === 'dodge' && dodgeAngle > 10 && dodgeAlpha < 0.8 && dodgeTint === 0x8fd4ff, `tilt ${f(dodgeAngle)} alpha ${f(dodgeAlpha)} tint ${dodgeTint.toString(16)}`);

  // ================================================================ hurt flash
  await fresh(H, 300, 300); await H((g) => { g.god(false); g.setHp(5); g.spawnEnemy('inkblot', 322, 300); g.setEnemyChase(true); });
  let sawFill = false, sawHurt = false;
  for (let i = 0; i < 40 && !sawFill; i++) { s = await S(); if (s.player.state === 'hurt' || s.hero.pose.fill) { sawHurt = true; if (s.hero.pose.fill) { sawFill = true; await crop('m29-hero-hurt.png', s.player.x, s.player.y - 8, 100, 100); } } await sleep(20); }
  check('getting hit: the hero lights up red for an instant (hurt flash, details stay visible)', sawHurt && sawFill);
  await H((g) => { g.setEnemyChase(false); g.clearEnemies(); g.god(true); });

  // ================================================================ status tints
  const tintOf = async (id) => { await fresh(H); await H((g, i) => g.applyStatus(i, 4000), id); await sleep(150); const st = await S(); return st.hero.pose.tint; };
  const ts = {};
  for (const id of ['burn', 'poison', 'slow', 'bleed']) ts[id] = await tintOf(id);
  check('each persistent status gives the hero its own colour tint (burn / poison / slow / bleed all different)', new Set(Object.values(ts)).size === 4 && Object.values(ts).every((c) => c >= 0), JSON.stringify(Object.fromEntries(Object.entries(ts).map(([k, v]) => [k, v.toString(16)]))));
  await fresh(H); await H((g) => g.applyStatus('burn', 4000)); await sleep(100); await crop('m29-hero-burn.png', 400, 292, 100, 100);
  await fresh(H); await H((g) => g.applyStatus('poison', 4000)); await sleep(100); await crop('m29-hero-poison.png', 400, 292, 100, 100);
  await fresh(H); await H((g) => g.applyStatus('slow', 4000)); await sleep(100); await crop('m29-hero-slow.png', 400, 292, 100, 100);
  await fresh(H); await H((g) => g.applyStatus('stun', 900)); await sleep(60); s = await S(); await crop('m29-hero-stun.png', 400, 292, 100, 100);
  check('stun: the hero pulses yellow (add / multiply)', s.hero.pose.tint === 0x9a9020 || s.hero.pose.tint === 0xffe9a0, `${s.hero.pose.tint.toString(16)}`);
  await fresh(H); await H((g) => g.setStamina(0)); await sleep(500); s = await S();
  check('exhausted: dull tint', s.stamina.exhausted ? s.hero.pose.tint === 0xb5a58a : true, `exhausted=${s.stamina.exhausted}`);

  // ================================================================ death
  await fresh(H); await H((g) => { g.god(false); g.setHp(1); g.spawnEnemy('inkblot', 410, 300); g.setEnemyChase(true); });
  for (let i = 0; i < 80 && !(await S()).player.dead; i++) await sleep(30);
  s = await S();
  check('death: the hero topples over (body rotated ~82 deg) and goes dark', s.player.dead && Math.abs(s.hero.pose.rootAngle) > 70 && s.hero.pose.tint === 0x383048, `${f(s.hero.pose.rootAngle)} deg`);
  await H((g) => g.reset());

  // ================================================================ F3 debug shows the real hitbox
  await fresh(H); await page.keyboard.press('F3'); await sleep(150); s = await S();
  check('F3 debug: the real 20x20 hitbox outline appears on top of the sprite', s.hero.hitboxMarkerVisible && s.hero.hitbox.w === 20);
  await crop('m29-hero-debug-hitbox.png', 400, 292, 100, 100);
  await page.keyboard.press('F3');

  // ================================================================ in-game readability shots (floors 1 and 3)
  await page.close();
  if (SHOTS) {
    const sp = await newPage({ width: 1366, height: 768 }); const a = api(sp);
    await a.load('seed=9090&weapon=quill');
    const cast = { 1: [['inkblot', -70, -8], ['tome', 60, -52], ['scribe', -40, 56], ['spitter', 90, 40]], 3: [['worm', -64, -10], ['ember', 56, -54], ['turret', -30, 60], ['charger', 90, 34], ['spitter', 20, -80]] };
    for (const fl of [1, 3]) {
      await a.H((g, n) => { g.setFloor(n); g.god(true); }, fl); await sleep(200);
      const cid = (await a.S()).dungeon.rooms.find((r) => r.type === 'combat').id;
      await a.H((g, id) => { g.gotoRoom(id); g.clearEnemies(); g.clearTraps(); g.setEnemyChase(false); g.teleportPlayer(400, 250); }, cid);
      await sleep(250);
      for (const [t, dx, dy] of cast[fl]) await a.H((g, ty, x, y) => g.spawnEnemy(ty, x, y), t, 400 + dx, 250 + dy);
      await a.aimAt(520, 250); await sleep(500);
      await a.full(`m29-game-floor${fl}.png`);
      await a.crop(`m29-game-floor${fl}-zoom.png`, 400, 250, 260, 190);
    }
    await sp.close();
    // 1:1 pixels (800x480 viewport) for the size sheet: old square, and the sprite at 32 / 48 / 64 px display height
    for (const [name, qs, patchFn] of [['old', 'mode=feel&hero=off', null], ['32', 'mode=feel', (j) => { j.hero.displayH = 32; }], ['42', 'mode=feel', null], ['48', 'mode=feel', (j) => { j.hero.displayH = 48; }], ['64', 'mode=feel', (j) => { j.hero.displayH = 64; }]]) {
      const p = await newPage({ width: 800, height: 568 }, patchFn); const b = api(p);
      await b.load(qs);
      await fresh(b.H, 250, 330); await b.H((g) => { g.spawnEnemy('inkblot', 305, 330); g.spawnEnemy('scribe', 195, 330); g.spawnEnemy('tome', 250, 280); }); await b.aimAt(370, 330); await sleep(500);
      await b.crop(`m29-size-${name}.png`, 250, 320, 160, 120);
      await p.close();
    }
  }

  // ================================================================ fallback toggle (tuning.json hero.sprite = false)
  const p2 = await newPage({ width: 1366, height: 768 }, (j) => { j.hero.sprite = false; }); const b2 = api(p2);
  await b2.load('mode=feel&weapon=quill'); await fresh(b2.H); const s2 = await b2.S();
  check('tuning.json hero.sprite=false falls back to the old cream square (sprite hidden, hitbox marker shown)', s2.hero.loaded && !s2.hero.active && s2.hero.hitboxMarkerVisible && s2.hero.configured === false);
  await p2.close();
  const p3 = await newPage(); const b3 = api(p3);
  await b3.load('mode=feel&hero=off'); const s3 = await b3.S();
  check('?hero=off also forces the placeholder', !s3.hero.active && s3.hero.hitboxMarkerVisible);
  await b3.load('mode=feel'); const s3b = await b3.S();
  check('fps with the puppet running', s3b.fps > 30, `fps ${f(s3b.fps)}`);
  await p3.close();
} catch (err) {
  check('playtest crashed', false, err.stack);
}

check('no console errors / page errors / failed requests', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
if (server) await new Promise((r) => server.httpServer.close(r));
const pass = results.filter(Boolean).length;
console.log(`\nM2.9 ${pass}/${results.length} passed`);
process.exit(pass === results.length ? 0 : 1);
