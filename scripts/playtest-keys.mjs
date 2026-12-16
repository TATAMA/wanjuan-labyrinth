// Regression test for the stuck movement key bug (2026-12-17): movement must stop on keyup and follow the most recently pressed key.
// Covers arrows + WASD: single taps, direction switches, holding one key and pressing another, keyup while P / TAB panels are open,
// window blur, hidden tab, keyup while another element has focus, keyup delivered with keyCode 229 / code kept, lost keyup recovered
// by blur, and Shift held while a movement key is released.
import { chromium } from 'playwright';
import { preview } from 'vite';
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4257, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const errors = [];
try {
  const page = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}?seed=7&weapon=quill`);
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 30000 });
  await page.mouse.click(683, 384); await sleep(300);
  const cdp = await page.context().newCDPSession(page);
  const P = () => page.evaluate(() => { const s = window.__GAME_STATE__; return [s.player.x, s.player.y]; });
  const tp = async () => { await page.evaluate(() => { window.__GAME_TEST__.teleportPlayer(400, 240); }); await sleep(150); };
  const drift = async (ms = 500) => { const a = await P(); await sleep(ms); const b = await P(); return [b[0] - a[0], b[1] - a[1]]; };
  const still = (d) => Math.abs(d[0]) < 1 && Math.abs(d[1]) < 1;
  const fmt = (d) => d.map((v) => v.toFixed(1)).join(',');
  const releaseAll = async () => { for (const k of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'a', 'd', 'w', 's', 'Shift']) await page.keyboard.up(k).catch(() => {}); await sleep(150); };
  const closePanels = async () => { await page.keyboard.press('Escape'); await sleep(150); };
  for (const [L, R, U, D] of [['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'], ['a', 'd', 'w', 's']]) {
    const tag = L.length > 1 ? 'arrows' : 'WASD';
    await releaseAll(); await tp();
    await page.keyboard.press(L); await sleep(250);
    let d = await drift(); check(`${tag}: single tap of ${L} then stops`, still(d), fmt(d));
    await tp(); await page.keyboard.down(L); await sleep(200); await page.keyboard.up(L); await page.keyboard.down(R); await sleep(300);
    d = await drift(250); check(`${tag}: switch ${L} -> ${R} moves right at once`, d[0] > 15, fmt(d)); await page.keyboard.up(R); await sleep(200);
    await tp(); await page.keyboard.down(L); await sleep(200); await page.keyboard.down(R); await sleep(250);
    d = await drift(250); check(`${tag}: hold ${L}, press ${R}: newest key wins (moves right)`, d[0] > 15, fmt(d));
    await page.keyboard.up(R); await sleep(150); d = await drift(250); check(`${tag}: release ${R} while ${L} still held: moves left again`, d[0] < -15, fmt(d));
    await page.keyboard.up(L); await sleep(200); d = await drift(); check(`${tag}: all released: stops`, still(d), fmt(d));
    await tp(); await page.keyboard.down(U); await sleep(200); await page.keyboard.down(D); await sleep(250);
    d = await drift(250); check(`${tag}: hold ${U}, press ${D}: newest key wins (moves down)`, d[1] > 15, fmt(d)); await releaseAll();
    for (const panel of ['p', 'Tab']) {
      await tp(); await page.keyboard.down(L); await sleep(200); await page.keyboard.press(panel); await sleep(250);
      await page.keyboard.up(L); await sleep(100); await closePanels(); await page.keyboard.press('Escape'); await sleep(300);
      d = await drift(); check(`${tag}: ${L} released while the ${panel} panel is open: stops after closing`, still(d), fmt(d));
    }
    await tp(); await page.keyboard.down(L); await sleep(250);
    await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await sleep(200);
    d = await drift(); check(`${tag}: window blur while ${L} held clears it`, still(d), fmt(d)); await page.keyboard.up(L);
    await tp(); await page.keyboard.down(L); await sleep(250);
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); }); await sleep(200);
    d = await drift(); check(`${tag}: hidden tab (visibilitychange) while ${L} held clears it`, still(d), fmt(d)); await page.keyboard.up(L);
    await page.evaluate(() => { delete document.hidden; });
    await tp(); await page.keyboard.down(L); await sleep(250);
    await page.evaluate(() => { const b = document.createElement('button'); b.id = 'other'; document.body.appendChild(b); b.focus(); });
    await page.keyboard.up(L); await sleep(200);
    d = await drift(); check(`${tag}: keyup of ${L} while another element is focused: stops`, still(d), fmt(d));
    await page.evaluate(() => { document.getElementById('other')?.remove(); document.body.focus(); });
    // keyup whose keyCode is 229 (some IMEs / remote desktops) but whose code is right
    const code = L.length > 1 ? L : `Key${L.toUpperCase()}`, vk = { ArrowLeft: 37, a: 65 }[L];
    await tp(); await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: L, code, windowsVirtualKeyCode: vk }); await sleep(250);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Process', code, windowsVirtualKeyCode: 229 }); await sleep(200);
    d = await drift(); check(`${tag}: keyup reported as keyCode 229 still releases ${L}`, still(d), fmt(d));
    // lost keyup (never delivered): blur recovers
    await tp(); await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: L, code, windowsVirtualKeyCode: vk }); await sleep(250);
    await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await sleep(200);
    d = await drift(); check(`${tag}: lost keyup of ${L} recovered by blur`, still(d), fmt(d));
    await tp(); await page.keyboard.down(L); await sleep(200); await page.keyboard.down('Shift'); await sleep(350); await page.keyboard.up(L); await page.keyboard.up('Shift'); await sleep(400);
    d = await drift(); check(`${tag}: ${L} released while Shift (dodge) is held: stops`, still(d), fmt(d));
  }
  check('no page errors', errors.length === 0, errors.join(' | '));
} finally { await browser.close(); server?.close(); }
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
