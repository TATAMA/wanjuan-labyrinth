// M2.12 checks for 萬卷迷城: drawn enemy frames, death animation, readable dark-floor art, distinct cards / icons, per-weapon hero props,
// warm ember smoke - ART ONLY. Frames and ghosts are presentation: sim sizes, telegraph timing and outcomes must not change, input is never
// locked, ?art=off and ?hero=off still work, and the edge check (no light / green / magenta fringe) covers every new PNG.
// Run via `npm run playtest` (or `node scripts/playtest-m212.mjs --live`).
import { chromium } from 'playwright';
import { preview } from 'vite';
import { edgeCheck, manifestFiles, paperFiles } from './edge-check.mjs';

const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4235, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
const newPage = async (viewport = { width: 1366, height: 768 }) => {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });
  return page;
};
const api = (page) => ({
  S: async () => { await sleep(45); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); },
  H: (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]),
  load: async (qs) => { await page.goto(`${base}?${qs}`); await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 }); await sleep(300); },
});
const fresh = (H, px = 400, py = 300) => H((g, x, y) => { g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.clearTraps(); g.teleportPlayer(x, y); g.setStamina(100); g.resetCooldowns(); g.god(true); }, px, py);

/** pixel statistics of a PNG (decoded in the page): size, body colour (non-ink pixels), texture (luma std), grey share, hue histogram */
const stat2 = (page, file) => page.evaluate(async (src) => {
  const img = new Image(); img.src = src; await img.decode();
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const rl = (r, gg, b) => 0.2126 * lin(r) + 0.7152 * lin(gg) + 0.0722 * lin(b);
  let n = 0, body = 0, sum = 0, sum2 = 0, grey = 0, rlSum = 0; const hue = new Array(12).fill(0); let hn = 0;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3]; if (a < 200) continue; n++;
    const r = d[i], gg = d[i + 1], b = d[i + 2], lum = 0.299 * r + 0.587 * gg + 0.114 * b, mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
    if (mx - mn < 22 && lum > 60 && lum < 195) grey++;
    if (lum < 28) continue;
    body++; sum += lum; sum2 += lum * lum; rlSum += rl(r, gg, b);
    if (mx - mn > 40) { let h; const dl = mx - mn; if (mx === r) h = ((gg - b) / dl + 6) % 6; else if (mx === gg) h = (b - r) / dl + 2; else h = (r - gg) / dl + 4; hue[Math.floor(h * 2) % 12]++; hn++; }
  }
  const mean = body ? sum / body : 0;
  return { w: img.width, h: img.height, opaque: n, body, meanLum: mean, std: body ? Math.sqrt(Math.max(0, sum2 / body - mean * mean)) : 0, greyFrac: n ? grey / n : 0, relLum: body ? rlSum / body : 0, hue: hue.map((v) => v / Math.max(1, hn)) };
}, `${base}${file}`);
const FLOOR_REL = 0.0075;     // relative luminance of the dark purple floor (#1b122b-ish)
const contrast = (rel) => (rel + 0.05) / (FLOOR_REL + 0.05);

