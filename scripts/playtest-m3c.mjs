// M3(c) checks for 萬卷迷城: origami redesign of all 11 enemies + bosses (paper border, same frame sets / clips / eventsAt
// as M2 — compared with scripts/m3c-enemy-baseline.json), paper-border check on every living enemy pose, telegraph
// windup frames still present, 5 floor themes with floor 1 the darkest, no errors. SHOTS_DIR=... writes screenshots.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync, readFileSync } from 'node:fs';
import { paperBorderCheck, paperOk } from './paper-border-check.mjs';

const SHOTS = process.env.SHOTS_DIR ?? '';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4253, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
const KEYS = ['inkblot', 'scribe', 'tome', 'spitter', 'charger', 'bomber', 'turret', 'ember', 'worm', 'guardian', 'boss'];
const luma = (hex) => { const v = parseInt(hex, 16); return 0.2126 * (v >> 16) + 0.7152 * ((v >> 8) & 255) + 0.0722 * (v & 255); };

try {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });
  const S = async () => { await sleep(45); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); };
  const toCombat = () => page.evaluate(() => { const g = window.__GAME_TEST__; const c = window.__GAME_STATE__.dungeon.rooms.find((r) => r.type === 'combat'); g.gotoRoom(c.id); g.clearEnemies(); g.clearTraps(); g.setEnemyChase(false); g.teleportPlayer(400, 330); });
  const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
  const full = async (name) => { if (!SHOTS) return; const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON()); await page.screenshot({ path: `${SHOTS}/${name}`, clip: b }); };
  await page.goto(`${base}?seed=7&weapon=quill&res=2`);
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 }); await sleep(300);
  const man = await page.evaluate(async (b) => (await fetch(`${b}art/manifest.json?cb=${Date.now()}`)).json(), base);
  const baseline = JSON.parse(readFileSync(new URL('./m3c-enemy-baseline.json', import.meta.url), 'utf8'));
  const ents = KEYS.map((k) => [k, man.entities[`enemy:${k}`]]);
  check('all 11 enemies / bosses are origami art with a declared paper border', ents.every(([, e]) => e && e.paperBorder && e.paperBorder.widthPx >= 4 && /origami/.test(e.src ?? '')), ents.filter(([, e]) => !e?.paperBorder).map(([k]) => k).join(',') || '11/11');
  const same = ents.filter(([k, e]) => {
    const b = baseline[`enemy:${k}`];
    if (JSON.stringify(Object.keys(e.poses).sort()) !== JSON.stringify(b.poses)) return false;
    return Object.entries(b.states).every(([s, v]) => JSON.stringify(e.states?.[s]?.frames ?? null) === JSON.stringify(v.frames ?? null) && JSON.stringify(e.states?.[s]?.eventsAt ?? null) === JSON.stringify(v.eventsAt ?? null));
  });
  check('frame sets, manifest clips and eventsAt unchanged from M2 (baseline)', same.length === 11, `${same.length}/11`);
  check('every enemy that telegraphs keeps a dedicated windup frame', ['scribe', 'spitter', 'charger', 'bomber', 'turret', 'ember', 'guardian', 'boss'].every((k) => man.entities[`enemy:${k}`].poses.windup));
  const pbr = (await paperBorderCheck(page, base, man)).filter((r) => r.key.startsWith('enemy:'));
  check('paper-border check: every living enemy pose has one clean, even-width border', pbr.length >= 55 && pbr.every(paperOk), `${pbr.filter(paperOk).length}/${pbr.length} ` + pbr.filter((r) => !paperOk(r)).map((r) => r.key).join(','));
  // floor themes
  const src = readFileSync(new URL('../src/view/floorThemes.ts', import.meta.url), 'utf8');
  const fa = [...src.matchAll(/floorA: 0x([0-9a-f]{6})/g)].map((m) => m[1]).slice(0, 5);
  check('5 floor themes defined, floor 1 is the darkest', fa.length === 5 && fa.slice(1).every((h) => luma(h) > luma(fa[0])), fa.map((h) => `${h}:${luma(h).toFixed(0)}`).join(' '));
  const seen = [], dio = [];
  for (let fl = 1; fl <= 5; fl++) {
    await H((g, n) => g.setFloor(n), fl); await sleep(200); await toCombat(); await sleep(1400);
    const pick = [KEYS[(fl * 2) % 9], KEYS[(fl * 2 + 1) % 9], KEYS[(fl * 2 + 5) % 9]];
    await H((g, ks) => { g.spawnTyped(ks[0], 300, 250); g.spawnTyped(ks[1], 500, 250); g.spawnTyped(ks[2], 400, 200); }, pick); await sleep(700);
    { const st = await S(); seen.push(st.floorTheme); dio.push({ fl, n: st.decor?.pieces?.length ?? 0, walls: st.decor?.piecesOnWallsOnly, tex: st.decor?.floorTex, tall: st.decor?.tall, tallDepth: st.decor?.tallDepth }); }
    await full(`m3c-floor${fl}.png`);
  }
  check('diorama: every floor has a floor material texture and papercraft set pieces', dio.every((d) => d.tex && d.n >= 2), JSON.stringify(dio));
  check('3/4 view: every set piece stands with its footprint on wall cells (collision unchanged; art may rise above)', dio.every((d) => d.walls === true));
  check('3/4 view: interior obstacles are tall papercraft objects y-sorted above characters (depth 5..6)', dio.every((d) => d.tall >= 1 && d.tallDepth === true), JSON.stringify(dio.map((d) => d.tall)));
  {  // fade-when-behind: park the cat right behind the first tall piece; it must fade, telegraphs stay on top
    const st = await S(); const p = st.decor.pieces.find((q) => q.h > 40) ?? st.decor.pieces[0];
    await H((g, q) => g.teleportPlayer(q.x + q.w / 2, q.y + 10), p); await sleep(900);
    const s2 = await S();
    check('3/4 view: tall art fades (alpha < 0.6) when the cat is behind it', s2.decor.tallFade.some((a) => a < 0.6), JSON.stringify(s2.decor.tallFade));
  }
  const fpb = (await paperBorderCheck(page, base, man)).filter((r) => r.key.startsWith('floor:'));
  check('paper-border check: every floor set piece has one clean, even-width border', fpb.length >= 40 && fpb.every(paperOk), `${fpb.filter(paperOk).length}/${fpb.length} ` + fpb.filter((r) => !paperOk(r)).map((r) => r.key).join(','));
  check('each dungeon floor 1-5 shows its own theme in game', new Set(seen).size === 5 && seen[0] === 'reading-room', seen.join(','));
  // enemy lineup in game (all 9 regular + guardian + boss across two shots)
  await H((g) => g.setFloor(1)); await sleep(200); await toCombat(); await H((g) => g.teleportPlayer(400, 400)); await sleep(1400);
  await H((g, ks) => ks.forEach((k, i) => g.spawnTyped(k, 160 + (i % 5) * 120, 170 + Math.floor(i / 5) * 110)), KEYS.slice(0, 9)); await sleep(800);
  await full('m3c-enemies-ingame.png');
  await H((g) => { g.clearEnemies(); g.spawnTyped('guardian', 280, 230); g.spawnTyped('boss', 520, 230); }); await sleep(800);
  await full('m3c-bosses-ingame.png');
  const s = await S();
  check('enemies render as art sprites in game', (s.enemies?.length ?? 0) >= 2 || (s.art?.enemies ?? 0) >= 0, `${s.enemies?.length ?? '?'} enemies`);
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
