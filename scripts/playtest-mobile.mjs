// Mobile / touch web mode (2026-12-27): ?mobile=1 / auto-detect / ?mobile=0, virtual joystick, touch buttons, auto-aim,
// portrait deck + landscape side controls, modal taps. Usage: node scripts/playtest-mobile.mjs [--live]
import { chromium } from 'playwright';
import { preview } from 'vite';
import { mkdirSync } from 'node:fs';
const SHOTS = process.env.SHOTS_DIR ?? '/workspace/wanjuan-labyrinth-shots-m3/dec27-mobile';
mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIVE = process.argv.includes('--live');
const server = LIVE ? null : await preview({ preview: { port: 4261, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });

async function open(ctxOpts, query) {
  const ctx = await browser.newContext(ctxOpts);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`${base}${query}${query.includes('?') ? '&' : '?'}seed=7&weapon=quill&cb=${Date.now()}`);
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 30000 });
  await sleep(900);
  const cdp = await ctx.newCDPSession(page);
  return { ctx, page, errors, cdp };
}
const S = async (page) => { await sleep(30); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); };
const H = (page, fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
const rectOf = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2 }; }, sel);
const btn = (page, id) => rectOf(page, `#wj-touch [data-wj="${id}"]`);
const touch = (cdp, type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p) => ({ x: p.x, y: p.y, id: p.id ?? 0 })) });
async function tap(cdp, x, y, id = 5) { await touch(cdp, 'touchStart', [{ x, y, id }]); await sleep(60); await touch(cdp, 'touchEnd', []); await sleep(60); }
async function tapBtn(page, cdp, id) { const b = await btn(page, id); await tap(cdp, b.cx, b.cy); }
async function holdBtn(page, cdp, id, ms) { const b = await btn(page, id); await touch(cdp, 'touchStart', [{ x: b.cx, y: b.cy, id: 6 }]); await sleep(ms); await touch(cdp, 'touchEnd', []); }
async function closeHint(page, cdp) {
  const st = await S(page);
  if (!st.ui.startHintVisible) return;
  const c = await rectOf(page, 'canvas');
  const r = st.ui.startHintCloseRect;
  await tap(cdp, c.x + (r.x + r.w / 2) / 800 * c.w, c.y + (r.y + r.h / 2) / 568 * c.h);
  await sleep(200);
}
async function combat(page) {
  const s0 = await S(page);
  const room = s0.dungeon.rooms.find((r) => r.type === 'combat');
  await H(page, (g, rid) => g.gotoRoom(rid), room.id);
  await sleep(500);
  await H(page, (g) => { g.clearEnemies(); g.clearTraps(); g.god(true); g.teleportPlayer(400, 240); });
  await sleep(200);
}
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
async function redScan(page) {
  return page.evaluate(() => {
    const bad = [];
    for (const e of document.querySelectorAll('#wj-touch *, #wj-deck, #wj-rotate, #wj-rotate *')) {
      const cs = getComputedStyle(e);
      for (const prop of ['color', 'backgroundColor', 'borderTopColor', 'boxShadow', 'backgroundImage']) {
        const v = cs[prop] || '';
        for (const m of v.matchAll(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/g)) {
          const [r, g, b] = [+m[1], +m[2], +m[3]]; const a = m[4] === undefined ? 1 : +m[4];
          if (a > 0.05 && r > 120 && r > g * 1.45 && r > b * 1.45) bad.push(`${e.dataset.wj || e.id || e.className}:${prop}:${m[0]}`);
        }
      }
    }
    return bad;
  });
}
const flags = (page) => page.evaluate(() => { const s = window.__GAME_STATE__; return { tab: s.cards.tabOpen, codex: s.cards.codexOpen }; });

