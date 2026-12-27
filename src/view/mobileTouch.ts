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
body.wj-mobile { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; overscroll-behavior: none; touch-action: none; }
body.wj-mobile #topbar { display: none; }
body.wj-mobile #game { inset: 0; }
#wj-touch { position: fixed; inset: 0; z-index: 5; pointer-events: none; font-family: system-ui, "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif; touch-action: none; }
#wj-touch * { box-sizing: border-box; -webkit-user-select: none; user-select: none; -webkit-tap-highlight-color: transparent; touch-action: none; }
.wj-zone { position: absolute; pointer-events: auto; touch-action: none; }
.wj-joy { position: absolute; border-radius: 50%; pointer-events: none;
  background: radial-gradient(circle at 38% 34%, rgba(244,239,226,.62), rgba(220,201,162,.50) 70%, rgba(184,154,106,.55));
  border: 3px solid rgba(244,239,226,.85); box-shadow: 0 3px 0 rgba(58,40,27,.35), inset 0 0 0 2px rgba(201,162,74,.55), 0 6px 14px rgba(7,4,10,.35); }
.wj-joy::before { content: ''; position: absolute; inset: 14%; border-radius: 50%; border: 1.5px dashed rgba(90,64,40,.45); }
.wj-knob { position: absolute; border-radius: 50%; pointer-events: none;
  background: radial-gradient(circle at 36% 32%, #fbf6e8, #e9dcbf 62%, #cdb98f);
  border: 3px solid #f4efe2; box-shadow: 0 3px 0 #8a7048, 0 5px 10px rgba(7,4,10,.4), inset 0 0 0 2px rgba(201,162,74,.7); }
.wj-btn { position: absolute; pointer-events: auto; border-radius: 50%; display: flex; flex-direction: column; align-items: center; justify-content: center;
  color: #3a2a1a; font-weight: 700; line-height: 1.05; text-align: center; cursor: pointer;
  background: radial-gradient(circle at 36% 30%, rgba(251,246,232,.92), rgba(241,233,214,.86) 60%, rgba(220,201,162,.86));
  border: 3px solid rgba(244,239,226,.95); box-shadow: 0 3px 0 rgba(138,112,72,.75), 0 5px 10px rgba(7,4,10,.35), inset 0 0 0 2px rgba(201,162,74,.6); }
.wj-btn small { font-size: .62em; font-weight: 600; opacity: .8; }
.wj-btn.wj-down { transform: translateY(2px); box-shadow: 0 1px 0 rgba(138,112,72,.75), 0 2px 5px rgba(7,4,10,.35), inset 0 0 0 2px rgba(201,162,74,.9); filter: brightness(.95); }
.wj-btn.wj-attack { background: radial-gradient(circle at 36% 30%, rgba(250,240,205,.94), rgba(233,210,150,.9) 60%, rgba(201,162,74,.9)); }
.wj-btn.wj-empty { opacity: .55; }
.wj-mini { position: absolute; pointer-events: auto; border-radius: 9px; padding: 4px 8px; font-size: 12px; font-weight: 700; color: #3a2a1a; white-space: nowrap;
  background: rgba(241,233,214,.86); border: 2px solid rgba(244,239,226,.95); box-shadow: 0 2px 0 rgba(138,112,72,.7), 0 3px 6px rgba(7,4,10,.3); }
.wj-mini.wj-down { transform: translateY(1px); filter: brightness(.94); }
.wj-tools { position: absolute; display: flex; gap: 6px; pointer-events: none; }
.wj-tools .wj-mini { position: relative; }
#wj-deck { position: fixed; left: 0; right: 0; bottom: 0; z-index: 4; display: none; pointer-events: none;
  background: linear-gradient(#3b2a1d, #2a1d14); border-top: 3px solid #f1e9d6; box-shadow: inset 0 3px 0 rgba(201,162,74,.45); }
body.wj-mobile.wj-portrait #wj-deck { display: block; }
#wj-rotate { position: fixed; z-index: 6; left: 50%; transform: translateX(-50%); top: calc(env(safe-area-inset-top, 0px) + 6px); display: none;
  font-size: 12px; font-weight: 700; color: #3a2a1a; padding: 5px 10px; border-radius: 9px; background: rgba(241,233,214,.94); border: 2px solid #f4efe2;
  box-shadow: 0 2px 0 rgba(138,112,72,.7); }
#wj-rotate button { margin-left: 8px; border: 0; background: transparent; font-weight: 700; color: #5a4028; font-size: 13px; }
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
      tools.style.left = '10px'; tools.style.top = cr.top >= 44 ? `${Math.max(6, cr.top - 40)}px` : `${deckTop + 8}px`; tools.style.right = 'auto';
      if (cr.top < 44) { const py2 = deckTop + 44; for (const id of ['potionHp', 'potionSt', 'interact']) { const b = this.btns.get(id)!; b.style.top = `${py2}px`; } }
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
