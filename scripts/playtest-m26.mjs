// M2.6 checks for 萬卷迷城: stamina (體力) drain / regen / low-stamina behaviour, consumable pickups, backpack stacking,
// 4 hotkey slots (use / refuse at full / card-panel key conflict). Run via `npm run playtest` (or `node scripts/playtest-m26.mjs --live`).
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
const server = LIVE ? null : await preview({ preview: { port: 4196, open: false } });
const base = LIVE ? (process.env.LIVE_URL ?? 'https://tatama.github.io/wanjuan-labyrinth/') : server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const page = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(`console.error: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });

// state is published once per frame, so let a frame pass after any hook call before reading
const S = async () => { await sleep(45); return page.evaluate(() => JSON.parse(JSON.stringify(window.__GAME_STATE__))); };
const H = (fn, ...args) => page.evaluate(([src, a]) => (0, eval)(src)(window.__GAME_TEST__, ...a), [fn.toString(), args]);
const load = async (qs) => {
  await page.goto(`${base}?${qs}`);
  await page.waitForFunction(() => window.__GAME_STATE__?.ready === true, null, { timeout: 20000 });
  await sleep(250);
};
const toScreen = async (wx, wy) => {
  const b = await page.evaluate(() => document.querySelector('canvas').getBoundingClientRect().toJSON());
  const q = await page.evaluate(([x, y]) => (window.__GAME_STATE__.paused ? { x, y } : window.__GAME_TEST__.proj(x, y)), [wx, wy]); return { x: b.left + (q.x * b.width) / 800, y: b.top + (q.y * b.height) / 568 };   // 3/4 view
};
const aimAt = async (wx, wy) => { const p = await toScreen(wx, wy); await page.mouse.move(p.x, p.y); await sleep(40); };
const clickAt = async (wx, wy, button = 'left') => { const p = await toScreen(wx, wy); await page.mouse.click(p.x, p.y, { button }); await sleep(60); };
const fresh = (px, py) => H((g, x, y) => { g.reset(); g.setEnemyChase(false); g.clearEnemies(); g.teleportPlayer(x, y); }, px, py);
// backpack panel layout (see buildBagPanel): 6-column grid of 78px cells, 4 hotkey slots below
const stackPos = (i) => ({ x: 146 + (i % 6) * 86 + 39, y: 80 + Math.floor(i / 6) * 86 + 39 });
const hotPos = (i) => ({ x: 400 + (i - 1.5) * 98, y: 310 });

try {
  await load('mode=feel&weapon=quill');
  const T = (await S()).tuning;
  const ST = T.stamina, IT = T.items;

  // ================================================================ HUD
  let s = await S();
  check('HUD: a stamina bar sits under the hearts, full at the start; 4 hotkey slots are always visible', s.items.hud.staminaBarVisible && s.items.hud.staminaFrac > 0.99 && s.items.hud.slotsVisible === 4 && s.stamina.max === ST.max, `frac ${f(s.items.hud.staminaFrac)}, slots ${s.items.hud.slotsVisible}`);

  // ================================================================ drain / regen
  await fresh(96, 400);
  await H((g) => g.setStamina(60));
  let a = await S();
  await page.keyboard.down('KeyD'); await sleep(1500); await page.keyboard.up('KeyD');
  let b = await S();
  const drained = a.stamina.value - b.stamina.value;
  check(`walking drains stamina slowly (~${ST.walkDrainPerSec}/s) and never regenerates while moving`, drained > ST.walkDrainPerSec * 1.5 * 0.55 && drained < ST.walkDrainPerSec * 1.5 * 1.6 + 0.5, `-${f(drained)} in 1.5s`);
  const v0 = (await S()).stamina.value;
  await sleep(150);
  const v1 = (await S()).stamina.value;
  check(`after moving stops, regeneration waits ~${ST.regenDelayMs}ms`, near(v0, v1, 0.6), `${f(v0)} -> ${f(v1)} within the delay`);
  await sleep(1200);
  const v2 = (await S()).stamina.value;
  check('then stamina regenerates quickly while standing still', v2 - v1 > ST.regenPerSec * 0.5, `${f(v1)} -> ${f(v2)} in 1.2s`);

  // ================================================================ costs
  async function costOf(weapon, action) {
    await load(`mode=feel&weapon=${weapon}`);
    await fresh(200, 400);
    await H((g) => g.setStamina(100));
    await aimAt(600, 400);
    const before = (await S()).stamina.spent;
    await action();
    await sleep(60);
    const st = await S();
    return { spent: st.stamina.spent - before, st };
  }
  let r = await costOf('quill', () => page.keyboard.press('KeyJ'));
  check(`primary attack costs stamina (quill swing ${ST.costs.quill})`, near(r.spent, ST.costs.quill, 0.05) && r.st.attack.swings === 1, `${f(r.spent)}`);
  r = await costOf('tome', () => page.keyboard.press('KeyJ'));
  check(`heavier weapon costs more (tome swing ${ST.costs.tome})`, near(r.spent, ST.costs.tome, 0.05), `${f(r.spent)}`);
  r = await costOf('pen', () => page.keyboard.press('KeyJ'));
  check(`pen shot costs ${ST.costs.pen}`, near(r.spent, ST.costs.pen, 0.05), `${f(r.spent)}`);
  r = await costOf('quill', async () => { for (let i = 0; i < 3; i++) { await page.keyboard.press('KeyJ'); await sleep(260); } });
  check(`quill combo: two normal swings + the finisher cost ${ST.costs.quill}+${ST.costs.quill}+${ST.costs.quillFinisher}`, near(r.spent, 2 * ST.costs.quill + ST.costs.quillFinisher, 0.1), `${f(r.spent)}`);
  r = await costOf('quill', () => page.keyboard.press('KeyK'));
  check(`secondary costs: quill thrust ${ST.costs.thrust}`, near(r.spent, ST.costs.thrust, 0.5), `${f(r.spent)}`);
  r = await costOf('tome', () => page.keyboard.press('KeyK'));
  check(`secondary costs: tome slam ${ST.costs.slam} (paid when the charge starts)`, near(r.spent, ST.costs.slam, 0.5), `${f(r.spent)}`);
  // a slam charge cancelled by a dodge gives the stamina back
  await fresh(200, 400);
  await H((g) => g.setStamina(100));
  await page.keyboard.down('KeyK'); await sleep(150);
  const charging = await S();
  await page.keyboard.press('Space'); await sleep(120);
  const afterCancel = await S();
  await page.keyboard.up('KeyK');
  check('cancelling a slam charge by dodging refunds the slam cost (only the dodge is paid)', charging.secondary.state === 'charge' && afterCancel.secondary.state === 'none' && afterCancel.stamina.value > 100 - ST.costs.dodge - 4 && afterCancel.stamina.value < 100 - ST.costs.dodge + 6, `value ${f(afterCancel.stamina.value)}`);
  r = await costOf('pen', () => page.keyboard.press('KeyK'));
  check(`secondary costs: pen spread ${ST.costs.spread}`, near(r.spent, ST.costs.spread, 0.5), `${f(r.spent)}`);
  r = await costOf('quill', () => page.keyboard.press('Space'));
  check(`dodge costs ${ST.costs.dodge}`, near(r.spent, ST.costs.dodge, 0.5) && r.st.player.state === 'dodge', `${f(r.spent)}, state ${r.st.player.state}`);

  // card: 輕盈紙張 cuts stamina costs by 10%
  await load('mode=feel&weapon=quill');
  await fresh(200, 400);
  await H((g) => g.giveCard('light_paper'));
  await H((g) => g.setStamina(100));
  const sp0 = (await S()).stamina.spent;
  await page.keyboard.press('KeyJ'); await sleep(60);
  const lp = await S();
  check('card 輕盈紙張: stamina costs −10%', near(lp.stamina.costMult, 0.9, 0.001) && near(lp.stamina.spent - sp0, ST.costs.quill * 0.9, 0.05), `mult ${lp.stamina.costMult}, swing ${f(lp.stamina.spent - sp0)}`);

  // ================================================================ low stamina: slower, never locked, clear feedback
  await load('mode=feel&weapon=quill');
  await fresh(96, 300);
  await H((g) => g.setStamina(100));
  await page.keyboard.down('KeyD'); await sleep(650);
  const fast = (await S()).player.vx;
  await page.keyboard.up('KeyD'); await sleep(400);
  await fresh(96, 300);
  await H((g) => g.setStamina(0));
  let ex = await S();
  check('at 0 stamina the player is "exhausted" (bar turns red, state exposed)', ex.stamina.exhausted && ex.stamina.value < 1);
  await page.keyboard.down('KeyD'); await sleep(650);
  ex = await S();
  await page.keyboard.up('KeyD');
  check(`exhausted: movement is slower (×${ST.exhaustedMoveMult}) but never locked`, ex.player.vx > 40 && ex.player.vx < fast * (ST.exhaustedMoveMult + 0.1) && ex.player.vx > fast * (ST.exhaustedMoveMult - 0.12), `vx ${f(ex.player.vx)} vs normal ${f(fast)}`);
  await sleep(300);
  // attack that can't be afforded: visible feedback, no swing, no silent eat
  await fresh(200, 400);
  await H((g) => g.setStamina(1));
  const sw0 = (await S()).attack.swings;
  await aimAt(600, 400);
  await page.keyboard.press('KeyJ');
  ex = await S();
  check('an unaffordable attack gets feedback (bar flash + denied counter) instead of silently vanishing, and does not swing', ex.attack.swings === sw0 && ex.stamina.flashMs > 0 && ex.stamina.denied >= 1, `flash ${f(ex.stamina.flashMs)}ms, denied ${ex.stamina.denied}`);
  const den0 = ex.stamina.denied;
  await H((g) => g.setStamina(1));
  await page.mouse.move(...Object.values(await toScreen(600, 400)));
  await page.mouse.down(); await sleep(1100); await page.mouse.up();
  ex = await S();
  check('holding the mouse at low stamina does not spam feedback (throttled) and eventually attacks again as it regenerates', ex.stamina.denied - den0 <= 4 && ex.attack.swings > sw0, `denied +${ex.stamina.denied - den0}, swings ${ex.attack.swings - sw0}`);
  // unaffordable dodge
  await fresh(200, 400);
  await H((g, v) => g.setStamina(v), ST.costs.dodge - 3);
  const d0 = (await S()).stamina.denied;
  await page.keyboard.press('Space');
  ex = await S();
  check('an unaffordable dodge is refused with feedback (no roll)', ex.player.state !== 'dodge' && ex.stamina.denied === d0 + 1 && ex.stamina.flashMs > 0, `state ${ex.player.state}, denied +${ex.stamina.denied - d0}`);
  await page.screenshot({ path: `${OUT}/m26-exhausted.png` });
  // resting recovers
  await fresh(200, 400);
  await H((g) => g.setStamina(0));
  await sleep(ST.regenDelayMs + 800);
  ex = await S();
  check('resting a moment while exhausted recovers (exhausted flag clears at the recovery threshold)', !ex.stamina.exhausted && ex.stamina.value >= ST.exhaustRecover, `value ${f(ex.stamina.value)}`);

  // ================================================================ floor 1 should rarely bottom out
  const ex1 = [];
  for (const seed of [11, 12, 13, 14]) {
    await load(`seed=${seed}&weapon=quill`);
    const res = await page.evaluate(async () => {
      const g = window.__GAME_TEST__;
      g.god(true); g.bot(true);
      const rooms = window.__GAME_STATE__.dungeon.rooms.filter((r) => r.type === 'combat').slice(0, 4);
      let ms = 0, exh = 0, rooms0 = 0;
      for (const rm of rooms) {
        g.gotoRoom(rm.id);
        await new Promise((r) => setTimeout(r, 40));
        const e0 = window.__GAME_STATE__.stamina.exhaustedMs;
        const sim = g.simulate(60000, 'cleared');
        const e1 = window.__GAME_STATE__.stamina.exhaustedMs;
        ms += sim.elapsedMs; exh += e1 - e0; if (e1 - e0 > 0) rooms0++;
        g.setStamina(100);
      }
      g.bot(false);
      return { ms, exh, rooms: rooms.length, rooms0 };
    });
    ex1.push(res);
  }
  const tot = ex1.reduce((x, y) => x + y.ms, 0), exh = ex1.reduce((x, y) => x + y.exh, 0), nr = ex1.reduce((x, y) => x + y.rooms, 0), nr0 = ex1.reduce((x, y) => x + y.rooms0, 0);
  check('normal play on floor 1 rarely bottoms out (bot, quill, 16 rooms: exhausted < 5% of fight time, < 1/4 of rooms)', exh / tot < 0.05 && nr0 / nr < 0.25, `${f((100 * exh) / tot)}% of ${f(tot / 1000)}s, ${nr0}/${nr} rooms`);

  // ================================================================ pickups + backpack (dungeon)
  await load('seed=4242');
  await H((g) => g.dropItem('stamina', 300, 300));
  await H((g) => g.dropItem('hp', 360, 300));
  s = await S();
  check('item drops lie on the ground and are listed', s.items.ground.length === 2);
  await H((g) => g.teleportPlayer(300, 300)); await sleep(150);
  s = await S();
  check('walking over an item picks it up into the backpack', s.items.backpack.length === 1 && s.items.backpack[0].id === 'stamina' && s.items.ground.length === 1, JSON.stringify(s.items.backpack));
  check('M2.13: potions do NOT take a number hotkey slot (they live on Q / E)', s.items.hotbar.every((h) => h.id === null) && s.items.quick.stamina === 1, JSON.stringify(s.items.hotbar));
  await H((g) => g.teleportPlayer(360, 300)); await sleep(150);
  s = await S();
  check('the second potion is in the backpack too; the ground is empty again', s.items.quick.hp === 1 && s.items.ground.length === 0);
  await H((g) => g.giveItem('cleanse_small', 1)); await sleep(60);
  s = await S();
  check('a new non-potion item type (cleanse) is auto-assigned to the first empty hotkey slot', s.items.hotbar[0].id === 'cleanse_small' && s.items.hotbar[1].id === null);
  await H((g) => g.giveItem('cleanse_all', 1)); await sleep(60);
  s = await S();
  check('the second non-potion type goes to slot 2', s.items.hotbar[1].id === 'cleanse_all');
  await H((g) => g.giveItem('cleanse_small', 1)); await sleep(60);
  s = await S();
  check('picking up more of the same type stacks (no new slot, same hotkey)', s.items.slotsUsed === 4 && s.items.hotbar[0].count === 2 && s.items.hotbar[2].id === null, `slots ${s.items.slotsUsed}`);

  // stack cap + slot limit
  await load('seed=4242');
  await H((g, cap) => { for (let i = 0; i < cap; i++) g.giveItem('hp'); }, IT.stackCap);
  s = await S();
  check(`a stack holds up to ${IT.stackCap}; the next unit starts a second slot`, s.items.slotsUsed === 1 && s.items.stacks.length === 1 && s.items.stacks[0].count === IT.stackCap);
  await H((g) => g.giveItem('hp'));
  s = await S();
  check('overflow units use another slot but are still one item (Q count)', s.items.slotsUsed === 2 && s.items.stacks.length === 2 && s.items.quick.hp === IT.stackCap + 1);
  await H((g, cap, slots) => { for (let i = 0; i < (slots - 2) * cap; i++) g.giveItem('stamina'); }, IT.stackCap, IT.backpackSlots);
  s = await S();
  const full = s.items.slotsUsed === IT.backpackSlots;
  const refused = await H((g) => g.giveItem('cleanse_small'));
  const refusedStack = await H((g, cap) => { let ok = true; for (let i = 0; i < cap + 2; i++) ok = g.giveItem('hp') && ok; return ok; }, IT.stackCap);
  check(`the backpack has ${IT.backpackSlots} slots: when full, a new type and further overflow are refused`, full && refused === false && refusedStack === false, `used ${s.items.slotsUsed}`);
  await H((g) => g.dropItem('cleanse_small', 400, 300)); await H((g) => g.teleportPlayer(400, 300)); await sleep(200);
  s = await S();
  check('a pickup that does not fit stays on the ground ("背包已滿")', s.items.ground.some((d) => d.itemId === 'cleanse_small') && !s.items.backpack.some((x) => x.id === 'cleanse_small'));

  // ================================================================ Q / E potions: use / cooldown / refuse
  await load('seed=4242');
  await H((g) => { g.giveItem('hp', 3); g.giveItem('stamina', 2); g.setHp(2); g.setStamina(30); });
  s = await S();
  check('Q / E slots show the backpack counts of the HP and stamina potions', s.items.quick.hp === 3 && s.items.quick.stamina === 2, JSON.stringify(s.items.quick));
  await page.keyboard.press('KeyQ'); await sleep(80);
  let u = await S();
  check(`Q uses the HP potion: +${IT.types.hp.amount} HP, one unit consumed`, u.player.hp === 2 + IT.types.hp.amount && u.items.quick.hp === 2 && u.items.uses === 1, `hp ${u.player.hp}`);
  check('using an item starts a short use cooldown', u.items.useCooldownMs > 0 && u.items.useCooldownMs <= IT.useCooldownMs);
  await page.keyboard.press('KeyQ'); await sleep(60);
  u = await S();
  check('pressing Q again during the cooldown does nothing (no spam)', u.items.quick.hp === 2 && u.items.uses === 1);
  await sleep(IT.useCooldownMs + 80);
  await page.keyboard.press('KeyE'); await sleep(80);
  u = await S();
  check(`E uses the stamina potion: +${IT.types.stamina.amount} stamina`, u.items.quick.stamina === 1 && u.stamina.value > 30 + IT.types.stamina.amount - 12, `stamina ${f(u.stamina.value)}`);
  await sleep(IT.useCooldownMs + 80);
  // refuse at full
  await H((g) => { g.setHp(5); });
  await page.keyboard.press('KeyQ'); await sleep(80);
  u = await S();
  check('Q at full HP is refused (item kept, feedback)', u.items.quick.hp === 2 && u.items.refused === 1 && u.player.hp === u.player.maxHp);
  await sleep(IT.useCooldownMs + 80);
  await H((g) => g.setStamina(100));
  await page.keyboard.press('KeyE'); await sleep(80);
  u = await S();
  check('E at full stamina is refused (item kept, feedback)', u.items.quick.stamina === 1 && u.items.refused === 2);
  await page.keyboard.press('Digit3'); await sleep(60);
  u = await S();
  check('an empty hotkey slot does nothing and does not crash', u.items.uses === 2 && u.items.refused === 2);
  // run out: Q with none left is refused; picking one up refills the Q slot
  await H((g) => { g.setHp(1); });
  await page.keyboard.press('KeyQ'); await sleep(IT.useCooldownMs + 80); await page.keyboard.press('KeyQ'); await sleep(80);
  u = await S();
  const usedAll = u.items.quick.hp === 0;
  await page.keyboard.press('KeyQ'); await sleep(80);
  u = await S();
  check('Q with no HP potion left uses nothing', usedAll && u.items.quick.hp === 0 && u.items.uses === 4, `hp left ${u.items.quick.hp}, uses ${u.items.uses}`);
  await H((g) => { g.giveItem('hp', 2); g.setHp(1); }); await sleep(60);
  await sleep(IT.useCooldownMs + 80);
  await page.keyboard.press('KeyQ'); await sleep(80);
  u = await S();
  check('the next HP potion picked up refills the Q slot automatically and Q works again', u.items.quick.hp === 1 && u.items.uses === 5, `left ${u.items.quick.hp}`);
  await page.keyboard.press('Digit1'); await sleep(60);
  u = await S();
  check('number keys no longer drink potions (potions are only on Q / E)', u.items.quick.hp === 1);
  await page.screenshot({ path: `${OUT}/m26-hud.png` });

  // ================================================================ card panel conflict: 1-3 pick cards while it is open, otherwise 1-4 use items
  await load('seed=4242');
  await H((g) => { g.giveItem('hp', 2); g.giveItem('cleanse_small', 1); g.setHp(2); g.openChoice(['sharp_edge', 'speed_read', 'hard_spine']); });
  await sleep(100);
  s = await S();
  check('card choice open: the game is paused', s.cards.choice.open && s.paused);
  await page.keyboard.press('Digit4'); await sleep(80);
  u = await S();
  check('while the card panel is open, key 4 does nothing (no item used, panel stays)', u.cards.choice.open && u.items.uses === 0 && u.items.quick.hp === 2);
  await sleep(350); await page.keyboard.press('Digit1'); await sleep(100); await page.keyboard.press('Enter'); await sleep(120);   // 2026-12-25: select, then confirm
  u = await S();
  check('key 1 + Enter picks the first card (and does NOT drink the item)', !u.cards.choice.open && u.cards.owned.length === 1 && u.items.uses === 0 && u.player.hp === 2 && u.items.quick.hp === 2, `owned ${u.cards.owned.length}, hp ${u.player.hp}`);
  await sleep(100);
  await page.keyboard.press('KeyQ'); await sleep(80);
  u = await S();
  check('right after the panel closes, Q uses the HP potion again', u.items.uses === 1 && u.player.hp === 2 + IT.types.hp.amount);
  await sleep(IT.useCooldownMs + 80);

  // ================================================================ backpack panel
  await load('seed=4242');
  await H((g) => { g.giveItem('hp', 3); g.giveItem('stamina', 2); g.giveItem('cleanse_small', 1); g.giveItem('cleanse_all', 1); g.setHp(2); g.setStamina(40); });
  await page.keyboard.press('KeyB'); await sleep(120);
  s = await S();
  check('B opens the backpack panel and pauses the game; it lists every stack', s.items.panelOpen && s.paused && s.items.stacks.length === 4);
  await page.screenshot({ path: `${OUT}/m26-backpack.png` });
  await page.keyboard.press('Digit1'); await sleep(80);
  u = await S();
  check('in the panel, key 1 without a selected item does not use anything', u.items.uses === 0 && u.player.hp === 2);
  // click-select the 4th stack (濃縮墨水) then key 1 assigns it to slot 1 (swap with the previous slot-1 item)
  await clickAt(stackPos(3).x, stackPos(3).y); await sleep(60);
  u = await S();
  check('clicking a stack selects it', u.items.selected === 'cleanse_all');
  await page.keyboard.press('Digit1'); await sleep(80);
  u = await S();
  check('select + key 1 assigns the item to hotkey 1 (swapping with its old slot)', u.items.hotbar[0].id === 'cleanse_all' && u.items.hotbar[1].id === 'cleanse_small', u.items.hotbar.map((h) => h.id).join(','));
  // drag the 提神書籤 stack (index 1) onto hotkey slot 4
  const from = await toScreen(stackPos(1).x, stackPos(1).y), to = await toScreen(hotPos(3).x, hotPos(3).y);
  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 }); await page.mouse.move(to.x, to.y, { steps: 4 }); await page.mouse.up(); await sleep(100);
  u = await S();
  check('dragging a stack onto a hotkey slot assigns it', u.items.hotbar[3].id === 'stamina', u.items.hotbar.map((h) => h.id).join(','));
  // right click a hotkey slot clears it
  await clickAt(hotPos(2).x, hotPos(2).y, 'right'); await sleep(60);
  u = await S();
  check('right click on a hotkey slot clears it', u.items.hotbar[2].id === null);
  // right click a stack uses it from inside the panel
  await clickAt(stackPos(0).x, stackPos(0).y, 'right'); await sleep(80);
  u = await S();
  check('right click on a stack uses one unit (panel stays open)', u.items.panelOpen && u.items.uses === 1 && u.player.hp === 2 + IT.types.hp.amount && u.items.backpack.find((x) => x.id === 'hp').count === 2, `hp ${u.player.hp}`);
  await page.screenshot({ path: `${OUT}/m26-backpack-assigned.png` });
  await page.keyboard.press('KeyI'); await sleep(100);
  u = await S();
  check('I closes the panel again (toggle) and the game resumes', !u.items.panelOpen && !u.paused);
  await page.keyboard.press('KeyB'); await sleep(80);
  await page.keyboard.press('Escape'); await sleep(80);
  u = await S();
  check('Esc closes the backpack panel', !u.items.panelOpen && !u.paused);

  await load('seed=4242&floors=2');
  await H((g) => g.setFloor(2));
  s = await S();
  await H((g, id) => g.gotoRoom(id), s.dungeon.rooms.find((q) => q.type === 'exit').id);
  s = await S();
  check('final room: a supply cache (stamina potion + HP potion) lies at the door before the 館長 fight', s.enemies.some((e) => e.type === 'boss') && s.items.ground.map((d) => d.itemId).sort().join() === 'hp,stamina', JSON.stringify(s.items.ground.map((d) => d.itemId)));

  // screenshot: HUD in a fight (stamina bar, hotbar, items on the ground)
  await load('seed=4242&weapon=quill');
  s = await S();
  await H((g, id) => g.gotoRoom(id), s.dungeon.rooms.find((q) => q.type === 'combat').id);
  await H((g) => { g.giveItem('hp', 2); g.giveItem('stamina', 3); g.giveItem('cleanse_small', 1); g.setHp(3); g.setStamina(34); g.dropItem('hp', 250, 330); g.dropItem('stamina', 560, 340); g.dropItem('cleanse_small', 400, 380); });
  await sleep(900);
  await page.screenshot({ path: `${OUT}/m26-hud-combat.png` });

  // ================================================================ seeded supply in the dungeon
  const supply = async (seed) => {
    await load(`seed=${seed}`);
    return page.evaluate(async () => {
      const g = window.__GAME_TEST__;
      const rooms = window.__GAME_STATE__.dungeon.rooms.filter((r) => r.type === 'combat' || r.type === 'treasure');
      const out = [];
      for (const rm of rooms) {
        g.gotoRoom(rm.id);
        await new Promise((r) => setTimeout(r, 30));
        const lying = window.__GAME_STATE__.items.ground.map((x) => x.itemId);
        let afterKill = lying.length;
        if (rm.type === 'combat') { g.killAllEnemies(); await new Promise((r) => setTimeout(r, 30)); afterKill = window.__GAME_STATE__.items.ground.length; }
        out.push({ type: rm.type, lying: lying.length, afterKill });
      }
      return out;
    });
  };
  let combatRooms = 0, clearDrops = 0, lyingC = 0, treasureRooms = 0, lyingT = 0;
  for (let seed = 21; seed <= 32; seed++) {
    for (const rm of await supply(seed)) {
      if (rm.type === 'combat') { combatRooms++; if (rm.afterKill > 0) clearDrops++; if (rm.lying > 0) lyingC++; } else { treasureRooms++; if (rm.lying > 0) lyingT++; }
    }
  }
  const rate = clearDrops / combatRooms;
  check(`consumables turn up along the way: ~${Math.round(IT.clearDropChance * 100)}% of cleared combat rooms drop one, some rooms have one lying around`, rate > 0.1 && rate < 0.5 && lyingC >= 1, `${clearDrops}/${combatRooms} drops, ${lyingC} lying (combat), ${lyingT}/${treasureRooms} (treasure)`);
  const d1 = JSON.stringify(await supply(25)), d2 = JSON.stringify(await supply(25));
  check('item supply is seeded: same seed, same items', d1 === d2);
} catch (err) {
  check('m2.6 playtest ran without exception', false, String(err?.stack ?? err));
} finally {
  await browser.close();
  if (server) await server.close();
}
check('no console errors / page errors (m2.6)', errors.length === 0, errors.slice(0, 5).join(' | '));
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} m2.6 checks passed. Screenshots in ${OUT}/`);
if (passed !== results.length) process.exitCode = 1;
