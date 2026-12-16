/**
 * Movement keys (WASD / arrows), tracked by physical key (event.code) on window in the capture phase.
 * Why not Phaser's Key.isDown: Phaser's keyboard manager drops any key event whose defaultPrevented is set, and some
 * environments deliver key events with keyCode 229. Either way a keyup can be lost and the key stays "down" forever
 * (the cat keeps walking and ignores direction changes). Tracking by code on window sees every keyup, wherever focus is.
 * Held keys are cleared on window blur, page hide and when the tab becomes hidden. Opposite keys: the most recently
 * pressed one wins, so a direction change is instant even if the other key is still held.
 */
const DIR: Record<string, [axis: 'x' | 'y', sign: number]> = {
  KeyA: ['x', -1], ArrowLeft: ['x', -1], KeyD: ['x', 1], ArrowRight: ['x', 1],
  KeyW: ['y', -1], ArrowUp: ['y', -1], KeyS: ['y', 1], ArrowDown: ['y', 1],
};
const KEY_FALLBACK: Record<string, string> = { a: 'KeyA', d: 'KeyD', w: 'KeyW', s: 'KeyS', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight', arrowup: 'ArrowUp', arrowdown: 'ArrowDown' };

export class MoveKeys {
  /** Space presses seen by this tracker (independent of Phaser), consumed by the scene as a fallback dodge trigger. */
  spacePresses = 0;
  spaceDown = false;
  private held = new Map<string, number>();   // code -> press order
  private order = 0;
  private target: Window;
  constructor(target: Window = window) {
    this.target = target;
    const opts = { capture: true } as const;
    target.addEventListener('keydown', this.onDown, opts);
    target.addEventListener('keyup', this.onUp, opts);
    target.addEventListener('blur', this.clear);
    target.addEventListener('pagehide', this.clear);
    target.document.addEventListener('visibilitychange', () => { if (target.document.hidden) this.clear(); });
  }
  private codeOf(e: KeyboardEvent): string | null {
    if (e.code && DIR[e.code]) return e.code;
    return KEY_FALLBACK[(e.key ?? '').toLowerCase()] ?? null;
  }
  private onDown = (e: KeyboardEvent) => {
    if (e.code === 'Space' || e.key === ' ' || e.key === 'Spacebar') {
      if (!e.repeat && !this.spaceDown) { this.spaceDown = true; this.spacePresses++; }
      return;
    }
    const code = this.codeOf(e);
    if (!code || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    this.held.set(code, ++this.order);
  };
  private onUp = (e: KeyboardEvent) => {
    if (e.code === 'Space' || e.key === ' ' || e.key === 'Spacebar') { this.spaceDown = false; return; }
    const code = this.codeOf(e);
    if (code) this.held.delete(code);
  };
  clear = () => { this.held.clear(); this.spaceDown = false; };
  takeSpacePresses(): number { const n = this.spacePresses; this.spacePresses = 0; return n; }
  /** Raw axes -1 / 0 / 1; on each axis the most recently pressed held key decides. */
  dir(): { x: number; y: number } {
    const best = { x: [0, 0], y: [0, 0] } as Record<'x' | 'y', [order: number, sign: number]>;
    for (const [code, o] of this.held) { const [ax, sign] = DIR[code]; if (o > best[ax][0]) best[ax] = [o, sign]; }
    return { x: best.x[1], y: best.y[1] };
  }
  heldCodes(): string[] { return [...this.held.keys()]; }
}
