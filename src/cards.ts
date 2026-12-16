/** 書頁卡 (page cards): data-driven pool, seeded offers/drops, and stat aggregation. */
import doc from './data/cards.json';
import { hashString, mulberry32, type Rng } from './dungeon/rng';

export type Rarity = 'common' | 'rare' | 'legendary';

export interface CardEffect {
  dmgPct?: number; atkSpeedPct?: number; critChance?: number; maxHp?: number; moveSpeedPct?: number;
  dodgeCharges?: number; rangePct?: number; pierce?: number;
  burn?: { dps: number; durationMs: number };
  soak?: { slowPct: number; durationMs: number };
  trap?: { dmg: number; radius: number; durationMs: number; tickMs: number };
  healEveryKills?: number; thorns?: number; shieldPerRoom?: number; goldBonus?: number; dropBonus?: number;
  perCardDmgPct?: number; burnMult?: number; burnSpread?: number; iframeBonusMs?: number; critAfterDodge?: boolean;
  soakDmgPct?: number; trapRadiusMult?: number; chainKill?: { dmg: number; radius: number }; staminaCostPct?: number;
  statusResistPct?: number; venom?: { stacks: number };
  /** M3 weapon card (指定卡 only): carried into a run, the run starts with this weapon. */
  weapon?: string;
}

/** M3: 一般卡 (lost when the run ends) vs 指定卡 (kept forever in the 指定口袋 after a clear). */
export type CardKind = 'normal' | 'designated';
/** M3 categories (structure only): 法術 / 武器 / 道具 / 人物效果 / 地圖事件. */
export type CardCat = 'spell' | 'weapon' | 'item' | 'buff' | 'event';
export const CAT_LABEL: Record<CardCat, string> = { spell: '法術', weapon: '武器', item: '道具', buff: '人物效果', event: '地圖事件' };
/** Hotkey (主動) card: limited uses per run; each copy adds its uses. */
export interface CardActive { kind: 'push' | 'blast' | 'heal'; radius?: number; dmg?: number; amount?: number; uses: number }

export interface CardDef { id: string; no?: number; name: string; icon: string; rarity: Rarity; tags: string[]; desc: string; effect: CardEffect; kind?: CardKind; cat?: CardCat; active?: CardActive }
export interface SynergyDef { id: string; name: string; requires: string[][]; desc: string }

export const CARDS: CardDef[] = doc.cards as CardDef[];
export const SYNERGIES: SynergyDef[] = doc.synergies as SynergyDef[];
export const cardById = (id: string): CardDef | undefined => CARDS.find((c) => c.id === id);
export const isDesignated = (id: string): boolean => cardById(id)?.kind === 'designated';
export const cardCat = (c: CardDef): CardCat => c.cat ?? 'buff';
/** Cards that can show up inside a run (offers / drops). 指定卡 only come from the clear reward. */
export const RUN_CARDS: CardDef[] = CARDS.filter((c) => c.kind !== 'designated');
export const DESIGNATED_CARDS: CardDef[] = CARDS.filter((c) => c.kind === 'designated');

export const RARITY_COLOR: Record<Rarity, number> = { common: 0xc8c0a8, rare: 0x4aa3ff, legendary: 0xf4b400 };
export const RARITY_CSS: Record<Rarity, string> = { common: '#c8c0a8', rare: '#4aa3ff', legendary: '#f4b400' };
export const RARITY_LABEL: Record<Rarity, string> = { common: '普通', rare: '稀有', legendary: '傳說' };

export type Weights = Record<Rarity, number>;

/** Deterministic RNG for one reward roll: seed + floor + room + purpose. */
export function rewardRng(seed: number, floor: number, roomId: number, purpose: string): Rng {
  return mulberry32(hashString(`${seed}|${floor}|${roomId}|${purpose}`));
}

function weightedCard(rng: Rng, weights: Weights, exclude: Set<string>): string {
  const pool = RUN_CARDS.filter((c) => !exclude.has(c.id));
  const total = pool.reduce((a, c) => a + (weights[c.rarity] ?? 0), 0);
  let r = rng() * total;
  for (const c of pool) { r -= weights[c.rarity] ?? 0; if (r < 0) return c.id; }
  return pool[pool.length - 1].id;
}

