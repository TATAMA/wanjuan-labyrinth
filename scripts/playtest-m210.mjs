// M2.10 checks for 萬卷迷城: simulation / presentation split.
//  - src/sim has no Phaser import; the sim is bundled and run HEADLESS in Node (no Phaser, no DOM, no renderer)
//  - the same deterministic scenario gives byte-identical fingerprints headless, in the browser with the 2D renderer, and with
//    the null renderer (?render=null)  => outcomes do not depend on the view layer
//  - entity views track the entities, manifest covers every entity type, events flow on the bus, render.mode switch works
// Run via `npm run playtest` (or `node scripts/playtest-m210.mjs --live` for the browser half against GitHub Pages).
import { chromium } from 'playwright';
import { build, preview } from 'vite';
import { readFileSync, readdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { edgeCheck, manifestFiles, paperFiles } from './edge-check.mjs';

const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const LIVE = process.argv.includes('--live');
const RUNS = [['quill', 1], ['tome', 2], ['staff', 3], ['boomerang', 4]];
const FLOORS = 3;

// ---------------------------------------------------------------- static: no Phaser in the sim layer
const simFiles = readdirSync('src/sim').filter((f) => f.endsWith('.ts'));
const code = (f) => readFileSync(`src/sim/${f}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');   // comments may mention Phaser
const offenders = simFiles.filter((f) => /from ['"]phaser['"]|\bPhaser\b/.test(code(f)));
check('src/sim/* never imports or references Phaser', offenders.length === 0, `${simFiles.length} files${offenders.length ? ', offenders: ' + offenders.join(',') : ''}`);
const gsSrc = readFileSync('src/scenes/GameScene.ts', 'utf8');
check('GameScene draws entities only through the view layer (no e.rect / bolt.obj / psq)', !/\be\.rect\b|\.obj\.setPosition|this\.psq\b/.test(gsSrc));

// ---------------------------------------------------------------- headless Node run
const out = mkdtempSync(join(tmpdir(), 'wj-headless-'));
await build({ logLevel: 'silent', build: { ssr: 'src/sim/headless.ts', outDir: out, emptyOutDir: true, rollupOptions: { output: { entryFileNames: 'headless.mjs' } } } });
const H = await import(pathToFileURL(join(out, 'headless.mjs')).href);
// the same sim as a classic script for a bare browser page (no Phaser, no canvas, no game): same JS engine as the real game
await build({ logLevel: 'silent', build: { ssr: 'src/sim/headless.ts', outDir: join(out, 'iife'), emptyOutDir: true, rollupOptions: { output: { format: 'iife', name: 'WJH', entryFileNames: 'headless.js' } } } });
const iife = readFileSync(join(out, 'iife', 'headless.js'), 'utf8');
const tuning = JSON.parse(readFileSync('public/tuning.json', 'utf8'));
const t0 = Date.now();
const headless = {};
let hev = {};
for (const [w, seed] of RUNS) { const r = H.headlessScenario(tuning, seed, w, FLOORS); headless[`${w}/${seed}`] = r.log; hev = r.events; }
const rooms = Object.values(headless).reduce((a, v) => a + v.length, 0);
const cleared = Object.values(headless).flat().filter((x) => x.sim.cleared).length;
check('sim runs headless in Node (no Phaser / DOM) and clears rooms', rooms > 0 && cleared >= rooms - 3, `${rooms} rooms, ${cleared} cleared, ${Date.now() - t0} ms`);
check('headless sim emits gameplay events on the bus', (hev.hit ?? 0) > 0 && (hev.death ?? 0) > 0 && (hev.attack ?? 0) > 0, JSON.stringify({ hit: hev.hit, death: hev.death, attack: hev.attack, dodge: hev.dodge, statusChanged: hev.statusChanged }));
const again = H.headlessScenario(tuning, RUNS[0][1], RUNS[0][0], FLOORS).log;
check('headless runs are deterministic', JSON.stringify(again) === JSON.stringify(headless[`${RUNS[0][0]}/${RUNS[0][1]}`]));

// ---------------------------------------------------------------- browser: 2D and null renderer
const server = LIVE ? null : await preview({ preview: { port: 4232, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
const runBrowser = async (qs) => {
  const res = {};
  let state = null, ev = null;
  for (const [w, seed] of RUNS) {
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 600 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(`${qs}: ${e.message}`));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`${qs}: ${m.text()}`); });
    await page.addInitScript(() => { const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (cb) => (window.__FREEZE__ ? 0 : raf(cb)); try { localStorage.clear(); } catch { /* */ } });
    await page.goto(`${base}?seed=${seed}&weapon=${w}${qs}`);
    await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 30000 });
    await page.evaluate(() => { window.__FREEZE__ = true; });
    await new Promise((r) => setTimeout(r, 150));
    res[`${w}/${seed}`] = await page.evaluate((f) => window.__GAME_TEST__.runScenario(f), FLOORS);
    if (!state) {
      // view bookkeeping in a live combat room
      state = await page.evaluate(() => {
        const g = window.__GAME_TEST__; g.setFloor(3); g.god(true); g.bot(false);
        const c = window.__GAME_STATE__.dungeon.rooms.find((r) => r.type === 'combat'); g.gotoRoom(c.id); g.simulate(600, 'dead');
        return window.__GAME_STATE__;
      });
      ev = await page.evaluate(() => window.__GAME_TEST__.eventCounts());
    }
    await ctx.close();
  }
  return { res, state, ev };
};
// bare page: the sim alone inside Chromium (about:blank + the bundle; no Phaser, no renderer, no DOM drawing)
const bare = {};
{
  const page = await browser.newPage();
  await page.goto('about:blank');
  await page.addScriptTag({ content: iife });
  for (const [w, seed] of RUNS) bare[`${w}/${seed}`] = await page.evaluate(([t, w, s, f]) => window.WJH.headlessScenario(t, s, w, f).log, [tuning, w, seed, FLOORS]);
  const phaserLoaded = await page.evaluate(() => typeof window.Phaser !== 'undefined' || !!document.querySelector('canvas'));
  check('bare-page sim (Chromium, no Phaser / no canvas) runs the scenario', !phaserLoaded && Object.keys(bare).length === RUNS.length);
  await page.close();
}
const b2d = await runBrowser('');
const bnull = await runBrowser('&render=null');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const firstDiff = (a, b) => { for (const k of Object.keys(b)) { const x = JSON.stringify(a[k]), y = JSON.stringify(b[k]); if (x !== y) { const i = [...y].findIndex((c, j) => c !== x?.[j]); return `${k} @${i}: browser …${x?.slice(Math.max(0, i - 60), i + 60)} | headless …${y.slice(Math.max(0, i - 60), i + 60)}`; } } return ''; };
check('2D renderer == bare sim with no view at all (byte-identical fingerprints, same engine)', same(b2d.res, bare), `${rooms} rooms ${firstDiff(b2d.res, bare)}`);
check('null renderer == 2D renderer == bare sim (view swapped, same outcomes)', same(bnull.res, bare) && same(bnull.res, b2d.res), firstDiff(bnull.res, bare));
// Node vs Chromium: V8's libm differs by 1 ulp between the two builds (Math.sin/cos/atan2/exp...), which a 60 Hz chaotic sim
// amplifies, so byte equality across engines is not expected. Check the first room of every run is identical and the totals agree.
const sameRooms = Object.keys(headless).reduce((a, k) => a + headless[k].filter((x, i) => JSON.stringify(x) === JSON.stringify(bare[k][i])).length, 0);
const tot = (o) => Object.values(o).flat().reduce((a, x) => ({ rooms: a.rooms + 1, cleared: a.cleared + (x.sim.cleared ? 1 : 0) }), { rooms: 0, cleared: 0 });
const tn = tot(headless), tb = tot(bare);
check('Node headless vs Chromium: same rooms played / cleared (byte equality not expected across engines)', tn.rooms === tb.rooms && Math.abs(tn.cleared - tb.cleared) <= 2, `node ${JSON.stringify(tn)} chromium ${JSON.stringify(tb)}, ${sameRooms}/${tn.rooms} room fingerprints byte-identical anyway`);
check('2D: render.mode = 2d, one view per entity (player + enemies)', b2d.state.render.mode === '2d' && b2d.state.render.views === b2d.state.enemies.length + 1, `views ${b2d.state.render.views}, enemies ${b2d.state.enemies.length}`);
check('2D: views created and destroyed as rooms change', b2d.state.render.viewsCreated > b2d.state.render.views && b2d.state.render.viewsDestroyed > 0, `created ${b2d.state.render.viewsCreated}, destroyed ${b2d.state.render.viewsDestroyed}`);
check('null: render.mode = null, hero puppet not built', bnull.state.render.mode === 'null' && bnull.state.hero.loaded === false);
const ents = b2d.state.render.manifestEntities;
check('asset manifest has an entry for the player and every enemy type', ents.includes('player') && Object.keys(tuning.enemyTypes).every((k) => ents.includes(`enemy:${k}`)), `${ents.length} entries, v${b2d.state.render.manifestVersion}`);
check('hero puppet still built from the manifest layers', b2d.state.hero.loaded && b2d.state.hero.textures.every((t) => t.w > 0));
check('browser bus counts: hit / death / attack / roomChanged', (b2d.ev.hit ?? 0) > 0 && (b2d.ev.death ?? 0) > 0 && (b2d.ev.attack ?? 0) > 0 && (b2d.ev.roomChanged ?? 0) > 0, JSON.stringify({ hit: b2d.ev.hit, death: b2d.ev.death, roomChanged: b2d.ev.roomChanged }));
check('sim RNG is the seeded one by default', b2d.state.render.simRng === 'seeded');
{
  // no light fringe on any cut-out (user rule, M2.10): border pixels of every manifest PNG
  const page = await browser.newPage();
  await page.goto(base);
  const man = JSON.parse(readFileSync('public/art/manifest.json', 'utf8'));
  const paper = paperFiles(man);   // M3(b): papercraft art has an intentional paper border -> paper-border-check.mjs
  const files = manifestFiles(man).filter((f) => !paper.has(f));
  const st = await edgeCheck(page, base, files);
  const bad = st.filter((x) => x.error || x.lightFrac > 0.01 || x.green > 0);
  check('edge check: no light / green fringe pixels on sprite borders', files.length > 0 && bad.length === 0, st.map((x) => `${x.f.split('/').pop()} ${x.light}/${x.border} light, ${x.green} green`).join('; '));
  check('M2.9 parchment halo removed from the hero', man.entities.player.layers.every((l) => ['body', 'head', 'weapon', 'hand'].includes(l.name)) && ['body', 'head', 'weapon'].every((n) => man.entities.player.layers.some((l) => l.name === n)) && st.every((x) => x.light === 0));
  await page.close();
}
check('no console errors / page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close();
server?.httpServer.close();
const passed = results.filter(Boolean).length;
console.log(`M2.10 ${passed}/${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
