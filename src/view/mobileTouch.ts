/**
 * Mobile / touch web mode (2026-12-27): virtual joystick + papercraft touch buttons on the same web build.
 * Enabled on touch-primary devices or with ?mobile=1; ?mobile=0 forces it off. Desktop keyboard / mouse play is untouched
 * (nothing here runs unless mobile mode is on). No red anywhere: red is reserved for enemy telegraphs.
 *  - landscape: semi-transparent controls float over the left / right letterbox margins beside the fitted canvas
 *  - portrait:  the canvas sits on top, a dedicated control deck below it (nothing covers the playfield)
 */

export interface MobileHost {
  /** Analog joystick vector, each axis -1..1 (0,0 = released). */
  move(x: number, y: number): void;
  attack(down: boolean): void;
  secondary(down: boolean): void;
  dodge(): void;
  cycle(): void;
  potion(kind: 'hp' | 'stamina'): void;
  interact(): void;
  panel(which: 'tab' | 'codex' | 'bag'): void;
  help(): void;
  status(): { hpPotions: number; staminaPotions: number; wheelSel: number; paused: boolean };
}

/** ?mobile=1 forces on, ?mobile=0 forces off; otherwise touch-primary devices (coarse pointer, or a touch screen on a phone-sized viewport). */
export function detectMobileMode(): boolean {
  if (typeof window === 'undefined') return false;
  const q = new URLSearchParams(location.search).get('mobile');
  if (q === '0') return false;
  if (q === '1') return true;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const touch = (navigator.maxTouchPoints ?? 0) > 0;
  const small = Math.min(window.innerWidth, window.innerHeight) <= 820;
  const mobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || ((navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData?.mobile ?? false);
  return coarse || (touch && (small || mobileUa));
}

const CSS = `
body.wj-mobile { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; overscroll-behavior: none; touch-action: none; background: #b98d5c; }
body.wj-mobile #topbar { display: none; }
body.wj-mobile #game { inset: 0; }
#wj-touch { position: fixed; inset: 0; z-index: 5; pointer-events: none; font-family: "PingFang TC", "Hiragino Maru Gothic ProN", "Yuanti TC", "Noto Sans TC", "Noto Sans CJK TC", "Microsoft JhengHei", ui-rounded, system-ui, sans-serif; touch-action: none; }
#wj-touch * { box-sizing: border-box; -webkit-user-select: none; user-select: none; -webkit-tap-highlight-color: transparent; touch-action: none; }
.wj-zone { position: absolute; pointer-events: auto; touch-action: none; }
/* Paper Mario die-cut craft joystick base + cream sticker knob */
.wj-joy {
  position: absolute; border-radius: 50%; pointer-events: none;
  background: #eadbc0;
  border: 6px solid #f4efe2;
  box-shadow: 0 0 0 2.6px #3a2518, 4px 6px 0 rgba(24,16,10,.42), inset 0 0 0 2.4px #3a2518;
}
.wj-joy::before {
  content: ''; position: absolute; inset: 15%; border-radius: 50%;
  border: 2px dashed rgba(58,37,24,.38);
}
.wj-knob {
  position: absolute; border-radius: 50%; pointer-events: none;
  background: #fdf6e6;
  border: 5px solid #f4efe2;
  box-shadow: inset 0 0 0 2.8px #3a2518, 0 3px 0 #c2a77d, 4px 6px 0 rgba(24,16,10,.4);
}
/* Paper Mario die-cut circular sticker buttons: flat warm paper fills, thick cream outer edge, crisp espresso inner ring, down-right drop shadow */
.wj-btn {
  position: absolute; pointer-events: auto; border-radius: 50%;
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  color: #2d1b10; font-weight: 800; line-height: 1.05; text-align: center; cursor: pointer;
  background: transparent;
  border: 6px solid transparent;
  isolation: isolate;
}
/* sticker face lives on a pseudo-element so the tilt never changes the button's hit / layout box */
.wj-btn::before {
  content: ''; position: absolute; inset: -6px; border-radius: 50%; z-index: -1; pointer-events: none;
  background: var(--wj-face, #fdf6e6);
  border: 6px solid #f4efe2;
  box-shadow: inset 0 0 0 2.8px #3a2518, inset 0 -5px 0 rgba(58,37,24,.14), 4px 6px 0 rgba(24,16,10,.42);
  transform: rotate(var(--wj-tilt, 0deg));
}
.wj-btn small { font-size: .62em; font-weight: 700; opacity: .82; margin-top: 1px; }
.wj-btn.wj-down {
  transform: translate(2px, 2px);
}
.wj-btn.wj-down::before {
  box-shadow: inset 0 0 0 2.8px #3a2518, 1px 2px 0 rgba(24,16,10,.4);
  filter: brightness(.95);
}
/* Accent sticker colours (strictly NO RED) */
.wj-btn.wj-attack { --wj-face: #f6bf45; color: #2d1b10; --wj-tilt: 3deg; }
.wj-btn[data-btn="secondary"] { --wj-face: #62d8cb; color: #143330; --wj-tilt: -3deg; }
.wj-btn[data-btn="dodge"] { --wj-face: #c9f0ea; color: #16443f; --wj-tilt: 2.5deg; }
.wj-btn[data-btn="cycle"] { --wj-face: #fdf6e6; color: #2d1b10; --wj-tilt: -2.5deg; }
.wj-btn[data-btn="interact"] { --wj-face: #ffe49c; color: #3a2518; --wj-tilt: 3deg; }
.wj-btn[data-btn="potionHp"] { --wj-face: #b3efe7; color: #124640; --wj-tilt: -3deg; }
.wj-btn[data-btn="potionSt"] { --wj-face: #c2f0cd; color: #174a26; --wj-tilt: 2.5deg; }
.wj-btn.wj-empty { opacity: .52; filter: saturate(.45); }
/* Top paper tab pills (卡冊 / 背包 / 圖鑑 / 說明 / 全螢幕) */
.wj-mini {
  position: absolute; pointer-events: auto; border-radius: 10px; padding: 4px 10px;
  font-size: 12px; font-weight: 800; color: #2d1b10; white-space: nowrap;
  isolation: isolate;
  background: transparent;
  border: 4px solid transparent;
}
.wj-mini::before {
  content: ''; position: absolute; inset: -4px; border-radius: 12px; z-index: -1; pointer-events: none;
  background: #fdf6e6;
  border: 4px solid #f4efe2;
  box-shadow: inset 0 0 0 2.2px #3a2518, inset 0 -3px 0 rgba(58,37,24,.12), 3px 4px 0 rgba(24,16,10,.4);
  transform: rotate(var(--wj-tilt, 0deg));
}
.wj-tools .wj-mini:nth-child(odd) { --wj-tilt: -2.5deg; }
.wj-tools .wj-mini:nth-child(even) { --wj-tilt: 2.5deg; }
.wj-mini.wj-down { transform: translate(1px, 1px); box-shadow: inset 0 0 0 1.8px #3a2518, 1px 1px 0 rgba(24,16,10,.32); }
.wj-tools { position: absolute; display: flex; gap: 6px; pointer-events: none; }
.wj-tools .wj-mini { position: relative; }
/* Portrait craft-cardboard control deck */
#wj-deck {
  position: fixed; left: 0; right: 0; bottom: 0; z-index: 4; display: none; pointer-events: none;
  background: repeating-linear-gradient(-45deg, #c29563, #c29563 12px, #ba8d5b 12px, #ba8d5b 24px);
  border-top: 4px solid #f8f3e6;
  box-shadow: inset 0 2px 0 #3a2518, inset 0 6px 0 rgba(248,243,230,.35);
}
body.wj-mobile.wj-portrait #wj-deck { display: block; }
#wj-rotate {
  position: fixed; z-index: 6; left: 50%; transform: translateX(-50%); top: calc(env(safe-area-inset-top, 0px) + 6px); display: none;
  font-size: 12px; font-weight: 800; color: #2d1b10; padding: 5px 12px; border-radius: 10px;
  background: #fbf5e6; border: 3px solid #f8f3e6;
  box-shadow: inset 0 0 0 1.8px #3a2518, 2px 3px 0 rgba(24,16,10,.32);
}
#wj-rotate button { margin-left: 8px; border: 0; background: transparent; font-weight: 800; color: #3a2518; font-size: 13px; cursor: pointer; }
`;

type Btn = HTMLElement;

export class MobileTouch {
  readonly enabled: boolean;
  private host: MobileHost | null = null;
  private root!: HTMLDivElement;
  private joyZone!: HTMLDivElement;
  private base!: HTMLDivElement;
  private knob!: HTMLDivElement;
  private deck!: HTMLDivElement;
  private rotate!: HTMLDivElement;
  private rotateDismissed = false;
  private btns = new Map<string, Btn>();
  private joyId: number | null = null;
  private joyCenter = { x: 0, y: 0 };
  private joyHome = { x: 0, y: 0 };
  private radius = 50;
  private vec = { x: 0, y: 0 };
  private portrait = false;
  private refreshScale: () => void = () => {};
  private statusTimer = 0;

  constructor() {
    this.enabled = detectMobileMode();
    if (!this.enabled) return;
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    document.body.classList.add('wj-mobile');
    this.build();
    this.layout();
    window.addEventListener('resize', () => this.layout());
    window.addEventListener('orientationchange', () => setTimeout(() => this.layout(), 120));
    const clear = () => this.releaseAll();
    window.addEventListener('blur', clear);
    window.addEventListener('pagehide', clear);
    document.addEventListener('visibilitychange', () => { if (document.hidden) clear(); });
    // no pinch zoom / gesture zoom / long-press menu during play
    const stop = (e: Event) => e.preventDefault();
    document.addEventListener('gesturestart', stop);
    document.addEventListener('contextmenu', stop);
    document.addEventListener('touchmove', (e: TouchEvent) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
  }

  attach(host: MobileHost, refreshScale: () => void): void {
    if (!this.enabled) return;
    this.host = host;
    this.refreshScale = refreshScale;
    this.layout();
    window.clearInterval(this.statusTimer);
    this.statusTimer = window.setInterval(() => this.refreshStatus(), 200);
  }

  vector(): { x: number; y: number } { return { ...this.vec }; }
  isPortrait(): boolean { return this.portrait; }

  private mk<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent: HTMLElement, text = ''): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    el.className = cls;
    if (text) el.innerHTML = text;
    parent.appendChild(el);
    return el;
  }

  private build(): void {
    this.deck = this.mk('div', '', document.body);
    this.deck.id = 'wj-deck';
    this.root = this.mk('div', '', document.body);
    this.root.id = 'wj-touch';
    this.joyZone = this.mk('div', 'wj-zone', this.root);
    this.joyZone.id = 'wj-joyzone';
    this.base = this.mk('div', 'wj-joy', this.root);
    this.knob = this.mk('div', 'wj-knob', this.root);
    const defs: Array<[string, string, string]> = [
      ['attack', 'wj-btn wj-attack', '攻擊'],
      ['secondary', 'wj-btn', '副攻<small>技</small>'],
      ['dodge', 'wj-btn', '閃避'],
      ['cycle', 'wj-btn', '切換'],
      ['potionHp', 'wj-btn', 'Q<small>回血</small>'],
      ['potionSt', 'wj-btn', 'E<small>提神</small>'],
      ['interact', 'wj-btn', '互動'],
    ];
    for (const [id, cls, label] of defs) {
      const b = this.mk('div', cls, this.root, label);
      b.dataset.btn = id;
      b.dataset.wj = id;
      b.setAttribute('role', 'button');
      this.btns.set(id, b);
      this.bindButton(id, b);
    }
    const tools = this.mk('div', 'wj-tools', this.root);
    tools.id = 'wj-tools';
    for (const [id, label] of [['binder', '卡冊'], ['bag', '背包'], ['codex', '圖鑑'], ['help', '說明'], ['fullscreen', '全螢幕']] as const) {
      const b = this.mk('div', 'wj-mini', tools, label);
      b.dataset.wj = id;
      b.setAttribute('role', 'button');
      this.btns.set(id, b);
      this.bindButton(id, b);
    }
    this.rotate = this.mk('div', '', document.body, '<span>直向也能玩；橫向畫面更大</span>');
    this.rotate.id = 'wj-rotate';
    const x = this.mk('button', '', this.rotate, '✕');
    x.addEventListener('click', () => { this.rotateDismissed = true; this.rotate.style.display = 'none'; });
    this.bindJoystick();
  }

  private bindButton(id: string, b: Btn): void {
    let pid: number | null = null;
    const press = (e: PointerEvent) => {
      e.preventDefault();
      if (pid !== null) return;
      pid = e.pointerId;
      b.classList.add('wj-down');
      try { b.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
      const h = this.host; if (!h) return;
      if (id === 'attack') h.attack(true);
      else if (id === 'secondary') h.secondary(true);
      else if (id === 'dodge') h.dodge();
      else if (id === 'cycle') h.cycle();
      else if (id === 'potionHp') h.potion('hp');
      else if (id === 'potionSt') h.potion('stamina');
      else if (id === 'interact') h.interact();
      else if (id === 'binder') h.panel('tab');
      else if (id === 'bag') h.panel('bag');
      else if (id === 'codex') h.panel('codex');
      else if (id === 'help') h.help();
      else if (id === 'fullscreen') this.fullscreen();
    };
    const release = (e: PointerEvent) => {
      if (pid === null || e.pointerId !== pid) return;
      pid = null;
      b.classList.remove('wj-down');
      if (id === 'attack') this.host?.attack(false);
      if (id === 'secondary') this.host?.secondary(false);
    };
    b.addEventListener('pointerdown', press);
    b.addEventListener('pointerup', release);
    b.addEventListener('pointercancel', release);
    b.addEventListener('lostpointercapture', release);
    (b as Btn & { wjRelease?: () => void }).wjRelease = () => { if (pid !== null) { pid = null; b.classList.remove('wj-down'); } };
  }

  private fullscreen(): void {
    const d = document as Document & { webkitFullscreenElement?: Element };
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    try {
      if (document.fullscreenElement || d.webkitFullscreenElement) void document.exitFullscreen?.();
      else if (el.requestFullscreen) void el.requestFullscreen().catch(() => {});
      else el.webkitRequestFullscreen?.();
    } catch { /* not supported (iPhone Safari): ignore */ }
  }

  private bindJoystick(): void {
    const z = this.joyZone;
    z.addEventListener('pointerdown', (e: PointerEvent) => {
      e.preventDefault();
      if (this.joyId !== null) return;
      this.joyId = e.pointerId;
      try { z.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
      const d = Math.hypot(e.clientX - this.joyHome.x, e.clientY - this.joyHome.y);
      // near the resting base: fixed base; elsewhere in the zone: floating base under the thumb
      this.joyCenter = d <= this.radius * 1.15 ? { ...this.joyHome } : { x: e.clientX, y: e.clientY };
      this.placeJoy();
      this.updateJoy(e.clientX, e.clientY);
    });
    const move = (e: PointerEvent) => { if (this.joyId !== null && e.pointerId === this.joyId) { e.preventDefault(); this.updateJoy(e.clientX, e.clientY); } };
    const end = (e: PointerEvent) => { if (this.joyId !== null && e.pointerId === this.joyId) this.releaseJoy(); };
    z.addEventListener('pointermove', move);
    window.addEventListener('pointermove', move);
    z.addEventListener('pointerup', end);
    z.addEventListener('pointercancel', end);
    z.addEventListener('lostpointercapture', end);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }

  private updateJoy(cx: number, cy: number): void {
    let dx = cx - this.joyCenter.x, dy = cy - this.joyCenter.y;
    const len = Math.hypot(dx, dy);
    if (len > this.radius) {   // drag beyond the ring drags a floating base along
      const k = (len - this.radius) / len;
      this.joyCenter.x += dx * k; this.joyCenter.y += dy * k;
      dx = cx - this.joyCenter.x; dy = cy - this.joyCenter.y;
    }
    const l = Math.hypot(dx, dy) / this.radius;
    const dead = 0.14;
    if (l < dead) this.vec = { x: 0, y: 0 };
    else {
      const m = Math.min(1, (l - dead) / (1 - dead));
      const n = Math.hypot(dx, dy) || 1;
      this.vec = { x: (dx / n) * m, y: (dy / n) * m };
    }
    this.placeJoy();
    this.host?.move(this.vec.x, this.vec.y);
  }

  private releaseJoy(): void {
    this.joyId = null;
    this.vec = { x: 0, y: 0 };
    this.joyCenter = { ...this.joyHome };
    this.placeJoy();
    this.host?.move(0, 0);
  }

  private releaseAll(): void {
    if (!this.enabled) return;
    this.releaseJoy();
    for (const b of this.btns.values()) (b as Btn & { wjRelease?: () => void }).wjRelease?.();
    this.host?.attack(false);
    this.host?.secondary(false);
  }

  private placeJoy(): void {
    const R = this.radius;
    this.base.style.left = `${this.joyCenter.x - R}px`; this.base.style.top = `${this.joyCenter.y - R}px`;
    this.base.style.width = this.base.style.height = `${R * 2}px`;
    const k = R * 0.46;
    this.knob.style.width = this.knob.style.height = `${k * 2}px`;
    this.knob.style.left = `${this.joyCenter.x + this.vec.x * R - k}px`;
    this.knob.style.top = `${this.joyCenter.y + this.vec.y * R - k}px`;
  }

  private setBtn(id: string, cx: number, cy: number, d: number, font: number): void {
    const b = this.btns.get(id)!;
    b.style.width = b.style.height = `${d}px`;
    b.style.left = `${cx - d / 2}px`; b.style.top = `${cy - d / 2}px`;
    b.style.fontSize = `${font}px`;
  }

  /** Recompute layout for the current orientation and canvas rect. */
  layout(): void {
    if (!this.enabled) return;
    const vw = window.innerWidth, vh = window.innerHeight;
    this.portrait = vh > vw;
    document.body.classList.toggle('wj-portrait', this.portrait);
    document.body.classList.toggle('wj-landscape', !this.portrait);
    const game = document.getElementById('game')!;
    const safeB = 0;
    if (this.portrait) {
      const deckH = Math.round(Math.max(230, Math.min(vh * 0.46, 400)));
      game.style.inset = `env(safe-area-inset-top, 0px) 0 ${deckH}px 0`;
      this.deck.style.height = `${deckH}px`;
    } else {
      game.style.inset = '0';
    }
    void safeB;
    this.releaseJoy();
    // wait a frame so Phaser re-fits the canvas, then place controls relative to the canvas rect
    requestAnimationFrame(() => { this.refreshScale(); requestAnimationFrame(() => this.place()); });
    setTimeout(() => { this.refreshScale(); this.place(); }, 150);
  }

  private place(): void {
    const vw = window.innerWidth, vh = window.innerHeight;
    const canvas = document.querySelector('canvas');
    const cr = canvas ? canvas.getBoundingClientRect() : { left: 0, right: vw, top: 0, bottom: vh, width: vw, height: vh } as DOMRect;
    const tools = document.getElementById('wj-tools')!;
    if (this.portrait) {
      const deckTop = this.deck.getBoundingClientRect().top || vh - 240;
      const deckH = vh - deckTop;
      const half = vw / 2;
      this.radius = Math.round(Math.min(62, deckH * 0.2, half * 0.3));
      this.joyHome = { x: Math.max(this.radius + 18, half * 0.5), y: deckTop + deckH * 0.56 };
      this.joyZone.style.left = '0px'; this.joyZone.style.top = `${deckTop}px`;
      this.joyZone.style.width = `${half + 6}px`; this.joyZone.style.height = `${deckH}px`;
      const A = Math.round(Math.min(92, deckH * 0.3, half * 0.44));
      const s = Math.round(A * 0.66), p = Math.round(A * 0.54);
      const ax = vw - A * 0.62 - 14, ay = deckTop + deckH - A * 0.62 - Math.max(12, deckH * 0.06);
      this.setBtn('attack', ax, ay, A, Math.round(A * 0.24));
      this.setBtn('dodge', ax - A * 0.98, ay + A * 0.08, s, Math.round(s * 0.27));
      this.setBtn('secondary', ax - A * 0.86, ay - A * 0.8, s, Math.round(s * 0.27));
      this.setBtn('cycle', ax - A * 0.1, ay - A * 1.02, s, Math.round(s * 0.27));
      const py = deckTop + Math.max(20, deckH * 0.1) + 4;
      this.setBtn('potionHp', half + p * 0.7 + 8, py, p, Math.round(p * 0.3));
      this.setBtn('potionSt', half + p * 1.85 + 14, py, p, Math.round(p * 0.3));
      this.setBtn('interact', half + p * 3.0 + 20, py, p, Math.round(p * 0.27));
      // tools sit in the free band above the canvas when there is room, otherwise at the deck's top-left
      // the portrait hint banner wraps to two lines on narrow phones: keep the tool row below it (or on the deck if no room)
      const hintB = this.rotateDismissed ? 0 : this.rotate.getBoundingClientRect().bottom;
      const toolsH = tools.getBoundingClientRect().height || 31;
      const above = Math.max(6, cr.top - 40, hintB > 0 ? hintB + 4 : 0);
      const fitsAbove = cr.top >= 44 && above + toolsH <= cr.top - 2;
      tools.style.left = '10px'; tools.style.top = fitsAbove ? `${above}px` : `${deckTop + 8}px`; tools.style.right = 'auto';
      if (!fitsAbove) { const py2 = deckTop + 44; for (const id of ['potionHp', 'potionSt', 'interact']) { const b = this.btns.get(id)!; b.style.top = `${py2}px`; } }
      this.rotate.style.display = this.rotateDismissed ? 'none' : 'block';
    } else {
      this.rotate.style.display = 'none';
      const leftM = Math.max(0, cr.left), rightM = Math.max(0, vw - cr.right);
      // left: joystick, anchored low in the left margin (may overlap the outer wall slightly on narrow margins)
      this.radius = Math.round(Math.max(40, Math.min(62, vh * 0.16, Math.max(leftM, 90) * 0.42)));
      const lx = leftM >= this.radius * 2 + 16 ? leftM / 2 : this.radius + 12;
      this.joyHome = { x: lx + 4, y: vh - this.radius - Math.max(14, vh * 0.08) };
      this.joyZone.style.left = '0px'; this.joyZone.style.top = '0px';
      this.joyZone.style.width = `${Math.max(leftM, this.radius * 2 + 20) + 24}px`; this.joyZone.style.height = `${vh}px`;
      // right cluster
      const rm = Math.max(rightM, 110);
      const A = Math.round(Math.max(62, Math.min(88, vh * 0.22, rm * 0.6)));
      const s = Math.round(A * 0.66), p = Math.round(A * 0.52);
      const ax = rightM >= A + 12 ? vw - rightM / 2 + A * 0.05 : vw - A * 0.62 - 10;
      const ay = vh - A * 0.66 - Math.max(12, vh * 0.06);
      this.setBtn('attack', ax, ay, A, Math.round(A * 0.24));
      this.setBtn('dodge', ax - A * 0.98, ay + A * 0.1, s, Math.round(s * 0.27));
      this.setBtn('secondary', ax - A * 0.92, ay - A * 0.78, s, Math.round(s * 0.27));
      this.setBtn('cycle', ax - A * 0.12, ay - A * 1.04, s, Math.round(s * 0.27));
      const topY = Math.max(p * 0.6 + 6, vh * 0.08);
      const px0 = rightM >= p * 3.4 ? vw - rightM + p * 0.6 : vw - p * 3.3;
      this.setBtn('potionHp', px0, topY + p * 0.9, p, Math.round(p * 0.3));
      this.setBtn('potionSt', px0, topY + p * 2.05, p, Math.round(p * 0.3));
      this.setBtn('interact', px0, topY + p * 3.2, p, Math.round(p * 0.27));
      // left margin wide enough: stack the small tools vertically in the top-left margin; otherwise a compact row
      tools.style.left = '8px'; tools.style.top = '6px'; tools.style.right = 'auto';
      tools.style.flexDirection = leftM >= 70 ? 'column' : 'row';
      tools.style.alignItems = 'flex-start';
    }
    if (this.joyId === null) this.joyCenter = { ...this.joyHome };
    this.placeJoy();
  }

  private refreshStatus(): void {
    const h = this.host; if (!h) return;
    const s = h.status();
    const q = this.btns.get('potionHp')!, e = this.btns.get('potionSt')!;
    q.innerHTML = `Q×${s.hpPotions}<small>回血</small>`;
    e.innerHTML = `E×${s.staminaPotions}<small>提神</small>`;
    q.classList.toggle('wj-empty', s.hpPotions <= 0);
    e.classList.toggle('wj-empty', s.staminaPotions <= 0);
    const c = this.btns.get('cycle')!;
    c.innerHTML = `切換<small>${s.wheelSel + 1}</small>`;
  }
}

export const mobileTouch = new MobileTouch();