/** "Pick 1 of 3": three distinct cards, weighted by rarity. Same seed/floor/room/source -> same offer. */
export function rollOffer(seed: number, floor: number, roomId: number, source: string, weights: Weights): string[] {
  const rng = rewardRng(seed, floor, roomId, `offer:${source}`);
  const out = new Set<string>();
  while (out.size < 3) out.add(weightedCard(rng, weights, out));
  return [...out];
}

/** Combat-room page drop: null or a card id. */
export function rollDrop(seed: number, floor: number, roomId: number, chance: number, weights: Weights): string | null {
  const rng = rewardRng(seed, floor, roomId, 'drop');
  if (rng() >= chance) return null;
  return weightedCard(rng, weights, new Set());
}

export interface CardStats {
  dmgMult: number; atkSpeedMult: number; crit: number; critMult: number; maxHpAdd: number; moveMult: number;
  dodgeCharges: number; rangeMult: number; pierce: number;
  burnDps: number; burnMs: number; burnMult: number; burnSpread: number;
  soakSlow: number; soakMs: number; soakDmgMult: number;
  trapDmg: number; trapRadius: number; trapMs: number; trapTick: number;
  healEvery: number; thorns: number; shieldPerRoom: number; goldBonus: number; dropBonus: number;
  iframeBonusMs: number; critAfterDodge: boolean; chainDmg: number; chainRadius: number; staminaCostMult: number;
  statusResist: number; venomStacks: number;
  synergies: string[];
}

export function activeSynergies(owned: Map<string, number>): string[] {
  return SYNERGIES.filter((s) => s.requires.every((group) => group.some((id) => (owned.get(id) ?? 0) > 0))).map((s) => s.id);
}

/** Fold the owned cards (id -> count) into one stats object. Stacks add up. */
export function computeStats(owned: Map<string, number>): CardStats {
  const s: CardStats = {
    dmgMult: 1, atkSpeedMult: 1, crit: 0, critMult: 2, maxHpAdd: 0, moveMult: 1, dodgeCharges: 1, rangeMult: 1, pierce: 0,
    burnDps: 0, burnMs: 0, burnMult: 1, burnSpread: 0, soakSlow: 0, soakMs: 0, soakDmgMult: 1,
    trapDmg: 0, trapRadius: 0, trapMs: 0, trapTick: 500, healEvery: 0, thorns: 0, shieldPerRoom: 0, goldBonus: 0, dropBonus: 0,
    iframeBonusMs: 0, critAfterDodge: false, chainDmg: 0, chainRadius: 0, staminaCostMult: 1, statusResist: 0, venomStacks: 0, synergies: [],
  };
  let dmgPct = 0, perCard = 0, totalCards = 0, trapRadiusMult = 1, staminaPct = 0;
  for (const [id, n] of owned) {
    const c = cardById(id);
    if (!c || n <= 0) continue;
    totalCards += n;
    const e = c.effect;
    dmgPct += (e.dmgPct ?? 0) * n;
    perCard += (e.perCardDmgPct ?? 0) * n;
    s.atkSpeedMult += ((e.atkSpeedPct ?? 0) / 100) * n;
    s.crit += (e.critChance ?? 0) * n;
    s.maxHpAdd += (e.maxHp ?? 0) * n;
    s.moveMult += ((e.moveSpeedPct ?? 0) / 100) * n;
    staminaPct += (e.staminaCostPct ?? 0) * n;
    s.statusResist += ((e.statusResistPct ?? 0) / 100) * n;
    if (e.venom) s.venomStacks += e.venom.stacks * n;
    s.dodgeCharges += (e.dodgeCharges ?? 0) * n;
    s.rangeMult += ((e.rangePct ?? 0) / 100) * n;
    s.pierce += (e.pierce ?? 0) * n;
    if (e.burn) { s.burnDps += e.burn.dps * n; s.burnMs = Math.max(s.burnMs, e.burn.durationMs); }
    if (e.burnMult) s.burnMult *= e.burnMult;
    if (e.burnSpread) s.burnSpread = Math.max(s.burnSpread, e.burnSpread);
    if (e.soak) { s.soakSlow = Math.min(0.8, s.soakSlow + (e.soak.slowPct / 100) * n); s.soakMs = Math.max(s.soakMs, e.soak.durationMs); }
    if (e.soakDmgPct) s.soakDmgMult += (e.soakDmgPct / 100) * n;
    if (e.trap) { s.trapDmg += e.trap.dmg * n; s.trapRadius = Math.max(s.trapRadius, e.trap.radius); s.trapMs = Math.max(s.trapMs, e.trap.durationMs); s.trapTick = e.trap.tickMs; }
    if (e.trapRadiusMult) trapRadiusMult *= e.trapRadiusMult;
    if (e.healEveryKills) s.healEvery = Math.max(2, e.healEveryKills - 2 * (n - 1));
    s.thorns += (e.thorns ?? 0) * n;
    s.shieldPerRoom += (e.shieldPerRoom ?? 0) * n;
    s.goldBonus += (e.goldBonus ?? 0) * n;
    s.dropBonus += (e.dropBonus ?? 0) * n;
    s.iframeBonusMs += (e.iframeBonusMs ?? 0) * n;
    if (e.critAfterDodge) s.critAfterDodge = true;
    if (e.chainKill) { s.chainDmg += e.chainKill.dmg * n; s.chainRadius = Math.max(s.chainRadius, e.chainKill.radius); }
  }
  s.dmgMult = 1 + (dmgPct + perCard * totalCards) / 100;
  s.trapRadius *= trapRadiusMult;
  s.crit = Math.min(1, s.crit);
  s.statusResist = Math.min(0.75, s.statusResist);
  s.staminaCostMult = Math.max(0.5, 1 + staminaPct / 100);
  s.synergies = activeSynergies(owned);
  if (s.synergies.includes('fatal_note')) s.critMult = 3;
  if (s.synergies.includes('ignite_trap')) s.trapDmg *= 1.5;
  return s;
}