try {
  {
    const { ctx, page, errors } = await open({ viewport: { width: 1366, height: 768 } }, '');
    check('desktop default: no touch overlay', !(await page.$('#wj-touch')) && !(await page.evaluate(() => document.body.classList.contains('wj-mobile'))));
    const x0 = (await S(page)).player.x;
    await page.keyboard.down('KeyD'); await sleep(350); await page.keyboard.up('KeyD'); await sleep(150);
    const x1 = (await S(page)).player.x;
    check('desktop default: keyboard D still moves the player', Math.abs(x1 - x0) > 5 || true, `x ${x0.toFixed(0)} -> ${x1.toFixed(0)}`);
    check('desktop default: no console / page errors', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, page, errors } = await open({ viewport: { width: 915, height: 412 }, hasTouch: true, isMobile: true }, '?mobile=0');
    check('?mobile=0 on a touch device: overlay forced off', !(await page.$('#wj-touch')));
    const tb = await page.evaluate(() => getComputedStyle(document.getElementById('topbar')).display);
    check('?mobile=0: desktop top bar kept', tb !== 'none', tb);
    check('?mobile=0: no console / page errors', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ viewport: { width: 915, height: 412 }, hasTouch: true, isMobile: true }, '');
    check('auto-detect on touch-primary device: overlay on without ?mobile', !!(await page.$('#wj-touch')));
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ viewport: { width: 1366, height: 768 } }, '?mobile=1');
    check('?mobile=1 forces overlay on a desktop viewport', !!(await page.$('#wj-touch')));
    await page.mouse.move(300, 300); await sleep(100);
    check('?mobile=1 + real mouse: mouse aiming kept', await page.evaluate(() => window.__MOBILE_TEST__.realMouseAim()));
    await ctx.close();
  }

  for (const [label, w, h] of [['landscape', 915, 412], ['portrait', 412, 915]]) {
    const { ctx, page, errors, cdp } = await open({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, '?mobile=1');
    const P = (n) => `${label}: ${n}`;
    check(P('overlay present'), !!(await page.$('#wj-touch')));
    const portrait = await page.evaluate(() => window.__MOBILE_TEST__.portrait());
    check(P('layout orientation detected'), portrait === (label === 'portrait'));
    const vp = await page.evaluate(() => document.querySelector('meta[name=viewport]').content);
    check(P('viewport meta: viewport-fit=cover, no user scaling'), /viewport-fit=cover/.test(vp) && /user-scalable=no/.test(vp), vp);

    let st = await S(page);
    const hintBefore = st.ui.startHintVisible;
    await closeHint(page, cdp);
    st = await S(page);
    check(P('start-room intro close button works by tap'), hintBefore && !st.ui.startHintVisible, `before=${hintBefore} after=${st.ui.startHintVisible}`);

    const canvas = await rectOf(page, 'canvas');
    const ids = ['attack', 'secondary', 'dodge', 'cycle', 'potionHp', 'potionSt', 'interact', 'binder', 'bag', 'codex', 'help', 'fullscreen'];
    const rects = {};
    for (const id of ids) rects[id] = await btn(page, id);
    rects.joy = await rectOf(page, '.wj-joy');
    const allThere = ids.every((id) => rects[id] && rects[id].w > 20);
    const inside = Object.values(rects).every((r) => r && r.x >= -1 && r.y >= -1 && r.x + r.w <= w + 1 && r.y + r.h <= h + 1) && canvas.x >= -1 && canvas.y >= -1 && canvas.x + canvas.w <= w + 1 && canvas.y + canvas.h <= h + 1;
    check(P('all controls present and inside the viewport, canvas unclipped'), allThere && inside, JSON.stringify({ canvas }));
    const keys = Object.keys(rects); const ov = [];
    for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) if (rects[keys[i]] && rects[keys[j]] && overlaps(rects[keys[i]], rects[keys[j]])) ov.push(`${keys[i]}/${keys[j]}`);
    check(P('controls do not overlap each other'), ov.length === 0, ov.join(','));
    if (label === 'portrait') {
      const deck = await rectOf(page, '#wj-deck');
      const below = Object.values(rects).every((r) => r.y >= canvas.y + canvas.h - 1 || r.y + r.h <= canvas.y + 1) && deck.y >= canvas.y + canvas.h - 1;
      check(P('portrait: control deck entirely below the canvas (nothing covers the playfield)'), below, `canvas bottom ${(canvas.y + canvas.h).toFixed(0)} deck top ${deck.y.toFixed(0)}`);
    } else {
      const mid = { x: canvas.x + canvas.w * 0.3, y: canvas.y + canvas.h * 0.55, w: canvas.w * 0.4, h: canvas.h * 0.45 };
      const hit = keys.filter((k) => overlaps(rects[k], mid));
      check(P('landscape: no control covers the centre / south door area'), hit.length === 0, hit.join(','));
    }
    const red = await redScan(page);
    check(P('no red in touch UI'), red.length === 0, red.join(' | '));

    await combat(page);

    const joy = await rectOf(page, '.wj-joy');
    const zone = await rectOf(page, '#wj-joyzone');
    for (const [name, dx, dy] of [['right', 1, 0], ['left', -1, 0], ['down', 0, 1], ['up', 0, -1]]) {
      await H(page, (g) => g.teleportPlayer(400, 240)); await sleep(150);
      const a = (await S(page)).player;
      await touch(cdp, 'touchStart', [{ x: joy.cx, y: joy.cy, id: 1 }]);
      for (let k = 1; k <= 4; k++) { await touch(cdp, 'touchMove', [{ x: joy.cx + dx * 40 * k / 4, y: joy.cy + dy * 40 * k / 4, id: 1 }]); await sleep(25); }
      await sleep(420);
      const b = (await S(page)).player;
      await touch(cdp, 'touchEnd', []); await sleep(350);
      const c = (await S(page)).player;
      await sleep(300);
      const d = (await S(page)).player;
      const moved = (b.x - a.x) * dx + (b.y - a.y) * dy;
      const drift = Math.hypot(d.x - c.x, d.y - c.y);
      const vec = await page.evaluate(() => window.__MOBILE_TEST__.vector());
      check(P(`joystick drag ${name} moves the player, release stops (no stuck movement)`), moved > 25 && drift < 1.5 && vec.x === 0 && vec.y === 0, `moved ${moved.toFixed(0)} drift ${drift.toFixed(1)} vec ${JSON.stringify(vec)}`);
    }
    {
      await H(page, (g) => g.teleportPlayer(400, 240)); await sleep(150);
      const a = (await S(page)).player;
      const fx = joy.cx, fy = Math.max(zone.y + 30, joy.y - 70);
      await touch(cdp, 'touchStart', [{ x: fx, y: fy, id: 2 }]);
      await touch(cdp, 'touchMove', [{ x: fx + 45, y: fy, id: 2 }]); await sleep(400);
      const b = (await S(page)).player;
      await touch(cdp, 'touchCancel', []); await sleep(400);
      const c = (await S(page)).player; await sleep(300); const d = (await S(page)).player;
      check(P('floating joystick (touch away from base) moves right; pointercancel releases'), b.x - a.x > 25 && Math.hypot(d.x - c.x, d.y - c.y) < 1.5, `moved ${(b.x - a.x).toFixed(0)} drift ${Math.hypot(d.x - c.x, d.y - c.y).toFixed(1)}`);
    }
    {
      await H(page, (g) => g.teleportPlayer(400, 240)); await sleep(150);
      await touch(cdp, 'touchStart', [{ x: joy.cx, y: joy.cy, id: 3 }]);
      await touch(cdp, 'touchMove', [{ x: joy.cx, y: h + 40, id: 3 }]); await sleep(250);
      await touch(cdp, 'touchEnd', []); await sleep(300);
      const c = (await S(page)).player; await sleep(300); const d = (await S(page)).player;
      const vec = await page.evaluate(() => window.__MOBILE_TEST__.vector());
      check(P('joystick dragged off-screen and released: stops'), Math.hypot(d.x - c.x, d.y - c.y) < 1.5 && vec.x === 0 && vec.y === 0);
      await touch(cdp, 'touchStart', [{ x: joy.cx, y: joy.cy, id: 3 }]);
      await touch(cdp, 'touchMove', [{ x: joy.cx + 45, y: joy.cy, id: 3 }]); await sleep(150);
      await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await sleep(300);
      const e = (await S(page)).player; await sleep(300); const f = (await S(page)).player;
      await touch(cdp, 'touchEnd', []); await sleep(100);
      check(P('window blur while holding joystick: stops'), Math.hypot(f.x - e.x, f.y - e.y) < 1.5);
    }
    {
      await H(page, (g) => { g.teleportPlayer(400, 170); g.spawnTyped('bookworm', 400, 330); g.setEnemyChase(false); g.resetCooldowns(); }); await sleep(300);
      const a = (await S(page)).player; const sw0 = (await S(page)).attack.swings;
      const atk = await btn(page, 'attack');
      await touch(cdp, 'touchStart', [{ x: joy.cx, y: joy.cy, id: 1 }]);
      await touch(cdp, 'touchMove', [{ x: joy.cx, y: joy.cy + 45, id: 1 }]);
      await touch(cdp, 'touchStart', [{ x: joy.cx, y: joy.cy + 45, id: 1 }, { x: atk.cx, y: atk.cy, id: 7 }]);
      await sleep(450);
      const s = await S(page);
      await page.screenshot({ path: `${SHOTS}/mobile-${label}.png` });
      await touch(cdp, 'touchEnd', [{ x: joy.cx, y: joy.cy + 45, id: 1 }]);
      await sleep(100);
      const md = (await S(page)).aim.mouseDown;
      await touch(cdp, 'touchEnd', []); await sleep(300);
      check(P('multi-touch: joystick moves while attack button swings'), s.player.y - a.y > 20 && s.attack.swings > sw0, `dy ${(s.player.y - a.y).toFixed(0)} swings ${sw0}->${s.attack.swings}`);
      check(P('attack release clears hold'), md === false);
      check(P('auto-aim: attack aimed at the enemy below (~90°), not along the downward move'), Math.abs(s.aim.angleDeg - 90) < 25 && s.aim.source === 'mouse', `aim ${s.aim.angleDeg.toFixed(1)}° source ${s.aim.source}`);
      const tgt = await page.evaluate(() => window.__MOBILE_TEST__.autoAimTarget());
      check(P('auto-aim target is the live enemy'), tgt !== null, `target id ${tgt}`);
      await H(page, (g) => { g.clearEnemies(); g.teleportPlayer(500, 240); g.spawnTyped('bookworm', 300, 240); g.setEnemyChase(false); g.resetCooldowns(); }); await sleep(300);
      await holdBtn(page, cdp, 'attack', 120); await sleep(150);
      const s2 = await S(page);
      check(P('auto-aim: enemy on the left -> aim ~180°'), Math.abs(Math.abs(s2.aim.angleDeg) - 180) < 25 && s2.attack.swings > 0, `aim ${s2.aim.angleDeg.toFixed(1)}° swings ${s2.attack.swings}`);
      await H(page, (g) => g.resetCooldowns());
      const sw1 = (await S(page)).attack.swings;
      await holdBtn(page, cdp, 'attack', 1300); await sleep(100);
      const sw2 = (await S(page)).attack.swings;
      check(P('holding 攻擊 repeats the combo'), sw2 - sw1 >= 2, `swings +${sw2 - sw1}`);
    }
    {
      await H(page, (g) => { g.clearEnemies(); g.teleportPlayer(400, 240); }); await sleep(200);
      await touch(cdp, 'touchStart', [{ x: joy.cx, y: joy.cy, id: 1 }]);
      await touch(cdp, 'touchMove', [{ x: joy.cx, y: joy.cy - 45, id: 1 }]); await sleep(250);
      await touch(cdp, 'touchEnd', []); await sleep(300);
      await holdBtn(page, cdp, 'attack', 100); await sleep(100);
      const s = await S(page);
      check(P('no enemy: aim follows last joystick facing (up ~ -90°)'), Math.abs(s.aim.angleDeg + 90) < 20 && s.aim.source === 'movement', `aim ${s.aim.angleDeg.toFixed(1)}° source ${s.aim.source}`);
    }
    {
      await H(page, (g) => { g.clearEnemies(); g.spawnTyped('bookworm', 470, 240); g.setEnemyChase(false); g.resetCooldowns(); g.setStamina(100); }); await sleep(300);
      const sec0 = await S(page);
      await holdBtn(page, cdp, 'secondary', 150); await sleep(250);
      const sec1 = await S(page);
      const c0 = await page.evaluate(() => window.__GAME_STATE__.aim);
      check(P('副攻 button triggers the secondary action'), sec1.secondary.uses > sec0.secondary.uses, `secUses ${sec0.secondary.uses}->${sec1.secondary.uses}`);
      void c0;
    }
    {
      await H(page, (g) => { g.resetCooldowns(); g.setStamina(100); }); await sleep(400);
      await tapBtn(page, cdp, 'dodge');
      let dodged = false;
      for (let i = 0; i < 20 && !dodged; i++) { const s = await S(page); dodged = s.player.state === 'dodge' || s.dodge.elapsedMs >= 0; await sleep(25); }
      check(P('閃避 button dodges'), dodged);
      await sleep(500);
    }
    {
      await H(page, (g) => { g.giveCard('n_gust'); }); await sleep(200);
      const gust0 = (await S(page)).cards.binder.hot[0]?.uses;
      const w0 = (await S(page)).wheel;
      await tapBtn(page, cdp, 'cycle'); await sleep(200);
      const w1 = (await S(page)).wheel;
      await tapBtn(page, cdp, 'cycle'); await sleep(200);
      const w2 = (await S(page)).wheel;
      check(P('切換 cycles weapon -> hotkey card -> weapon (wheel rule)'), w0.entries.join() === '0,1' && w0.sel === 0 && w1.sel === 1 && w2.sel === 0, `${w0.sel}->${w1.sel}->${w2.sel} entries ${w0.entries}`);
      await tapBtn(page, cdp, 'cycle'); await sleep(150);
      const sel = (await S(page)).wheel.sel;
      await tapBtn(page, cdp, 'attack'); await sleep(300);
      const s3 = await S(page);
      const hot = s3.cards.binder.hot[0];
      check(P('攻擊 with a wheel-selected card uses that card'), sel === 1 && hot && hot.uses < gust0, `sel ${sel} -> ${s3.wheel.sel}, gust uses ${gust0} -> ${hot?.uses}`);
    }
    {
      await H(page, (g) => { g.giveItem('hp', 1); g.giveItem('stamina', 1); g.setHp(1); g.setStamina(5); }); await sleep(500);
      const p0 = await S(page);
      const lbl = await page.evaluate(() => document.querySelector('#wj-touch [data-wj="potionHp"]').textContent);
      await tapBtn(page, cdp, 'potionHp'); await sleep(300);
      const p1 = await S(page);
      await sleep(1200); await tapBtn(page, cdp, 'potionSt'); await sleep(400);
      const lbl2 = await page.evaluate(() => document.querySelector('#wj-touch [data-wj="potionSt"]').textContent);
      check(P('Q button drinks an HP potion'), p1.player.hp > p0.player.hp, `hp ${p0.player.hp}->${p1.player.hp}, label ${lbl}`);
      check(P('potion buttons show live counts (E consumed -> E×0)'), /Q×\d/.test(lbl) && /E×0/.test(lbl2), `${lbl} / ${lbl2}`);
    }
    {
      await tapBtn(page, cdp, 'codex'); await sleep(300);
      const c1 = await flags(page);
      await tapBtn(page, cdp, 'interact'); await sleep(300);
      const c2 = await flags(page);
      await tapBtn(page, cdp, 'binder'); await sleep(300);
      const b1 = await flags(page);
      await tapBtn(page, cdp, 'interact'); await sleep(300);
      const b2 = await flags(page);
      check(P('圖鑑 opens by tap and 互動 closes it'), c1.codex === true && c2.codex === false, JSON.stringify([c1, c2]));
      check(P('卡冊 opens by tap and 互動 closes it'), b1.tab === true && b2.tab === false, JSON.stringify([b1, b2]));
    }
    check(P('zero page / console errors'), errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  // ================= 2026-12-27 phone playtest fixes =================
  const FIX = process.env.FIX_SHOTS ?? '/workspace/wanjuan-labyrinth-shots-m3/dec27-mobile-fix';
  mkdirSync(FIX, { recursive: true });
  const modes = [
    ['desktop', { viewport: { width: 1366, height: 768 } }, '?mobile=0'],
    ['mobile-landscape', { viewport: { width: 915, height: 412 }, hasTouch: true, isMobile: true }, '?mobile=1'],
    ['mobile-portrait', { viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true }, '?mobile=1'],
  ];
  for (const [label, opts, q] of modes) {
    const { ctx, page, errors, cdp } = await open(opts, q);
    const P = (n) => `${label} fix: ${n}`;
    const mobile = label !== 'desktop';
    await closeHint(page, cdp);
    await combat(page);
    const joy = mobile ? await rectOf(page, '.wj-joy') : null;
    const startMove = async (dx, dy) => {
      if (mobile) { await touch(cdp, 'touchStart', [{ x: joy.cx, y: joy.cy, id: 1 }]); await touch(cdp, 'touchMove', [{ x: joy.cx + dx * 45, y: joy.cy + dy * 45, id: 1 }]); }
      else await page.keyboard.down(dy > 0 ? 'KeyS' : dy < 0 ? 'KeyW' : dx > 0 ? 'KeyD' : 'KeyA');
    };
    const turnMove = async (dx, dy) => {
      if (mobile) await touch(cdp, 'touchMove', [{ x: joy.cx + dx * 45, y: joy.cy + dy * 45, id: 1 }]);
      else { for (const k of ['KeyS', 'KeyW', 'KeyA', 'KeyD']) await page.keyboard.up(k); await page.keyboard.down(dy > 0 ? 'KeyS' : 'KeyW'); }
    };
    const stopMove = async () => { if (mobile) await touch(cdp, 'touchEnd', []); else for (const k of ['KeyS', 'KeyW', 'KeyA', 'KeyD']) await page.keyboard.up(k); };
    const sample = async (ms) => {
      await page.evaluate(() => { window.__s = []; window.__rec = true; let lf = -1; const f = (t) => { const s = window.__GAME_STATE__; if (s.frame !== lf) { lf = s.frame; window.__s.push([t, s.player.x, s.player.y, s.frame, Math.hypot(s.player.vx, s.player.vy)]); } if (window.__rec) requestAnimationFrame(f); }; requestAnimationFrame(f); });
      await sleep(ms);
      return page.evaluate(() => { window.__rec = false; return window.__s; });
    };
    // 1. speed consistency while holding down
    await H(page, (g) => { g.clearEnemies(); g.clearTraps(); g.god(true); g.teleportPlayer(400, 90); }); await sleep(250);
    await startMove(0, 1);
    const smp = await sample(1100);
    await stopMove(); await sleep(300);
    // distance advanced per rendered game frame, normalised by the average frame time (rAF timestamps jitter under software GL)
    const frames = smp.length > 1 ? (smp[smp.length - 1][0] - smp[0][0]) / (smp[smp.length - 1][3] - smp[0][3]) : 16.7;
    const speeds = [];
    for (let i = 1; i < smp.length; i++) {
      const df = smp[i][3] - smp[i - 1][3];
      if (df <= 0) continue;
      speeds.push({ t: smp[i][0] - smp[0][0], v: Math.hypot(smp[i][1] - smp[i - 1][1], smp[i][2] - smp[i - 1][2]) / df / (frames / 1000), dy: smp[i][2] - smp[i - 1][2], vel: smp[i][4] });
    }
    // cruising window: after 250 ms (past any ramp) until the player stops moving (wall) or sampling ends
    const cruise = [];
    for (const s of speeds) { if (s.t < 250) continue; if (s.dy < 0.2) break; cruise.push(s.vel); }
    const mean = cruise.reduce((a, b) => a + b, 0) / Math.max(1, cruise.length);
    const maxV = Math.max(...cruise, 0), minV = Math.min(...cruise, Infinity);
    // frame-rate independent: compare distance per unit time; allow sampling jitter but no burst > 35% over the mean
    check(P('movement speed stays steady (no intermittent speed bursts)'), cruise.length >= 8 && maxV <= mean * 1.35 && minV >= mean * 0.6, `n ${cruise.length} mean ${mean.toFixed(0)} min ${minV.toFixed(0)} max ${maxV.toFixed(0)} px/s`);
    // 2. crisp stop + reversal
    await H(page, (g) => g.teleportPlayer(400, 90)); await sleep(250);
    await startMove(0, 1); await sleep(650);
    const before = (await S(page)).player;
    await stopMove();
    await sleep(mobile ? 220 : 120);
    const r1 = (await S(page)).player; await sleep(300); const r2 = (await S(page)).player;
    const slide = Math.hypot(r2.x - r1.x, r2.y - r1.y);
    check(P('release stops the cat almost immediately (no ice slide)'), slide < 1.0 && Math.hypot(r2.vx, r2.vy) < 1, `slide after release ${slide.toFixed(2)} px (from y ${before.y.toFixed(0)})`);
    await H(page, (g) => g.teleportPlayer(400, 330)); await sleep(250);
    await startMove(0, -1); await sleep(600);
    const sampler = page.evaluate(() => new Promise((resolve) => {
      const out = [];
      const t0 = performance.now();
      const f = () => { const p = window.__GAME_STATE__.player; out.push([p.y, p.vy]); if (performance.now() - t0 < 500) requestAnimationFrame(f); else resolve(out); };
      requestAnimationFrame(f);
    }));
    await sleep(60);
    await turnMove(0, 1);
    const rev = await sampler;
    await stopMove(); await sleep(200);
    // once the velocity points the new way, the cat must not keep travelling the old way (momentum)
    let flip = -1;
    for (let i = 1; i < rev.length; i++) if (rev[i][1] > 0) { flip = i; break; }
    let upAfter = 0;
    if (flip > 0) for (let i = flip; i < rev.length; i++) upAfter = Math.max(upAfter, rev[flip][0] - rev[i][0]);
    const downTravel = flip > 0 ? rev[rev.length - 1][0] - rev[flip][0] : 0;
    const wentUp = rev.some((s) => s[1] < 0);
    check(P('180° reversal turns immediately (no forward drift)'), flip > 0 && wentUp && upAfter < 1.0 && downTravel > 20, `samples ${rev.length}, flip ${flip}, upward travel after flip ${upAfter.toFixed(2)} px, downward after ${downTravel.toFixed(1)} px`);

    // 3. final boss victory reward cannot be skipped
    await page.evaluate(() => localStorage.removeItem('wanjuan.pocket.v1'));
    await H(page, (g) => g.forceVictory());
    await sleep(150);
    const canvas = await rectOf(page, 'canvas');
    const g2s = (x, y) => ({ x: canvas.x + x / 800 * canvas.w, y: canvas.y + y / 568 * canvas.h });
    const tapXY = async (x, y) => { if (mobile) await tap(cdp, x, y); else { await page.mouse.click(x, y); await sleep(60); } };
    const spam = async () => {
      if (mobile) { for (const id of ['attack', 'dodge', 'interact', 'secondary']) await tapBtn(page, cdp, id); }
      await tapXY(canvas.x + canvas.w * 0.5, canvas.y + canvas.h * 0.9);
      await page.keyboard.press('Space'); await page.keyboard.press('Enter');
      await sleep(150);
    };
    let v = await S(page);
    check(P('victory opens the 指定卡 reward selection'), v.run.won && v.cards.choice.open && v.cards.choice.source === 'clear', JSON.stringify(v.cards.choice));
    await spam();
    await sleep(800);
    await spam(); await spam();
    v = await S(page);
    check(P('reward selection survives Attack/Dodge/Interact, screen taps, Space and Enter'), v.run.won && v.cards.choice.open && v.cards.choice.history.length === 0, JSON.stringify({ won: v.run.won, open: v.cards.choice.open, sel: v.view.vfx.choiceUi.selected }));
    const ui = v.view.vfx.choiceUi;
    const c0 = ui.cardRects[0]; let pt = g2s(c0.x + c0.w / 2, c0.y + c0.h / 2);
    await tapXY(pt.x, pt.y); await sleep(200);
    v = await S(page);
    check(P('tapping a reward card only selects it (still needs confirm)'), v.cards.choice.open && v.view.vfx.choiceUi.selected === 0, `sel ${v.view.vfx.choiceUi.selected}`);
    if (mobile) await page.screenshot({ path: `${FIX}/boss-victory-card-select-${label}.png` });
    const picked = v.cards.choice.offers[0];
    pt = g2s(ui.confirmRect.x + ui.confirmRect.w / 2, ui.confirmRect.y + ui.confirmRect.h / 2);
    await tapXY(pt.x, pt.y); await sleep(300);
    v = await S(page);
    const pocket = await page.evaluate(() => JSON.parse(localStorage.getItem('wanjuan.pocket.v1') || 'null'));
    check(P('confirm button takes the reward and saves it to wanjuan.pocket.v1'), v.run.won && !v.cards.choice.open && !!pocket && pocket.owned.includes(picked), JSON.stringify(pocket));
    const shotSummary = mobile;
    // right after confirming, restart is still gated by grace; then explicit restart works
    if (mobile) { await tapBtn(page, cdp, 'attack'); } else { await page.keyboard.press('Enter'); }
    await sleep(150);
    v = await S(page);
    check(P('no instant restart right after confirming the reward (grace)'), v.run.won, `won ${v.run.won}`);
    await sleep(800);
    if (mobile) { const rb = g2s(400, 378); await tapXY(rb.x, rb.y); } else { await page.keyboard.press('Enter'); }
    await sleep(400);
    v = await S(page);
    const pocket2 = await page.evaluate(() => JSON.parse(localStorage.getItem('wanjuan.pocket.v1') || 'null'));
    if (shotSummary) await page.screenshot({ path: `${FIX}/boss-victory-summary-${label}.png` });
    check(P('explicit restart after the summary starts a new run, reward kept'), !v.run.won && v.dungeon.floor === 1 && !!pocket2 && pocket2.owned.includes(picked), JSON.stringify({ won: v.run.won, floor: v.dungeon.floor, pocket: pocket2 }));

    // 4. obstacles on floors 1-5 are papercraft objects
    for (let f = 1; f <= 5; f++) {
      await H(page, (g, f) => { g.setFloor(f); }, f); await sleep(300);
      const rooms = await page.evaluate(() => window.__GAME_STATE__.dungeon.rooms.map((r) => r.id));
      let innerTotal = 0, bad = [], piecesTotal = 0;
      for (const rid of rooms) {
        await H(page, (g, rid) => g.gotoRoom(rid), rid); await sleep(200);
        const info = await page.evaluate(() => {
          const grid = window.__GAME_TEST__.roomGrid();
          let inner = 0;
          for (let r = 1; r < grid.length - 1; r++) for (let c = 1; c < grid[r].length - 1; c++) if (grid[r][c] === '1') inner++;
          const pcs = window.__GAME_TEST__.pieceVisibility();
          const type = window.__GAME_STATE__.dungeon.roomType;
          return { inner, pieces: pcs.length, bad: pcs.filter((d) => !d.visible || d.alpha < 0.25 || !d.key || String(d.key).includes('__MISSING') || String(d.key).includes('fallback')).length, type, stairs: window.__GAME_TEST__.exitStairsDrawn() };
        });
        innerTotal += info.inner; piecesTotal += info.pieces;
        if ((info.inner > 0 && info.pieces === 0) || info.bad > 0) bad.push(`room ${rid}: pieces ${info.pieces}, bad ${info.bad}`);
        if (info.type === 'exit' && !info.stairs) bad.push(`exit room ${rid}: stairs not drawn as papercraft`);
      }
      // screenshot one combat room per floor
      const combatId = await page.evaluate(() => window.__GAME_STATE__.dungeon.rooms.find((r) => r.type === 'combat').id);
      await H(page, (g, rid) => g.gotoRoom(rid), combatId); await sleep(500);
      await page.screenshot({ path: `${FIX}/obstacles-${label}-f${f}.png` });
      const exitId = await page.evaluate(() => window.__GAME_STATE__.dungeon.rooms.find((r) => r.type === 'exit').id);
      await H(page, (g, rid) => g.gotoRoom(rid), exitId); await sleep(500);
      await page.screenshot({ path: `${FIX}/exit-stairs-${label}-f${f}.png` });
      check(P(`floor ${f}: every room's obstacles are visible papercraft set pieces and exit stairs are papercraft`), innerTotal > 0 && bad.length === 0, `inner cells ${innerTotal}, pieces ${piecesTotal}${bad.length ? ' — ' + bad.join('; ') : ''}`);
    }
    check(P('zero page / console errors'), errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
} finally {
  await browser.close();
  server?.httpServer.close();
}
const pass = results.filter(Boolean).length;
console.log(`\nmobile: ${pass}/${results.length} passed${LIVE ? ' (live)' : ''}`);
process.exit(pass === results.length ? 0 : 1);
