/** 異常狀態 (status effects): one data-driven definition list + a tiny container used by the player AND every enemy. */
import type { StatusId } from './tuning';
export type { StatusId } from './tuning';

export interface StatusDef { id: StatusId; name: string; icon: string; color: number; css: string; desc: string; playerOnly?: boolean }

export const STATUS_DEFS: StatusDef[] = [
  { id: 'burn', name: '燃燒', icon: '燃', color: 0xff7a1a, css: '#ff7a1a', desc: '持續受到火焰傷害；翻滾可以撲滅（玩家）' },
  { id: 'poison', name: '墨毒', icon: '毒', color: 0x7ad33a, css: '#7ad33a', desc: '持續受到毒傷，可疊最多 3 層，層數越多持續越久' },
  { id: 'slow', name: '浸墨', icon: '浸', color: 0x3a8cff, css: '#3a8cff', desc: '移動速度降低' },
  { id: 'stun', name: '暈眩', icon: '暈', color: 0xffe04a, css: '#ffe04a', desc: '短暫無法行動；結束後有一小段免疫時間' },
  { id: 'bleed', name: '流血', icon: '血', color: 0xd0243c, css: '#d0243c', desc: '移動時才會受傷；站著不動不會流血' },
  { id: 'weaken', name: '虛弱', icon: '弱', color: 0xa48ad0, css: '#a48ad0', desc: '造成的傷害降低 30%', playerOnly: true },
  { id: 'fatigue', name: '疲憊', icon: '疲', color: 0x4fd8c0, css: '#4fd8c0', desc: '體力回復速度大幅降低', playerOnly: true },
];
export const statusDef = (id: StatusId): StatusDef => STATUS_DEFS.find((s) => s.id === id)!;

export interface StatusEntry {
  id: StatusId;
  left: number;    // ms remaining
  total: number;   // ms the status started with (timer bar)
  stacks: number;
  power: number;   // status specific: burn dps, slow fraction, ...
  tick: number;    // ms until the next tick (DoTs)
  acc: number;     // accumulator (bleed distance)
}

/** The statuses currently on one creature. Pure data + timers; what a status DOES lives in the scene. */
export class StatusSet {
  list: StatusEntry[] = [];

  get(id: StatusId): StatusEntry | undefined { return this.list.find((s) => s.id === id); }
  has(id: StatusId): boolean { return this.list.some((s) => s.id === id); }
  left(id: StatusId): number { return this.get(id)?.left ?? 0; }

  /** Add or refresh. Duration never shrinks; power keeps the strongest; stacks grow up to maxStacks. Returns the entry and whether it is new. */
  apply(id: StatusId, ms: number, o: { power?: number; stacks?: number; maxStacks?: number; tickMs?: number } = {}): { entry: StatusEntry; fresh: boolean } {
    let e = this.get(id);
    const fresh = !e;
    if (!e) { e = { id, left: 0, total: 0, stacks: 0, power: 0, tick: o.tickMs ?? 0, acc: 0 }; this.list.push(e); }
    e.stacks = Math.min(o.maxStacks ?? 1, e.stacks + (o.stacks ?? 1));
    e.left = Math.max(e.left, ms);
    e.total = Math.max(e.total, e.left);
    e.power = Math.max(e.power, o.power ?? 0);
    if (fresh && o.tickMs) e.tick = o.tickMs;
    return { entry: e, fresh };
  }

  remove(id: StatusId): boolean {
    const n = this.list.length;
    this.list = this.list.filter((s) => s.id !== id);
    return this.list.length < n;
  }

  clear(ids?: StatusId[]): StatusId[] {
    const gone = this.list.filter((s) => !ids || ids.includes(s.id)).map((s) => s.id);
    this.list = this.list.filter((s) => ids && !ids.includes(s.id));
    return gone;
  }

  /** Count timers down. onTick is called once per elapsed tick interval (a DoT); expired entries are removed and returned. */
  update(dtMs: number, tickMsOf: (e: StatusEntry) => number, onTick: (e: StatusEntry) => void): StatusId[] {
    const expired: StatusId[] = [];
    for (const e of [...this.list]) {
      e.left = Math.max(0, e.left - dtMs);
      const tm = tickMsOf(e);
      if (tm > 0) {
        e.tick -= dtMs;
        if (e.tick <= 0) { e.tick += tm; onTick(e); } // the last tick lands on the frame the status runs out
      }
      if (e.left <= 0) { expired.push(e.id); this.list = this.list.filter((s) => s !== e); }
    }
    return expired;
  }
}