// ---------------------------------------------------------------- codex (圖鑑): every card ever obtained, in localStorage
export const CODEX_KEY = 'wanjuan.codex.v1';

export function loadCodex(): Set<string> {
  try {
    const raw = window.localStorage.getItem(CODEX_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string' && !!cardById(x)) : []);
  } catch { return new Set(); }
}

export function saveCodex(c: Set<string>): void {
  try { window.localStorage.setItem(CODEX_KEY, JSON.stringify([...c])); } catch { /* private mode: codex just won't persist */ }
}

// ---------------------------------------------------------------- M3 指定口袋: permanent designated cards (localStorage)
export const POCKET_KEY = 'wanjuan.pocket.v1';
/** owned: designated card ids in the order they were won (no duplicates). carry: ids chosen to start in hand, null = default (newest). */
export interface Pocket { owned: string[]; carry: string[] | null }

export function loadPocket(): Pocket {
  try {
    const raw = window.localStorage.getItem(POCKET_KEY);
    const o = raw ? (JSON.parse(raw) as Partial<Pocket>) : {};
    const owned = [...new Set(Array.isArray(o.owned) ? o.owned.filter((x): x is string => typeof x === 'string' && isDesignated(x)) : [])];
    const carry = Array.isArray(o.carry) ? o.carry.filter((x): x is string => typeof x === 'string' && owned.includes(x)) : null;
    return { owned, carry };
  } catch { return { owned: [], carry: null }; }
}

export function savePocket(p: Pocket): void {
  try { window.localStorage.setItem(POCKET_KEY, JSON.stringify(p)); } catch { /* private mode: the pocket just won't persist */ }
}

/** Cards that start in hand: the chosen ones, or by default the newest `max`. Always <= max and owned. */
export function carriedCards(p: Pocket, max: number): string[] {
  const list = p.carry ? p.carry.filter((id) => p.owned.includes(id)) : p.owned.slice(-max).reverse();
  return list.slice(0, max);
}

/** Clear reward: up to 3 distinct designated cards the player does not own yet (seeded, rarity-weighted). */
export function rollClearOffer(seed: number, runs: number, owned: string[], weights: Weights): string[] {
  const rng = rewardRng(seed, runs, 0, 'clear');
  const pool = DESIGNATED_CARDS.filter((c) => !owned.includes(c.id));
  const out: string[] = [];
  while (out.length < 3 && pool.length) {
    const total = pool.reduce((a, c) => a + (weights[c.rarity] ?? 0), 0);
    let r = rng() * total, k = pool.length - 1;
    for (let i = 0; i < pool.length; i++) { r -= weights[pool[i].rarity] ?? 0; if (r < 0) { k = i; break; } }
    out.push(pool[k].id); pool.splice(k, 1);
  }
  return out;
}