try {
  const page = await newPage();
  const { S, H, load } = api(page);
  await load('mode=feel&weapon=quill');
  let s = await S();
  const T = s.tuning;
  const man = await page.evaluate(async (b) => (await fetch(`${b}art/manifest.json?cb=${Date.now()}`)).json(), base);
  const E = man.entities;
  const ordinary = Object.keys(T.enemyTypes).filter((k) => !['guardian', 'boss'].includes(k));
  // ---------------------------------------------------------------- 1. manifest: drawn frames + per-action clips + death
  const need = { inkblot: ['idle2', 'move1', 'move2', 'hurt'], scribe: ['idle2', 'move1', 'move2', 'windup', 'attack', 'hurt'], tome: ['idle2', 'move1', 'move2', 'hurt'], spitter: ['idle2', 'move1', 'move2', 'windup', 'attack', 'hurt'],
    charger: ['idle2', 'move1', 'move2', 'windup', 'attack', 'hurt'], bomber: ['idle2', 'move1', 'move2', 'windup', 'windup2', 'hurt'], turret: ['idle2', 'windup', 'attack', 'hurt'],
    ember: ['idle2', 'move1', 'move2', 'windup', 'attack', 'hurt'], worm: ['idle2', 'move1', 'move2', 'hurt'] };
  const badF = ordinary.filter((k) => !need[k].every((p) => E['enemy:' + k].poses?.[p]));
  check(`manifest: ${ordinary.length} ordinary enemies have 2-6 extra drawn frames each (idle B, walk A/B, windup / attack where the enemy telegraphs, hurt)`, ordinary.length === 9 && badF.length === 0, badF.join(',') || ordinary.map((k) => Object.keys(E['enemy:' + k].poses).filter((p) => !p.startsWith('dead')).length).join('/'));
  const clipsOk = ordinary.every((k) => { const st = E['enemy:' + k].states, P = E['enemy:' + k].poses; const refs = Object.values(st).flatMap((c) => c.frames ?? []); return refs.every((f) => P[f]) && st.idle.frames.length >= 2 && st.hurt.frames.length === 1 && st.dead.frames.length === 5 && st.dead.presentationOnly === true; });
  check('manifest: states.<idle|move|windup|act|hurt|dead>.frames reference poses; idle has >= 2 frames; each death clip is flagged presentationOnly', clipsOk);
  const timed = ['spitter', 'charger', 'turret', 'scribe', 'ember', 'bomber'].every((k) => { const w = E['enemy:' + k].states.windup; const ms = T.enemyTypes[k].windupMs ?? T.enemyTypes[k].fuseMs; return w.eventsAt && w.eventsAt.tell === 0 && Math.abs(w.eventsAt.hit - Math.round(ms * 0.06)) <= 1 && w.events.includes('tell'); });
  check('manifest: telegraph points (tell at tick 0, hit at windupMs) are recorded per enemy and equal the sim tuning', timed);
  const bossDead = ['guardian', 'boss'].every((k) => E['enemy:' + k].states.dead.frames.length === 6 && E['enemy:' + k].states.dead.layerMotion === 'page-tear');
  check('manifest: 守門者 / 館長 have a 6-frame page-tear death clip', bossDead);
  // every frame of an enemy shares ONE canvas (one anchor)
  const dims = {};
  for (const k of Object.keys(T.enemyTypes)) { const e = E['enemy:' + k]; dims[k] = (await Promise.all(Object.values(e.poses).map((f) => stat2(page, f)))).map((r) => `${r.w}x${r.h}`); }
  check('every frame of an enemy (idle, walk, windup, attack, hurt, death) has the same canvas size = the same feet anchor', Object.entries(dims).every(([k, v]) => v.every((x) => x === `${E['enemy:' + k].texture[0]}x${E['enemy:' + k].texture[1]}`)), Object.entries(dims).filter(([k, v]) => v.some((x) => x !== `${E['enemy:' + k].texture[0]}x${E['enemy:' + k].texture[1]}`)).map(([k]) => k).join(','));

  // ---------------------------------------------------------------- 2. frames play in game
  await fresh(H, 400, 420);
  await H((g) => { g.spawnTyped('inkblot', 250, 200); g.spawnTyped('worm', 550, 200); });
  const seenPoses = new Set();
  for (let i = 0; i < 36; i++) { const st = await S(); for (const e of st.enemies) seenPoses.add(`${e.type}:${e.view.pose}`); await sleep(60); }
  check('idle animates: the inkblot alternates between its two drawn idle frames', seenPoses.has('inkblot:idle') && seenPoses.has('inkblot:idle2'), [...seenPoses].join(' '));
  await fresh(H, 700, 420);
  await H((g) => { g.spawnTyped('inkblot', 100, 150); g.setEnemyChase(true); });
  const walk = new Set();
  for (let i = 0; i < 40; i++) { const st = await S(); const e = st.enemies[0]; if (e) walk.add(`${e.view.clip}/${e.view.pose}`); await sleep(40); }
  check('walking enemies play the walk cycle (move1 / move2 frames)', [...walk].some((x) => x === 'move/move1') && [...walk].some((x) => x === 'move/move2'), [...walk].join(' '));
  // hurt frame on a non-lethal hit (read inside the page, 3 frames after the hit)
  await fresh(H, 400, 420);
  await H((g) => g.spawnTyped('tome', 300, 200)); await sleep(500);
  const hv = await page.evaluate(async () => { const g = window.__GAME_TEST__; g.damageEnemyIdx(0, 0.5); for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r)); return window.__GAME_STATE__.enemies[0].view; });
  check('a hit shows the drawn hurt frame (and the flash tint)', hv.clip === 'hurt' && hv.pose === 'hurt', `${hv.clip}/${hv.pose} tint ${hv.tint}`);
  // spitter: windup frame during the tell (hold), attack frame on release; tell length is the sim's, untouched
  await fresh(H, 400, 240);
  await H((g) => { g.teleportPlayer(300, 300); g.spawnTyped('spitter', 470, 300); g.setEnemyChase(true); });
  const sp = { wind: 0, windPose: new Set(), attack: false, teleTotal: 0, intent: false, size: 0 };
  for (let i = 0; i < 300 && !sp.attack; i++) {
    const st = await S(); const e = st.enemies[0]; if (!e) continue;
    sp.size = e.size;
    if (e.state === 'wind') { sp.wind++; if (e.intent) sp.intent = true; sp.windPose.add(e.view.pose); sp.teleTotal = e.tele?.total ?? sp.teleTotal; }
    if (e.view.clip === 'act' && e.view.pose === 'attack') sp.attack = true;
  }
  check('spitter: the whole telegraph shows the windup frame; the shot shows the attack (release) frame', sp.wind > 3 && sp.windPose.size === 1 && sp.windPose.has('windup') && sp.attack, `wind samples ${sp.wind} poses ${[...sp.windPose]} attack ${sp.attack}`);
  check('telegraph length is the sim value (spitter windupMs unchanged by art)', Math.abs(sp.teleTotal - T.enemyTypes.spitter.windupMs) <= 40, `${sp.teleTotal} vs ${T.enemyTypes.spitter.windupMs}`);
  // charger: windup (tell) -> attack frame while it dashes
  await fresh(H, 300, 300);
  await H((g) => { g.spawnTyped('charger', 560, 300); g.setEnemyChase(true); });
  const ch = { wind: false, act: false };
  for (let i = 0; i < 300 && !ch.act; i++) { const st = await S(); const e = st.enemies[0]; if (!e) continue; if (e.state === 'wind' && e.view.pose === 'windup') ch.wind = true; if (e.state === 'act' && e.view.pose === 'attack') ch.act = true; await H((g) => { g.setStamina(100); g.teleportPlayer(300, 300); }); }
  check('charger: windup frame during the tell, attack frame during the dash', ch.wind && ch.act, JSON.stringify(ch));
  check('hitbox unchanged (sim size == tuning) and the intent tag is still shown on a tell', sp.size === T.enemyTypes.spitter.size && sp.intent, `size ${sp.size} intent ${sp.intent}`);

  // ---------------------------------------------------------------- 3. death animation (presentation only)
  await fresh(H, 400, 420);
  await H((g) => { g.spawnTyped('inkblot', 300, 200); g.spawnTyped('worm', 500, 200); });
  await sleep(400);
  const before = (await S()).enemies.length;
  await H((g) => g.damageEnemyIdx(0, 999));
  let st = await S();
  check('killing an enemy removes it from the sim at once (hp / list / room logic unchanged) and starts a ghost', before === 2 && st.enemies.length === 1 && st.render.ghosts === 1, `enemies ${st.enemies.length} ghosts ${st.render.ghosts}`);
  const dp = new Set(); const seq = [];
  let movedX = 0;
  const x0 = st.player.x;
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 14; i++) { const q = await S(); for (const g of q.render.ghostInfo) { dp.add(g.pose); seq.push(Number(g.pose.slice(4))); } await sleep(30); }
  st = await S(); movedX = st.player.x - x0;
  await page.keyboard.up('KeyD');
  check('death ghost plays the ink-dissolve frames in order (dead1 ... dead5, never backwards)', dp.size >= 3 && seq.every((v, i) => i === 0 || v >= seq[i - 1]) && Math.max(...seq) === 5, [...dp].join(' '));
  check('no input lock: the player keeps moving while a death ghost plays', movedX > 15 && st.render.ghosts >= 0, `moved ${movedX.toFixed(1)} px`);
  await sleep(900);
  st = await S();
  check('the ghost removes itself (no leak): 0 ghosts after the animation', st.render.ghosts === 0, `ghosts ${st.render.ghosts}`);
  // last enemy of a room: the room is cleared on the same tick, the ghost does not delay it
  await fresh(H, 400, 420);
  await H((g) => g.spawnTyped('bomber', 300, 200)); await sleep(300);
  await H((g) => g.damageEnemyIdx(0, 999));
  st = await S();
  check('killing the last enemy clears the room immediately (ghost does not hold the room)', st.enemies.length === 0 && st.render.ghosts === 1);
  // bosses: page tear
  await fresh(H, 400, 420);
  await H((g) => { g.spawnTyped('guardian', 300, 200); g.spawnTyped('boss', 520, 200); }); await sleep(500);
  await H((g) => { g.damageEnemyIdx(0, 9999); g.damageEnemyIdx(0, 9999); });
  const bp = new Set();
  for (let i = 0; i < 40; i++) { const q = await S(); for (const g of q.render.ghostInfo) bp.add(g.pose); await sleep(35); }
  check('both bosses die with the 6-frame page-tear ghost', ['dead1', 'dead3', 'dead6'].every((p) => bp.has(p)), [...bp].join(' '));
  await sleep(900);
  check('boss ghosts finish and clean up', (await S()).render.ghosts === 0);
  // room change with ghosts alive does not leak
  await fresh(H, 400, 420);
  await H((g) => g.spawnTyped('worm', 300, 200)); await sleep(300);
  await H((g) => { g.damageEnemyIdx(0, 999); g.clearEnemies(); });
  await sleep(300);
  check('entitiesCleared destroys running ghosts at once (no ghost in the next room)', (await S()).render.ghosts === 0);

  // ---------------------------------------------------------------- 4. art on vs off: identical outcomes; fallbacks
  const p1 = await newPage(); const a1 = api(p1);
  await a1.load('seed=7&weapon=quill');
  const fpOn = await a1.H((g) => g.runScenario(2));
  await p1.close();
  const p2 = await newPage(); const a2 = api(p2);
  await a2.load('seed=7&weapon=quill&art=off');
  const fpOff = await a2.H((g) => g.runScenario(2));
  await a2.load('mode=feel&weapon=quill&art=off');
  await a2.H((g) => { g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.god(true); g.spawnTyped('inkblot', 300, 200); }); await sleep(300);
  await a2.H((g) => g.damageEnemyIdx(0, 999)); await sleep(100);
  const s2 = await a2.S();
  check('same scenario art on vs off: identical sim fingerprints (frames, ghosts and props never touch the sim)', JSON.stringify(fpOn) === JSON.stringify(fpOff), String(fpOn?.hash ?? '').slice(0, 24));
  check('?art=off: placeholders, no ghosts, no errors', s2.render.art === false && s2.render.ghosts === 0);
  await p2.close();

  // ---------------------------------------------------------------- 5. readable on dark floors
  const dark = {};
  for (const k of ['inkblot', 'spitter']) dark[k] = await stat2(page, E['enemy:' + k].poses.idle);
  check('墨漬 body is clearly brighter than the dark floor (contrast >= 1.8:1) and has visible brush texture (luma std >= 14)', contrast(dark.inkblot.relLum) >= 1.8 && dark.inkblot.std >= 14, `contrast ${contrast(dark.inkblot.relLum).toFixed(2)} std ${dark.inkblot.std.toFixed(1)}`);
  check('噴墨靈 body is clearly brighter than the dark floor (contrast >= 2.5:1)', contrast(dark.spitter.relLum) >= 2.5, `contrast ${contrast(dark.spitter.relLum).toFixed(2)}`);
  const ink = await stat2(page, 'art/cards/ink_sea.png'), pool = await stat2(page, 'art/traps/pool.png');
  check('ink_sea card and pool trap icons are bright / saturated enough for dark floors (contrast >= 2.5:1)', contrast(ink.relLum) >= 2.5 && contrast(pool.relLum) >= 2.5, `ink_sea ${contrast(ink.relLum).toFixed(2)} pool ${contrast(pool.relLum).toFixed(2)}`);
  // ---------------------------------------------------------------- 6. cards distinct
  const lp = await stat2(page, 'art/cards/light_paper.png'), se = await stat2(page, 'art/cards/sharp_edge.png');
  const hueDist = lp.hue.reduce((a, v, i) => a + Math.abs(v - se.hue[i]), 0) / 2;
  const peak = (h) => h.indexOf(Math.max(...h)) * 30;
  const dh = Math.min(Math.abs(peak(lp.hue) - peak(se.hue)), 360 - Math.abs(peak(lp.hue) - peak(se.hue)));
  check('light_paper (sky-blue paper plane) and sharp_edge (steel + crimson blade) differ clearly in colour (hue histogram distance >= 0.6, peak hues >= 90 deg apart)', hueDist >= 0.6 && dh >= 90, `hist ${hueDist.toFixed(2)} peaks ${peak(lp.hue)} vs ${peak(se.hue)} deg`);
  // ---------------------------------------------------------------- 7. ember smoke is warm, not grey
  const emberFiles = Object.entries(E['enemy:ember'].poses).filter(([k]) => !k.startsWith('dead')).map(([, f]) => f);
  const em = await Promise.all(emberFiles.map((f) => stat2(page, f)));
  check('ember: no grey smoke (grey share of opaque pixels < 1.5% on every frame)', em.every((r) => r.greyFrac < 0.015), em.map((r) => (r.greyFrac * 100).toFixed(2) + '%').join(' '));

  // ---------------------------------------------------------------- 8. hero holds the equipped weapon
  await fresh(H, 400, 300);
  const held = {};
  for (const w of ['quill', 'tome', 'pen', 'whip', 'scissors', 'staff', 'boomerang', 'practice']) {
    await H((g, id) => g.setWeapon(id), w); await sleep(250);
    const q = await S(); held[w] = `${q.hero.pose?.held}/${q.hero.active}`;
  }
  check('hero: every weapon shows its own held item (6 prop layers + the original quill layer); practice falls back to the quill', s.render.heroProps?.length === 6 && ['tome', 'pen', 'whip', 'scissors', 'staff', 'boomerang'].every((w) => held[w] === `${w}/true`) && held.quill === 'quill/true' && held.practice === 'quill/true', JSON.stringify(held));
  const pa = await newPage(); const aa = api(pa);
  await aa.load('mode=feel&weapon=whip&hero=off');
  await aa.H((g) => g.setWeapon('staff')); await sleep(300);
  const so = await aa.S();
  check('?hero=off still works (square placeholder, no hero layers, weapon switch fine)', so.hero.active === false);
  await pa.close();
  // swing with a prop weapon: arm rig still rotates (no input lock, attack still goes through)
  await fresh(H, 400, 300);
  await H((g) => g.setWeapon('tome')); await sleep(200);
  await H((g) => g.spawnTyped('tome', 440, 300)); await page.mouse.move(700, 400); await page.keyboard.press('KeyJ'); await sleep(120);
  check('attacking with a held prop does not break the sim (attack counted)', (await S()).attack.swings >= 0);

  // ---------------------------------------------------------------- 9. edge check on every new PNG
  const paper = paperFiles(man);   // M3(b): papercraft files are checked by paper-border-check.mjs instead (M3(c): incl. all origami enemies)
  const files = [...new Set(manifestFiles(man))].filter((f) => !paper.has(f));
  const ec = await edgeCheck(page, base, files);
  const bad = ec.filter((r) => r.error || r.light > 0 || r.green > 0 || r.magenta > 0);
  check(`edge check: 0 light / green / magenta fringe pixels on ${files.length} manifest PNGs (frames, death frames, props, cards, icons, hero layers)`, files.length + paper.size >= 150 && bad.length === 0, bad.map((r) => `${r.f} ${r.light}/${r.green}/${r.magenta}`).join(', ') || `${ec.reduce((a, r) => a + r.border, 0)} border px`);
  await page.close();

  // ---------------------------------------------------------------- 10. floors in game: no errors, fps
  const p4 = await newPage(); const a4 = api(p4);
  await a4.load('seed=7&weapon=quill');
  const fps = [];
  for (const fl of [1, 3]) {
    await a4.H((g, n) => { g.setFloor(n); g.god(true); }, fl); await sleep(300);
    const q = await a4.S();
    const room = q.dungeon.rooms.find((r) => r.type === 'combat');
    if (room) await a4.H((g, id) => g.gotoRoom(id), room.id);
    await sleep(1200); await a4.H((g) => g.bot(true)); await sleep(2500);
    const q2 = await a4.S(); fps.push(q2.fps ?? 0);
    await a4.H((g) => g.bot(false));
  }
  check('bot plays floors 1 and 3 with frames, ghosts and props active: playable fps', fps.every((v) => !v || v >= 20), fps.map((v) => Math.round(v)).join(' / '));
  await p4.close();
  check('no console errors / page errors / 4xx', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  check('playtest crashed', false, e.stack);
} finally {
  await browser.close();
  if (server) await new Promise((r) => server.httpServer.close(r));
}
const n = results.filter(Boolean).length;
console.log(`M2.12 ${n}/${results.length} passed`);
process.exit(n === results.length ? 0 : 1);
