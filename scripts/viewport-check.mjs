// Viewport fit check: the whole game canvas (all four walls) must be inside the window, no scrolling.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';
const LIVE = process.argv.includes('--live');
const OUT = 'playtest-output';
mkdirSync(OUT, { recursive: true });
const VIEWPORTS = [
  ['1920x1080', 1920, 1080], ['1366x768', 1366, 768], ['1280x600', 1280, 600], ['1024x600', 1024, 600],
  ['412x915-portrait', 412, 915], ['915x412-landscape', 915, 412],
];
let server = null, base = process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/';
if (!LIVE) { server = await preview({ preview: { port: 4193, open: false } }); base = server.resolvedUrls.local[0]; }
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let fail = 0;
const checks = [];
const check = (name, ok, detail = '') => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const snap = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__)));
const KEY = { n: 'KeyW', s: 'KeyS', e: 'KeyD', w: 'KeyA' };
const ENT = { n: [12, 1], s: [12, 13], w: [1, 7], e: [23, 7] };

for (const [name, w, h] of VIEWPORTS) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await page.goto(base);
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 });
  await page.waitForTimeout(1500); // let the floor banner / resize settle
  const m = await page.evaluate(() => {
    const c = document.querySelector('canvas');
    const r = c.getBoundingClientRect();
    return { top: r.top, left: r.left, right: r.right, bottom: r.bottom, w: r.width, h: r.height, scrollW: document.documentElement.scrollWidth, scrollH: document.documentElement.scrollHeight, vw: innerWidth, vh: innerHeight };
  });
  const inside = m.top >= -0.5 && m.left >= -0.5 && m.right <= m.vw + 0.5 && m.bottom <= m.vh + 0.5;
  const noScroll = m.scrollW <= m.vw + 1 && m.scrollH <= m.vh + 1;
  const ok = inside && noScroll && errs.length === 0;
  if (!ok) fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  canvas ${m.w.toFixed(0)}x${m.h.toFixed(0)} at (${m.left.toFixed(0)},${m.top.toFixed(0)})-(${m.right.toFixed(0)},${m.bottom.toFixed(0)}) viewport ${m.vw}x${m.vh}  scroll ${m.scrollW}x${m.scrollH}  errors ${errs.length}`);
  await page.screenshot({ path: `${OUT}/${LIVE ? 'live-' : ''}viewport-${name}.png` });
  await ctx.close();
}

// ---- discoverability checks on the plain URL (no seed, no query) in a fresh context
{
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  page.on('response', (r) => r.status() >= 400 && errs.push(`${r.status()} ${r.url()}`));
  await page.goto(base);
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 });
  await page.waitForTimeout(300);
  let s = await snap(page);
  check('plain URL boots into dungeon mode, floor 1 start room', s.mode === 'dungeon' && s.dungeon.floor === 1 && s.dungeon.roomType === 'start', `mode=${s.mode} floor=${s.dungeon.floor} room=${s.dungeon.roomType}`);
  check('start room: on-canvas hint visible', s.ui.startHintVisible === true);
  check('start room: open doors drawn (state) and hint arrow toward nearest door', s.ui.openDoors.length >= 1 && s.ui.doorHintArrow === true, `open doors: ${s.ui.openDoors.join(',')}`);
  check('minimap drawn in start room', s.ui.minimapRooms >= 2, `minimap rooms=${s.ui.minimapRooms}`);
  const fontOk = await page.evaluate(() => [...document.fonts].some((f) => f.family.replace(/"/g, '') === 'Wanjuan UI' && f.status === 'loaded'));
  check('bundled CJK UI font loaded', fontOk);
  const html = await page.content();
  check('index.html has no-cache meta + build id', /http-equiv="Cache-Control"[^>]*no-cache/.test(html) && /name="build" content="(?!__BUILD_ID__)/.test(html));

  // pixel check: an open door is bright teal, distinct from the bookshelf wall beside it
  const dir = s.ui.openDoors[0];
  const colors = await page.evaluate((d) => new Promise((resolve) => {
    const c = document.querySelector('canvas');
    const r = c.getBoundingClientRect();
    const scale = r.width / 800;
    const mid = { n: [12.5 * 32, 16], s: [12.5 * 32, 15 * 32 - 16], w: [16, 7.5 * 32], e: [25 * 32 - 16, 7.5 * 32] }[d];
    const wall = { n: [4.5 * 32, 16], s: [4.5 * 32, 15 * 32 - 16], w: [16, 2.5 * 32], e: [25 * 32 - 16, 2.5 * 32] }[d];
    requestAnimationFrame(() => {
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      const px = (x, y) => {
        if (gl) {
          const buf = new Uint8Array(4);
          gl.readPixels(Math.round(x * (c.width / 800)), Math.round(c.height - y * (c.height / 480)), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf);
          return [...buf].slice(0, 3);
        }
        const ctx = c.getContext('2d');
        return [...ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data].slice(0, 3);
      };
      resolve({ door: px(mid[0], mid[1]), wall: px(wall[0], wall[1]), scale });
    });
  }), dir);
  const teal = (c) => c[1] > 110 && c[1] > c[0] + 40 && c[2] > c[0] + 20;
  check(`open door (${dir}) renders bright teal, wall does not`, teal(colors.door) && !teal(colors.wall), `door rgb ${colors.door} wall rgb ${colors.wall}`);
  await page.screenshot({ path: `${OUT}/${LIVE ? 'live-' : ''}start-room-hint.png` });

  // leave the start room through a door -> hint hidden
  await page.evaluate(([x, y]) => window.__GAME_TEST__.teleportPlayer(x, y), [(ENT[dir][0] + 0.5) * 32, (ENT[dir][1] + 0.5) * 32]);
  await page.keyboard.down(KEY[dir]);
  try { await page.waitForFunction(() => window.__GAME_STATE__.dungeon.roomId !== 0, null, { polling: 'raf', timeout: 2000 }); } catch {}
  await page.keyboard.up(KEY[dir]);
  await page.waitForTimeout(200);
  s = await snap(page);
  check('hint hidden after leaving the start room', s.dungeon.roomId !== 0 && s.ui.startHintVisible === false, `room=${s.dungeon.roomId}`);
  // go back to start: still hidden
  const back = { n: 's', s: 'n', e: 'w', w: 'e' }[dir];
  await page.evaluate(([id, from]) => window.__GAME_TEST__.gotoRoom(id, from), [0, back]);
  await page.waitForTimeout(200);
  s = await snap(page);
  check('hint stays hidden when returning to the start room', s.dungeon.roomId === 0 && s.ui.startHintVisible === false && s.ui.doorHintArrow === false);
  // locked doors in an uncleared combat room
  const combat = s.dungeon.rooms.find((r) => r.type === 'combat');
  await page.evaluate((id) => window.__GAME_TEST__.gotoRoom(id), combat.id);
  await page.waitForTimeout(200);
  s = await snap(page);
  check('uncleared combat room reports locked doors', s.dungeon.doorsLocked && s.ui.lockedDoors.length >= 1 && s.ui.openDoors.length === 0, `locked: ${s.ui.lockedDoors.join(',')}`);
  await page.evaluate(() => window.__GAME_TEST__.killAllEnemies());
  await page.waitForTimeout(200);
  s = await snap(page);
  check('after clearing, doors reported open', !s.dungeon.doorsLocked && s.ui.openDoors.length >= 1 && s.ui.lockedDoors.length === 0, `open: ${s.ui.openDoors.join(',')}`);
  await page.screenshot({ path: `${OUT}/${LIVE ? 'live-' : ''}cleared-room-open-doors.png` });
  check('no console errors in discoverability checks', errs.length === 0, errs.join(' | '));
  await ctx.close();
}

await browser.close();
if (server) await server.close();
const bad = fail + checks.filter((c) => !c).length;
console.log(`\nviewport failures: ${fail}, discoverability: ${checks.filter((c) => c).length}/${checks.length}`);
process.exit(bad ? 1 : 0);
