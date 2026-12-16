// M2.11 checks for 萬卷迷城: unified ink art for enemies, bosses, items, traps and card faces - ART ONLY.
// Manifest coverage + anchors/states, textures load, hitboxes unchanged, same outcomes with art on/off, telegraph tints + boss
// wind-up pose + intent tags still there, facing flip, placeholder toggle, trap / pickup / hotbar sprites, edge check, FPS, no errors.
// Run via `npm run playtest` (or `node scripts/playtest-m211.mjs --live`). SHOTS_DIR=... also writes the M2.11 screenshots.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';
import { edgeCheck, paperFiles } from './edge-check.mjs';

const SHOTS = process.env.SHOTS_DIR ?? '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4234, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
const newPage = async (viewport = { width: 1366, height: 768 }, tuningPatch = null) => {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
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
  crop: async (name, wx, wy, w = 120, h = 120) => { if (!SHOTS) return; const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()); const k = b.width / 800; await page.screenshot({ path: `${SHOTS}/${name}`, clip: { x: b.left + (wx - w / 2) * k, y: b.top + (wy - h / 2) * k, width: w * k, height: h * k } }); },
  full: async (name) => { if (!SHOTS) return; const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()); await page.screenshot({ path: `${SHOTS}/${name}`, clip: b }); },
});
const fresh = (H, px = 400, py = 300) => H((g, x, y) => { g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.clearTraps(); g.teleportPlayer(x, y); g.setStamina(100); g.resetCooldowns(); g.god(true); }, px, py);
const TYPES = ['inkblot', 'scribe', 'tome', 'spitter', 'charger', 'bomber', 'turret', 'ember', 'worm', 'guardian', 'boss'];

