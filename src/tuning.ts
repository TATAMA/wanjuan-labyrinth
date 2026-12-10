export type EnemyBehavior = 'chase' | 'ranged' | 'spitter' | 'charger' | 'bomber' | 'turret' | 'guardian';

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
  armor?: boolean;
  // spitter
  fan?: number; fanDeg?: number;
  // charger / guardian charge
  dashSpeed?: number; dashMaxPx?: number; recoverMs?: number; triggerRangePx?: number; chargeRecoverMs?: number;
  // bomber
  fuseMs?: number; blastRadiusPx?: number; blastDamage?: number;
  // guardian / boss
  pauseMs?: number; slamRadiusPx?: number; slamWindupMs?: number; slamDamage?: number;
  ringCount?: number; ringWindupMs?: number; ringBoltSpeed?: number;
  phase2Hp?: number; phase2RingExtra?: number; phase2PauseMult?: number;
}

export interface SwingStats {
  damage: number; rangePx: number; arcDeg: number; cooldownMs: number; activeMs: number; swingMs: number;
  hitStopMs: number; knockbackSpeed: number; enemyStunMs: number;
}

export interface SecondaryDef {
  name: string; cooldownMs: number; damage: number; knockbackSpeed: number; enemyStunMs: number; hitStopMs: number;
  dashPx?: number; durationMs?: number; widthPx?: number;                                             // quill thrust
  chargeMs?: number; minPower?: number; radiusPx?: number; minRadiusPx?: number; moveMult?: number; shake?: number; // tome slam
  pellets?: number; spreadDeg?: number; rangePx?: number; boltSpeed?: number;                          // pen spread
}

export interface WeaponDef extends SwingStats {
  name: string;
  kind: 'melee' | 'ranged';
  color: string;
  shake?: number;
  combo?: { hits: number; windowMs: number; finisher: SwingStats };
  boltSpeed?: number;
  boltRadius?: number;
  secondary: SecondaryDef;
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
  dungeon: {
    enemySpawnDelayMs: number; pathRepathMs: number;
    spawnTable: Record<'c' | 'r' | 'h' | 'extra', Array<{ type: string; from: number; weight: number }>>;
  };
  run: { floors: number; healOnFloorClear: number; treasureTonicChance: number; tonicHeal: number; tonicGold: number };
  scaling: {
    hpPerFloor: number; damagePerFloor: number; speedPerFloor: number; cooldownPerFloor: number; minCooldownMult: number;
    extraEnemiesPerFloor: number; maxEnemies: number; minExtraDistancePx: number;
  };
  stamina: {
    max: number; regenPerSec: number; regenDelayMs: number; idleRegenMult: number; walkDrainPerSec: number;
    exhaustedBelow: number; exhaustRecover: number; exhaustedMoveMult: number; exhaustedTrickle: number;
    costs: Record<'practice' | 'quill' | 'quillFinisher' | 'tome' | 'pen' | 'dodge' | 'thrust' | 'slam' | 'spread', number>;
  };
  items: {
    backpackSlots: number; stackCap: number; useCooldownMs: number; pickupRadiusPx: number;
    clearDropChance: number; guardianDropChance: number; enemyDropChance: number; lyingChanceCombat: number; lyingChanceTreasure: number;
    types: Record<string, { amount: number; weight: number; minFloor: number }>;
  };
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
