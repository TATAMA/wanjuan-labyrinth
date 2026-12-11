/** 消耗品 (consumables) and the 背包 (backpack): data-driven item list, seeded rolls and a stacking backpack. */
import doc from './data/items.json';
import type { Rng } from './dungeon/rng';

export type ItemKind = 'hp' | 'stamina' | 'cleanse';
export interface ItemDef { id: string; name: string; icon: string; kind: ItemKind; color: string; flavor: string }
export interface ItemTuning { amount: number; weight: number; minFloor: number; cleanse?: 'dot' | 'all' }

export const ITEMS: ItemDef[] = doc.items as ItemDef[];
export const itemById = (id: string): ItemDef | undefined => ITEMS.find((i) => i.id === id);
export const HOTBAR_SLOTS = 4;
export const cssToInt = (c: string): number => parseInt(c.replace('#', ''), 16);

/** Weighted item id for this floor (types with minFloor above the floor are not rolled). */
export function rollItemId(rng: Rng, types: Record<string, ItemTuning>, floor: number): string {
  const pool = ITEMS.filter((i) => types[i.id] && types[i.id].minFloor <= floor && types[i.id].weight > 0);
  const total = pool.reduce((a, i) => a + types[i.id].weight, 0);
  let r = rng() * total;
  for (const i of pool) { r -= types[i.id].weight; if (r < 0) return i.id; }
  return pool[pool.length - 1].id;
}

export function itemEffectText(def: ItemDef, amount: number, cleanse?: 'dot' | 'all'): string {
  if (def.kind === 'cleanse') return cleanse === 'all' ? '清除全部負面狀態，並在短時間內免疫新的狀態' : '清除燃燒、墨毒、流血';
  return def.kind === 'hp' ? `回復 ${amount} 點生命` : `回復 ${amount} 點體力`;
}

/** Limited slots; each slot holds up to `cap` of ONE item type (a type with more than `cap` units takes several slots). */
export class Backpack {
  counts = new Map<string, number>();
  constructor(public slots = 12, public cap = 6) {}
  count(id: string): number { return this.counts.get(id) ?? 0; }
  slotsUsed(): number { let n = 0; for (const c of this.counts.values()) n += Math.ceil(c / this.cap); return n; }
  canAdd(id: string, n = 1): boolean {
    const cur = this.count(id);
    return this.slotsUsed() - Math.ceil(cur / this.cap) + Math.ceil((cur + n) / this.cap) <= this.slots;
  }
  add(id: string, n = 1): boolean {
    if (!this.canAdd(id, n)) return false;
    this.counts.set(id, this.count(id) + n);
    return true;
  }
  take(id: string): boolean {
    const c = this.count(id);
    if (c <= 0) return false;
    if (c === 1) this.counts.delete(id); else this.counts.set(id, c - 1);
    return true;
  }
  clear(): void { this.counts.clear(); }
  /** One entry per occupied slot, in pickup order. */
  stacks(): Array<{ id: string; count: number }> {
    const out: Array<{ id: string; count: number }> = [];
    for (const [id, c] of this.counts) for (let left = c; left > 0; left -= this.cap) out.push({ id, count: Math.min(this.cap, left) });
    return out;
  }
}
