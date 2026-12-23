// M3 2026-12-24: true 3/4 view (floor, walls, characters, pointer inverse), start room 3 random weapons, soft 巨型書 swing.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { readFileSync, readdirSync } from 'node:fs';

const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4259, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
try {
  for (const dir of ['src/sim', 'src/dungeon']) {
    const bad = readdirSync(new URL(`../${dir}/`, import.meta.url)).filter((f) => f.endsWith('.ts') && /from 'phaser'/.test(readFileSync(new URL(`../${dir}/${f}`, import.meta.url), 'utf8')));
    check(`${dir} stays Phaser-free`, bad.length === 0, bad.join(','));
  }
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  const S = async () => { await sleep(40); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); };
  const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
  const open = async (qs) => { await page.goto(`${base}?${qs}`); await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 }); await sleep(300); };
  const box = () => page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON());
  const moveSim = async (x, y) => { const b = await box(); const q = await page.evaluate(([a, c]) => window.__GAME_TEST__.proj(a, c), [x, y]); await page.mouse.move(b.left + q.x * b.width / 800, b.top + q.y * b.height / 568); await sleep(60); };

  // ---------------- 1. true 3/4 projection
  await open('seed=3');
  let s = await S();
  const v = s.view;
  check('3/4 view active: floor vertically foreshortened (ky < 1) and trapezoid (back narrower than front)', v && v.ky < 1 && v.sBack < v.sFront, JSON.stringify(v && { ky: v.ky, sBack: v.sBack, sFront: v.sFront, top: v.top, bottom: v.bottom }));
  check('3/4 view: tall back wall band above the floor (top > 0) and room fits the 480px room viewport', v.top >= 40 && v.bottom <= 480, `top ${v.top}, bottom ${v.bottom.toFixed(1)}`);
  const rt = await page.evaluate(() => {
    const T = window.__GAME_TEST__; let worst = 0;
    for (let x = 0; x <= 800; x += 40) for (let y = 0; y <= 480; y += 30) { const p = T.proj(x, y), u = T.unproj(p.x, p.y); worst = Math.max(worst, Math.hypot(u.x - x, u.y - y)); }
    const backW = T.proj(800, 0).x - T.proj(0, 0).x, frontW = T.proj(800, 480).x - T.proj(0, 480).x;
    const up = T.proj(400, 300).y - T.proj(400, 200).y;
    return { worst, backW, frontW, up };
  });
  check('projection inverse is exact (proj -> unproj round trip over the room)', rt.worst < 1e-6, `worst ${rt.worst}`);
  check('floor is a trapezoid: back edge narrower than front edge', rt.backW < rt.frontW - 20, `back ${rt.backW.toFixed(1)} vs front ${rt.frontW.toFixed(1)}`);
  check('vertical movement is foreshortened on screen (100 sim px up -> < 100 screen px)', rt.up < 95 && rt.up > 60, `${rt.up.toFixed(1)} px`);
  const ps = v.playerScreen, pp = await page.evaluate(([x, y]) => window.__GAME_TEST__.proj(x, y), [s.player.x, s.player.y]);
  check('player stands on the projected floor (published screen position = proj(sim position))', Math.hypot(ps.x - pp.x, ps.y - pp.y) < 0.01 && Math.abs(ps.y - s.player.y) > 1, JSON.stringify({ sim: [s.player.x, s.player.y], screen: ps }));
  // pointer inverse aiming at several room positions
  let aimWorst = 0; const aimDetail = [];
  for (const [tx, ty] of [[150, 120], [650, 140], [200, 400], [620, 380], [400, 420]]) {
    await moveSim(tx, ty);
    const a = (await S()).aim, ang = Math.atan2(a.cursorWorld.y - s.player.y, a.cursorWorld.x - s.player.x), want = Math.atan2(ty - s.player.y, tx - s.player.x);
    let d = Math.abs(ang - want); d = Math.min(d, Math.PI * 2 - d);
    aimWorst = Math.max(aimWorst, d); aimDetail.push(`(${tx},${ty}) ${(d * 180 / Math.PI).toFixed(2)}°`);
  }
  check('mouse aiming: pointer on a projected room point aims exactly at that sim point', aimWorst < 0.02, aimDetail.join(', '));
  // vertical walking moves the character along the tilted plane
  const before = (await S());
  await page.keyboard.down('KeyW'); await sleep(350); await page.keyboard.up('KeyW'); await sleep(80);
  const after = await S();
  const dSim = before.player.y - after.player.y, dScr = before.view.playerScreen.y - after.view.playerScreen.y;
  check('walking up: screen travel = sim travel × ky (movement follows the tilted ground)', dSim > 20 && Math.abs(dScr - dSim * v.ky) < 1.5, `sim ${dSim.toFixed(1)}, screen ${dScr.toFixed(1)}`);

  // ---------------- 2. start room 3 random weapons
  const sets = {};
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
    await open(`seed=${seed}`);
    sets[seed] = (await S()).cards.pedestals;
  }
  const all3 = Object.values(sets).every((p) => p.length === 3 && new Set(p.map((q) => q.weapon)).size === 3);
  check('start room shows exactly 3 distinct weapon pedestals for every seed', all3, JSON.stringify(Object.values(sets).map((p) => p.map((q) => q.weapon).join('/'))));
  const combos = new Set(Object.values(sets).map((p) => p.map((q) => q.weapon).sort().join('/')));
  check('different seeds pick different weapon combinations', combos.size >= 4, `${combos.size} distinct combos`);
  await open('seed=5'); const again = (await S()).cards.pedestals.map((q) => q.weapon).join('/');
  check('same seed gives the same 3 weapons (deterministic)', again === sets[5].map((q) => q.weapon).join('/'), again);
  const xs = sets[5].map((q) => q.x), gaps = xs.slice(1).map((x, i) => x - xs[i]);
  check('the 3 pedestals are evenly spaced in one row', gaps.length === 2 && Math.abs(gaps[0] - gaps[1]) < 1 && sets[5].every((q) => q.y === sets[5][0].y), JSON.stringify(sets[5]));
  let forcedOk = true; const forcedDetail = [];
  for (const w of ['tome', 'whip', 'boomerang', 'staff']) { await open(`seed=2&weapon=${w}`); const st = await S(); const ws = st.cards.pedestals.map((q) => q.weapon); forcedDetail.push(`${w}:${ws.join('/')}`); if (st.weapon.id !== w && !ws.includes(w)) forcedOk = false; if (ws.length !== 3) forcedOk = false; }
  check('?weapon=X still starts with X (and X is among the 3 pedestals)', forcedOk, forcedDetail.join('  '));

  // ---------------- 3. soft 巨型書 swing
  await open('mode=feel&weapon=tome');
  await H((g) => { g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.teleportPlayer(400, 260); g.spawnEnemy('tome', 470, 260, 0); });
  await sleep(600);
  const hp0 = (await S()).enemies[0]?.hp;
  await moveSim(650, 260);
  await page.mouse.down(); await sleep(25); await page.mouse.up();
  let tf = null;
  for (let i = 0; i < 8; i++) { await sleep(30); const t = (await S()).view.tome; if (t.frames > 0) tf = t; }
  await sleep(300);
  const hp1 = (await S()).enemies[0]?.hp;
  check('巨型書 swing draws the soft sweep', !!tf && tf.frames > 0, JSON.stringify(tf));
  check('巨型書 sweep peak fill alpha <= 0.35 and no white fills', !!tf && tf.peakFill <= 0.35 && tf.whiteFills === 0, JSON.stringify(tf));
  check('巨型書 still deals its damage', hp0 != null && hp1 != null && hp1 < hp0, `hp ${hp0} -> ${hp1}`);
  check('0 console / page errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close(); await server?.close();
}
const pass = results.filter(Boolean).length;
console.log(`\n${pass}/${results.length} m3g checks passed`);
process.exit(pass === results.length ? 0 : 1);
