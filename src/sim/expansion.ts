/**
 * M3 section 4.5: 禁書令 (stackable post-clear difficulty, 4.5.4), per-run variety (room events, floor variants, 2nd enemy roster,
 * elite enemies, boss 2nd opener, 4.5.2) and the meta difficulty curve (4.5.3). Pure data + helpers, no Phaser, no DOM.
 * Everything here is inert (no RNG consumed, no values changed) while no clause is active and the 指定口袋 is small, so a default
 * 0-edict / 0-card run stays exactly as before.
 */
import { hashString, mulberry32, type Rng } from '../dungeon/rng';

export interface EdictDef { id: string; name: string; max: number; ink: number; desc: string[] }

/** The 15 clauses of 4.5.4. ink = 墨度 per level. */
export const EDICTS: EdictDef[] = [
  { id: 'thick_pages', name: '厚重書頁', max: 3, ink: 1, desc: ['敵人生命 +15%', '敵人生命 +30%', '敵人生命 +45%'] },
  { id: 'deep_ink', name: '墨水加深', max: 2, ink: 2, desc: ['守門者與館長傷害 +1', '所有敵人傷害 +1'] },
  { id: 'revised', name: '增訂版', max: 2, ink: 2, desc: ['戰鬥房每波敵人 +1', '戰鬥房每波敵人 +2'] },
  { id: 'quick_turn', name: '快速翻頁', max: 2, ink: 2, desc: ['敵人移動速度 +8%', '敵人移動速度 +16%'] },
  { id: 'hard_traps', name: '精裝陷阱', max: 2, ink: 1, desc: ['陷阱 +1／房；後段樓層陷阱提早出現', '陷阱 +2／房；後段樓層陷阱提早出現'] },
  { id: 'damp_paper', name: '紙張受潮', max: 2, ink: 1, desc: ['體力回復 −15%', '體力回復 −30%'] },
  { id: 'locked_cabinet', name: '藥櫃上鎖', max: 2, ink: 1, desc: ['Q/E 藥水掉落 −25%', 'Q/E 藥水掉落 −50%'] },
  { id: 'short_binder', name: '收藏冊縮頁', max: 2, ink: 1, desc: ['收藏冊上限 12 → 10', '收藏冊上限 12 → 8'] },
  { id: 'fewer_loans', name: '減少借閱', max: 2, ink: 2, desc: ['可攜帶指定卡 3 → 2', '可攜帶指定卡 3 → 1'] },
  { id: 'patrollers', name: '巡館員', max: 2, ink: 2, desc: ['每層多 1 隻精英敵人', '每層多 2 隻精英敵人'] },
  { id: 'ink_return', name: '墨跡回流', max: 1, ink: 1, desc: ['敵人倒下留下墨池（0.6 秒淡色預警圈後才有傷害）'] },
  { id: 'cover_armor', name: '封面加固', max: 1, ink: 2, desc: ['守門者血量剩一半時套上紙甲（護甲條，打破前傷害減半）'] },
  { id: 'closing_time', name: '閉館時間', max: 2, ink: 1, desc: ['每層超過建議時間後，邊緣出現有預警的墨潮', '同左，墨潮出現得更快'] },
  { id: 'new_chapter', name: '館長的新章', max: 1, ink: 3, desc: ['館長多一招「墨雨落頁」（完整預警＋地面提示）'] },
  { id: 'night_read', name: '夜讀', max: 1, ink: 1, desc: ['視野邊緣變暗；敵人與所有預警以亮色描邊顯示'] },
];
export const EDICT_MAX_INK = EDICTS.reduce((a, e) => a + e.max * e.ink, 0);   // 36

export type EdictLevels = number[];   // 15 entries, level per clause

export const emptyEdicts = (): EdictLevels => EDICTS.map(() => 0);

export function clampEdicts(v: unknown): EdictLevels {
  const arr = Array.isArray(v) ? v : [];
  return EDICTS.map((e, i) => { const n = Math.floor(Number(arr[i] ?? 0)); return Number.isFinite(n) ? Math.max(0, Math.min(e.max, n)) : 0; });
}

export function inkOf(lv: EdictLevels): number { return EDICTS.reduce((a, e, i) => a + (lv[i] ?? 0) * e.ink, 0); }

export function activeEdictNames(lv: EdictLevels): string[] {
  return EDICTS.map((e, i) => (lv[i] > 0 ? (e.max > 1 ? `${e.name} ${lv[i]}` : e.name) : '')).filter(Boolean);
}