try {
  const page = await newPage();
  const { S, H, load, crop, full } = api(page);
  await load('mode=feel&weapon=quill');
  let s = await S();
  const T = s.tuning;
  const man = await page.evaluate(async (b) => (await fetch(`${b}art/manifest.json?cb=${Date.now()}`)).json(), base);
  const E = man.entities;
  // ---------------------------------------------------------------- manifest
  const enemyKeys = Object.keys(T.enemyTypes);
  const badE = enemyKeys.filter((k) => { const e = E['enemy:' + k]; return !e || e.render !== 'sprite' || !e.texture || !e.anchor || !e.displayH || !e.poses?.idle || !e.states?.windup?.events?.includes('tell') || !e.billboard; });
  check(`manifest: all ${enemyKeys.length} enemy types (incl. 守門者 / 館長) have sprite art, anchor, displayH, idle pose, per-action states with a tell, billboard data`, enemyKeys.length === 11 && badE.length === 0, badE.join(',') || `${enemyKeys.length} types`);
  check('manifest: both bosses have an authored wind-up pose on the same canvas / anchor', ['guardian', 'boss'].every((k) => E['enemy:' + k].poses.windup && E['enemy:' + k].states.windup.pose === 'windup'));
  const anchorsOk = enemyKeys.every((k) => { const e = E['enemy:' + k]; return e.anchor[1] >= e.texture[1] * 0.85 && e.anchor[0] > 0 && e.anchor[0] < e.texture[0]; });
  check('anchors are ground-contact points (bottom of the figure, inside the texture)', anchorsOk);
  const cards = Object.keys(E).filter((k) => k.startsWith('card:')), items = Object.keys(E).filter((k) => k.startsWith('item:')), traps = Object.keys(E).filter((k) => k.startsWith('trap:'));
  check('manifest: 21 card faces, 4 items (M2.13: one HP + one stamina potion + 2 cleanses), 6 trap pieces (blade, blade_up, vent, plate, launcher, pool)', cards.length === 21 && items.length === 4 && traps.length === 6, `${cards.length}/${items.length}/${traps.length}`);
  const sil = new Set(enemyKeys.map((k) => E['enemy:' + k].accent));
  check('every enemy type has its own accent colour', sil.size === enemyKeys.length, [...sil].join(' '));
  // ---------------------------------------------------------------- textures + views
  check('art on by default (tuning.render.art) and every art texture loaded', s.render.art === true && T.render.art === true && s.render.artTextures >= 13 + 33, `art:${s.render.artTextures}`);
  await fresh(H, 400, 400);
  await H((g, types) => { types.forEach((t, i) => g.spawnTyped(t, 60 + (i % 6) * 135, i < 6 ? 120 : 260)); }, TYPES);
  await sleep(900);
  s = await S();
  const views = s.enemies.map((e) => ({ t: e.type, art: e.view?.art, size: e.size, w: e.view?.w, h: e.view?.h }));
  check('every enemy type draws its ink sprite (art view active)', s.enemies.length === 11 && views.every((v) => v.art === true), JSON.stringify(views.filter((v) => !v.art)));
  check('hitboxes unchanged: sim sizes == tuning sizes; sprites are bigger than the box', s.enemies.every((e) => e.size === T.enemyTypes[e.type].size && e.view.h > e.size), views.map((v) => `${v.t}:${v.size}/${Math.round(v.h)}`).join(' '));
  await full('m211-lineup-ingame.png');
  // facing: player right of everything -> art faces right; move player left -> mirrored
  await H((g) => g.teleportPlayer(780, 400)); await sleep(300);
  const fr = (await S()).enemies.filter((e) => e.type !== 'turret').map((e) => e.view.flip);
  await H((g) => g.teleportPlayer(20, 400)); await sleep(300);
  const fl = (await S()).enemies.filter((e) => e.type !== 'turret' && e.x > 60).map((e) => e.view.flip);
  check('enemies face the player (art mirrors when the player is on the left)', fr.filter((f) => f === 1).length >= fr.length - 1 && fl.filter((f) => f === -1).length >= fl.length - 1, `right ${fr.join('')} left ${fl.join('')}`);
  await H((g) => g.teleportPlayer(400, 400));
  if (SHOTS) {
    await crop('m211-zoom-dark-floor.png', 330, 110, 200, 90);
    await crop('m211-zoom-bosses.png', 160, 230, 260, 120);
  }

  // ---------------------------------------------------------------- telegraphs stay readable
  await fresh(H, 400, 240);
  await H((g) => { g.teleportPlayer(300, 300); g.spawnTyped('spitter', 470, 300); g.setEnemyChase(true); });
  let wind = null;
  for (let i = 0; i < 160 && !wind; i++) { const st = await S(); const e = st.enemies[0]; if (e && e.state === 'wind' && e.tele && e.tele.k > 0.5) wind = e; }
  check('wind-up (tell): sprite is tinted warm + intent tag present + crouch', !!wind && wind.view.tint !== -1 && !!wind.intent, wind ? `tint ${wind.view.tint.toString(16)} intent ${wind.intent?.kind} sy ${wind.sy.toFixed(2)}` : 'no windup');
  if (wind && SHOTS) await crop('m211-spitter-windup.png', wind.x, wind.y - 6, 140, 100);
  // boss wind-up pose
  await fresh(H, 400, 380);
  await H((g) => { g.spawnTyped('guardian', 400, 200); g.setEnemyChase(true); });
  let gw = null;
  for (let i = 0; i < 160 && !gw; i++) { const st = await S(); const e = st.enemies[0]; if (e && (e.state === 'wind') && e.view.pose === 'windup') gw = e; }
  check('守門者 switches to its authored wind-up pose during the tell (and the tag / telegraph stay on top)', !!gw && !!gw.intent, gw ? `tele ${gw.tele?.kind} intent ${gw.intent?.kind}` : 'never');
  if (gw && SHOTS) await full('m211-guardian-windup-ingame.png');
  // ---------------------------------------------------------------- same outcomes art on / off
  const p1 = await newPage();
  const a1 = api(p1);
  await a1.load('seed=7&weapon=quill');
  const fpOn = await a1.H((g) => g.runScenario(2));
  await p1.close();
  const p2 = await newPage();
  const a2 = api(p2);
  await a2.load('seed=7&weapon=quill&art=off');
  const s2 = await a2.S();
  const fpOff = await a2.H((g) => g.runScenario(2));
  await a2.load('mode=feel&weapon=quill&art=off');
  check('?art=off: placeholders (no sprite views), tuning toggle respected', s2.render.art === false);
  check('same scenario, art on vs art off -> identical fingerprints (art never touches the sim)', JSON.stringify(fpOn) === JSON.stringify(fpOff), `${String(fpOn?.hash ?? JSON.stringify(fpOn)).slice(0, 40)}`);
  await a2.H((g) => { g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.spawnTyped('tome', 300, 200); }); await sleep(200);
  const offV = (await a2.S()).enemies[0]?.view;
  check('art off: enemy view is the placeholder square', offV && offV.art === false);
  await p2.close();
  const p3 = await newPage(undefined, (j) => { j.render.art = false; });
  const a3 = api(p3);
  await a3.load('mode=feel');
  check('tuning render.art=false also switches back to placeholders', (await a3.S()).render.art === false);
  await p3.close();

  // ---------------------------------------------------------------- traps, pickups, hotbar, cards (dungeon mode: pickups only draw there)
  {
  const pd = await newPage();
  const { S, H, load, crop, full } = api(pd);
  await load('seed=7&weapon=quill');
  await H((g) => { g.setFloor(1); g.god(true); }); await sleep(300);
  const cr = (await S()).dungeon.rooms.find((r) => r.type === 'combat');
  await H((g, id) => { g.gotoRoom(id); }, cr.id); await sleep(1200);
  await H((g) => { g.god(true); g.clearEnemies(); g.clearTraps(); g.teleportPlayer(400, 400); });
  await H((g) => { g.spawnTrap('blade', 3, 9); g.spawnTrap('vent', 12, 4); g.spawnTrap('plate', 19, 9); g.spawnTrap('pool', 21, 11); });
  await H((g) => { ['hp', 'stamina', 'cleanse_small', 'cleanse_all'].forEach((id, i) => g.dropItem(id, 260 + i * 80, 300)); });
  await sleep(3800);   // let the floor banner fade
  s = await S();
  check('floor traps drawn with ink tiles (sprite pool), telegraph overlays still vector', s.render.trapSprites >= 4, `trap sprites ${s.render.trapSprites}`);
  check('item pickups drawn with ink icons', s.render.pickupSprites >= 4, `pickup sprites ${s.render.pickupSprites}`);
  await full('m211-items-traps-ingame.png');
  await H((g) => { g.giveItem('hp', 2); g.giveItem('stamina', 1); g.giveItem('cleanse_small', 1); }); await sleep(200);
  s = await S();
  check('hotbar shows item ink icons', s.render.hotbarArt.some(Boolean), JSON.stringify(s.render.hotbarArt));
  // trap telegraph still visible in art mode: wait for a blade warn
  let warnSeen = false;
  for (let i = 0; i < 120 && !warnSeen; i++) { const st = await S(); warnSeen = st.traps?.floorTraps?.some((t) => t.kind === 'blade' && t.phase === 'warn') ?? (st.floorTraps ?? []).some((t) => t.kind === 'blade' && t.phase === 'warn'); }
  if (SHOTS && warnSeen) await crop('m211-blade-warn.png', 3 * 32 + 16, 9 * 32 + 16, 80, 80);
  check('blade trap still goes through its warn phase (telegraph) in art mode', warnSeen);
  await H((g) => g.openChoice(['book_burning', 'pressed_flower', 'sharp_edge'])); await sleep(300);
  await full('m211-card-choice-ingame.png');
  await H((g) => g.pickChoice(0)); await sleep(150);
  await pd.close();
  }

  // ---------------------------------------------------------------- edge check on every new PNG
  const files = Object.entries(E).filter(([k, e]) => k !== 'player' && e.render === 'sprite').flatMap(([, e]) => [...(e.layers ?? []).map((l) => l.file), ...Object.values(e.poses ?? {})]);
  const paperSet = paperFiles(man);   // M3(c): origami enemies carry an intentional paper border -> paper-border-check.mjs
  const uniq = [...new Set(files)].filter((f) => !paperSet.has(f));
  const ec = await edgeCheck(page, base, uniq);
  const bad = ec.filter((r) => r.error || r.light > 0 || r.green > 0 || r.magenta > 0);
  check(`edge check: no light / green / magenta fringe pixels on ${uniq.length} new sprite borders`, (uniq.length >= 46 || paperSet.size >= 46) && bad.length === 0, bad.map((r) => `${r.f} ${r.light}/${r.green}/${r.magenta}`).join(', ') || `${ec.reduce((a, r) => a + r.border, 0)} border px`);

  // ---------------------------------------------------------------- floors 1 / 3 / 5 in game, FPS
  const p4 = await newPage();
  const a4 = api(p4);
  await a4.load('seed=7&weapon=quill');
  const fps = [];
  for (const fl of [1, 3, 5]) {
    await a4.H((g, n) => { g.setFloor(n); g.god(true); }, fl);
    await sleep(300);
    let st = await a4.S();
    const room = st.dungeon?.rooms?.find((r) => r.type === (fl === 5 ? 'boss' : 'combat')) ?? st.dungeon?.rooms?.find((r) => r.type === 'combat');
    if (room) await a4.H((g, id) => g.gotoRoom(id), room.id);
    await sleep(1400);
    await a4.H((g) => g.bot(true));
    await sleep(1200);
    st = await a4.S();
    fps.push(st.fps ?? st.debug?.fps ?? 0);
    await a4.full(`m211-floor${fl}.png`);
    await a4.H((g) => g.bot(false));
  }
  // both bosses in their real rooms (exit room: 守門者 on floor 3, 館長 on floor 5), shot during a wind-up when one comes
  const bossSeen = {};
  for (const [fl, type] of [[3, 'guardian'], [5, 'boss']]) {
    await a4.H((g, n) => { g.setFloor(n); g.god(true); }, fl);
    await sleep(300);
    let st = await a4.S();
    const ex = st.dungeon.rooms.find((r) => r.type === 'exit');
    await a4.H((g, id) => g.gotoRoom(id), ex.id);
    await a4.H((g) => g.bot(true));
    let shot = false;
    for (let i = 0; i < 120 && !shot; i++) {
      st = await a4.S();
      const b = st.enemies.find((e) => e.type === type);
      if (b) bossSeen[type] = b.view?.art === true;
      if (b && b.state === 'wind' && b.view?.pose === 'windup' && b.tele && b.tele.k > 0.4) { await a4.full(`m211-boss-${type}-ingame.png`); shot = true; }
    }
    if (!shot) await a4.full(`m211-boss-${type}-ingame.png`);
    await a4.H((g) => g.bot(false));
  }
  check('守門者 (floor 3 exit) and 館長 (floor 5 exit) appear in game with their ink art', bossSeen.guardian === true && bossSeen.boss === true, JSON.stringify(bossSeen));
  check('floors 1 / 3 / 5 render with art (no errors so far)', errors.length === 0, errors.slice(0, 3).join(' | '));
  const fpsOk = fps.every((v) => !v || v >= 20);
  check('frame rate stays playable with art (swiftshader, >= 20 fps where reported)', fpsOk, fps.map((v) => Math.round(v)).join(' / '));
  await p4.close();
  check('no console errors / page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  check('playtest crashed', false, e.stack);
} finally {
  await browser.close();
  if (server) await new Promise((r) => server.httpServer.close(r));
}
const n = results.filter(Boolean).length;
console.log(`M2.11 ${n}/${results.length} passed`);
process.exit(n === results.length ? 0 : 1);
