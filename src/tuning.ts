export type EnemyBehavior = 'chase' | 'ranged';

export interface EnemyType {
  label: string;
  behavior: EnemyBehavior;
  hp: number;
  size: number;
  speed: number;
  contactDamage: number;
  color: string;
  preferredRangePx?: number;
  fireCooldownMs?: number;
  windupMs?: number;
  boltSpeed?: number;
  boltDamage?: number;
  boltRadius?: number;
}

export interface SwingStats {
  damage: number; rangePx: number; arcDeg: number; cooldownMs: number; activeMs: number; swingMs: number;
  hitStopMs: number; knockbackSpeed: number; enemyStunMs: number;
}

export interface WeaponDef extends SwingStats {
  name: string;
  kind: 'melee' | 'ranged';
  color: string;
  shake?: number;
  combo?: { hits: number; windowMs: number; finisher: SwingStats };
  boltSpeed?: number;
  boltRadius?: number;
}

export type WeaponId = 'quill' | 'tome' | 'pen';
export const WEAPON_IDS: WeaponId[] = ['quill', 'tome', 'pen'];

export interface Tuning {
  player: { size: number; maxHp: number; maxSpeed: number; accel: number; friction: number };
  dodge: { distance: number; durationMs: number; iFrameStartMs: number; iFrameEndMs: number; cooldownMs: number; inputBufferMs: number };
  hit: { invulnMs: number; knockbackSpeed: number; stunMs: number };
  /** Shared enemy settings (M0). size/speed/contactDamage are the M0 inkblot values. */
  enemy: { size: number; chase: boolean; speed: number; contactDamage: number; knockbackSpeed: number; backoffMs: number; separationPx: number };
  attack: { damage: number; reachPx: number; radiusPx: number; activeMs: number; cooldownMs: number; knockbackSpeed: number; enemyStunMs: number; rangePx: number; arcDeg: number; swingMs: number; hitStopMs: number; holdRepeat: boolean };
  enemyTypes: Record<string, EnemyType>;
  dungeon: { enemySpawnDelayMs: number; pathRepathMs: number };
  weapons: { startWeapon: WeaponId; quill: WeaponDef; tome: WeaponDef; pen: WeaponDef };
  cards: {
    combatDropChance: number; offerWeights: Record<'common' | 'rare' | 'legendary', number>; guardianWeights: Record<'common' | 'rare' | 'legendary', number>;
    dropWeights: Record<'common' | 'rare' | 'legendary', number>; treasureWeaponChance: number; goldPerKill: number; burnTickMs: number;
  };
}

export async function loadTuning(): Promise<Tuning> {
  const url = `${import.meta.env.BASE_URL}tuning.json?t=${Date.now()}`;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`tuning.json load failed: ${res.status}`);
  return (await res.json()) as Tuning;
}