// ---------------------------------------------------------------- meta progress (separate key: wanjuan.pocket.v1 is never touched)
export const META_KEY = 'wanjuan.meta.v1';
export interface Meta {
  clears: number;                                  // runs cleared (禁書令 unlocks at >= 1)
  bestInk: number;                                 // highest 墨度 cleared
  bestByWeapon: Record<string, number>;            // highest 墨度 cleared per weapon
  badges: string[];                                // cosmetic paper colours unlocked (no stats)
  edicts: EdictLevels;                             // last chosen clauses
}
export const PAPER_REWARDS: Array<{ ink: number; id: string; name: string }> = [
  { ink: 4, id: 'kraft', name: '牛皮紙貓' }, { ink: 8, id: 'indigo', name: '靛藍和紙貓' }, { ink: 12, id: 'sakura', name: '櫻花紙貓' },
  { ink: 16, id: 'news', name: '報紙貓' }, { ink: 24, id: 'gold', name: '金箔貓' }, { ink: 36, id: 'obsidian', name: '黑曜紙貓' },
];
/** Hidden content milestones (4.5.4): content only, never power. Kept as records until the content is made. */
export const CONTENT_MILESTONES: Array<{ ink: number; name: string }> = [
  { ink: 4, name: '館員手記' }, { ink: 8, name: '隱藏樓層「閉架書庫」' }, { ink: 12, name: '被撕掉的目錄' },
  { ink: 16, name: '劇情頁' }, { ink: 24, name: '館長的辦公室' }, { ink: 36, name: '真結局「萬卷之心」' },
];

export const emptyMeta = (): Meta => ({ clears: 0, bestInk: 0, bestByWeapon: {}, badges: [], edicts: emptyEdicts() });

export function loadMeta(): Meta {
  try {
    const raw = window.localStorage.getItem(META_KEY);
    const o = raw ? (JSON.parse(raw) as Partial<Meta>) : {};
    const m = emptyMeta();
    m.clears = Math.max(0, Math.floor(Number(o.clears ?? 0)) || 0);
    m.bestInk = Math.max(0, Math.floor(Number(o.bestInk ?? 0)) || 0);
    if (o.bestByWeapon && typeof o.bestByWeapon === 'object') for (const [k, v] of Object.entries(o.bestByWeapon)) m.bestByWeapon[k] = Math.max(0, Math.floor(Number(v)) || 0);
    m.badges = Array.isArray(o.badges) ? o.badges.filter((x): x is string => typeof x === 'string') : [];
    m.edicts = clampEdicts(o.edicts);
    return m;
  } catch { return emptyMeta(); }
}

export function saveMeta(m: Meta): void {
  try { window.localStorage.setItem(META_KEY, JSON.stringify(m)); } catch { /* private mode: meta just won't persist */ }
}

/** Record a clear at the given 墨度. Returns newly unlocked cosmetic badges. */
export function recordClear(m: Meta, ink: number, weapon: string): string[] {
  m.clears++;
  const fresh: string[] = [];
  if (ink > m.bestInk) m.bestInk = ink;
  if (ink > (m.bestByWeapon[weapon] ?? 0)) m.bestByWeapon[weapon] = ink;
  for (const p of PAPER_REWARDS) if (m.bestInk >= p.ink && !m.badges.includes(p.id)) { m.badges.push(p.id); fresh.push(p.name); }
  return fresh;
}

// ---------------------------------------------------------------- 4.5.2 unlocks by 指定口袋 count
export interface Unlocks { shop: boolean; exchange: boolean; sealed: boolean; rain: boolean; nest: boolean; roster2: boolean; elites: boolean; variant3: boolean; bossOpener2: boolean }
export function unlocksFor(pocketCount: number): Unlocks {
  return {
    shop: pocketCount >= 2, exchange: pocketCount >= 4, sealed: pocketCount >= 4, rain: pocketCount >= 6, nest: pocketCount >= 6,
    roster2: pocketCount >= 6, elites: pocketCount >= 8, variant3: pocketCount >= 10, bossOpener2: pocketCount >= 12,
  };
}

export type EventKind = 'shop' | 'exchange' | 'rain' | 'nest' | 'sealed';
export const EVENT_NAME: Record<EventKind, string> = { shop: '貓的閱覽桌', exchange: '失物招領櫃', rain: '落頁之雨', nest: '書蟲巢', sealed: '封印書櫃' };

export interface RoomEvent { floor: number; roomId: number; kind: EventKind; x: number; y: number; used: boolean; state: 'idle' | 'running' | 'done' | 'failed'; t: number; wave: number }

/** Seeded RNG stream of its own (never the combat RNG), so default runs are untouched. */
export const metaRng = (seed: number, floor: number, roomId: number, purpose: string): Rng => mulberry32(hashString(`m3x|${seed >>> 0}|${floor}|${roomId}|${purpose}`));

/** 2nd enemy roster per floor (used only when unlocked and the seed picks it). */
export const ROSTER_B: Record<number, Record<string, string>> = {
  1: { tome: 'scrollcrab', scrollcrab: 'worm', worm: 'bookmark', bookmark: 'papermoth', papermoth: 'tome' },
  2: { inkblot: 'nibhopper', nibhopper: 'spitter', spitter: 'inkroller', inkroller: 'pressgolem', pressgolem: 'inkblot' },
  3: { charger: 'shredder', shredder: 'indexowl', indexowl: 'turret', turret: 'stampgolem', stampgolem: 'charger' },
  4: { ember: 'censerbat', censerbat: 'bomber', bomber: 'sealgorgon', sealgorgon: 'waxknight', waxknight: 'ember' },
  5: { scribe: 'astrolabe', astrolabe: 'gildedcrane', gildedcrane: 'starprism', starprism: 'lexicon', lexicon: 'scribe' },
};

export type EliteAffix = 'thick' | 'wet';
export const ELITE_NAME: Record<EliteAffix, string> = { thick: '厚紙', wet: '濕墨' };
