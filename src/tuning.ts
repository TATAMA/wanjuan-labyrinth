export type StatusId = 'burn' | 'poison' | 'slow' | 'stun' | 'bleed' | 'weaken' | 'fatigue';
/** A status an attack applies on hit. ms = duration; power = status-specific strength (enemy slow fraction, burn dps). */
export interface InflictDef { status: StatusId; ms: number; power?: number; chance?: number }
/** What an enemy's attack inflicts on the player when it lands (only from `fromFloor` on). */
export interface EnemyInflict { status: StatusId; fromFloor: number; ms?: number }

export type EnemyBehavior = 'chase' | 'ranged' | 'spitter' | 'charger' | 'bomber' | 'turret' | 'guardian';

export interface EnemyType {
  label: string;
  zhName?: string;
  floor?: number;
  moveId?: string;
  moveName?: string;
  moveDesc?: string;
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
  /** Statuses this enemy's attacks inflict (shown as an outline colour on the enemy so it is readable before contact). */
  inflict?: Partial<Record<'contact' | 'bolt' | 'blast' | 'slam' | 'ring', EnemyInflict>>;
  boltColor?: string;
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
  // 2026-12-27 unique moveset params
  arcDeg?: number; waveRadiusPx?: number; pullRadiusPx?: number; burstCount?: number;
}

export interface SwingStats {
  damage: number; rangePx: number; arcDeg: number; cooldownMs: number; activeMs: number; swingMs: number;
  hitStopMs: number; knockbackSpeed: number; enemyStunMs: number;
  fx?: InflictDef;
}

export interface SecondaryDef {
  name: string; cooldownMs: number; damage: number; knockbackSpeed: number; enemyStunMs: number; hitStopMs: number;
  dashPx?: number; durationMs?: number; widthPx?: number;                                             // quill thrust
  chargeMs?: number; minPower?: number; radiusPx?: number; minRadiusPx?: number; moveMult?: number; shake?: number; // tome slam
  pellets?: number; spreadDeg?: number; rangePx?: number; boltSpeed?: number;                          // pen spread
  arcDeg?: number; maxTargets?: number; pullToPx?: number; pullSpeed?: number;                           // whip lasso
  hits?: number; gapMs?: number;                                                                         // scissors double snip
  flightMs?: number; impactRadiusPx?: number; puddle?: PuddleDef;                                        // scroll staff drench
  spinRadPerSec?: number; orbitPx?: number; hitRadiusPx?: number; rehitMs?: number;                      // boomerang whirl
  inflict?: InflictDef;
}

/** Ink puddle left by the scroll staff: ticks damage and re-applies a status to enemies standing in it. */
/** M2.9 hero sprite (art only; the hitbox is tuning.player.size either way). sprite=false falls back to the M0 cream square. */
export interface HeroTuning {
  sprite: boolean; displayH: number; feetDropPx: number; bobPx: number; walkHz: number; walkSwingDeg: number;
  swingBackDeg: number; swingFwdDeg: number; showHitboxInDebug: boolean;
}

/** M2.8 game feel: enemy intent tags, damage numbers, squash & stretch, boss bar / telegraph rules. Visual only except boss.phasePauseMs / minTelegraphMs. */
export interface FeelTuning {
  intents: { enabled: boolean; showContact: boolean };
  damageNumbers: { enabled: boolean; durationMs: number; risePx: number; mergeMs: number; max: number; minShow: number };
  squash: { enabled: boolean; breathAmp: number; breathMs: number; hitSquash: number; attackStretch: number; windupCrouch: number; releasePop: number; stiffness: number; damping: number; leanDeg: number };
  boss: { bar: boolean; lossHoldMs: number; lossDrainPerSec: number; phasePauseMs: number; minTelegraphMs: number; impactFlashMs: number };
}

export interface PuddleDef { radiusPx: number; durationMs: number; tickMs: number; dmg: number; status: StatusId; ms: number; power: number; max: number }

export interface WeaponDef extends SwingStats {
  name: string;
  kind: 'melee' | 'ranged' | 'lob' | 'throw';
  color: string;
  shake?: number;
  inflict?: InflictDef;
  pullSpeed?: number; tipFrac?: number; tipMult?: number;                       // whip: pulls enemies in, bonus damage with the tip
  flightMs?: number; impactRadiusPx?: number; puddle?: PuddleDef;               // scroll staff
  outSpeed?: number; backSpeed?: number; maxBooks?: number; catchRefund?: number; // boomerang book
  combo?: { hits: number; windowMs: number; finisher: SwingStats };
  boltSpeed?: number;
  boltRadius?: number;
  secondary: SecondaryDef;
}

export type WeaponId = 'quill' | 'tome' | 'pen' | 'whip' | 'scissors' | 'staff' | 'boomerang';
export const WEAPON_IDS: WeaponId[] = ['quill', 'tome', 'pen', 'whip', 'scissors', 'staff', 'boomerang'];
/** The three M2 weapons are always on the start-room pedestals; two of these four rotate in per run (seeded). */
export const CORE_WEAPONS: WeaponId[] = ['quill', 'tome', 'pen'];
export const EXTRA_WEAPONS: WeaponId[] = ['whip', 'scissors', 'staff', 'boomerang'];

export interface PlayerStatusTuning {
  dotLethal: boolean; wardMs: number; maxResist: number;
  burn: { durationMs: number; tickMs: number; dmg: number; douseOnDodge: boolean };
  poison: { durationMs: number; tickMs: number; dmg: number; maxStacks: number; stackAddMs: number };
  slow: { durationMs: number; speedMult: number };
  stun: { durationMs: number; immuneMs: number };
  bleed: { durationMs: number; pxPerDmg: number };
  weaken: { durationMs: number; dmgMult: number };
  fatigue: { durationMs: number; regenMult: number };
}

export type TrapKind = 'blade' | 'pool' | 'vent' | 'plate';
export interface TrapFloorTuning { chance: number; min: number; max: number; weights: Partial<Record<TrapKind, number>>; toxicPool?: number; poolTiles?: number }   // poolTiles: side of a square pool in tiles (floor 1 shallow pool = 2 -> 2x2 = 4 tiles)
export interface TrapTuning {
  damage: { blade: number; vent: number; arrow: number };
  enemyDamage: { blade: number; vent: number; arrow: number };
  blade: { idleMs: number; warnMs: number; activeMs: number };
  vent: { idleMs: number; warnMs: number; activeMs: number; radiusPx: number };
  plate: { warnMs: number; rearmMs: number; arrowSpeed: number; arrowRadius: number };
  pool: { slowMs: number; toxicTickMs: number };
  spacing: number; graceMs: number;
  floors: Record<string, TrapFloorTuning>;
}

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
    spawnTable: Record<'c' | 'r' | 'h' | 'extra', Array<{ type: string; from: number; to?: number; weight: number }>>;
  };
  run: { floors: number; healOnFloorClear: number; treasureTonicChance: number; tonicHeal: number; tonicGold: number };
  scaling: {
    hpPerFloor: number; damagePerFloor: number; speedPerFloor: number; cooldownPerFloor: number; minCooldownMult: number;
    extraEnemiesPerFloor: number; maxEnemies: number; minExtraDistancePx: number;
  };
  stamina: {
    max: number; regenPerSec: number; regenDelayMs: number; idleRegenMult: number; walkDrainPerSec: number;
    exhaustedBelow: number; exhaustRecover: number; exhaustedMoveMult: number; exhaustedTrickle: number;
    costs: Record<'practice' | 'quill' | 'quillFinisher' | 'tome' | 'pen' | 'whip' | 'scissors' | 'staff' | 'boomerang' | 'dodge' | 'thrust' | 'slam' | 'spread' | 'lasso' | 'snip' | 'drench' | 'whirl', number>;
  };
  items: {
    backpackSlots: number; stackCap: number; useCooldownMs: number; pickupRadiusPx: number;
    clearDropChance: number; guardianDropChance: number; enemyDropChance: number; lyingChanceCombat: number; lyingChanceTreasure: number;
    types: Record<string, { amount: number; weight: number; minFloor: number; cleanse?: 'dot' | 'all' }>;
  };
  feel: FeelTuning;
  hero: HeroTuning;
  /** M2.10 presentation layer: '2d' = Phaser sprites, 'null' = draw nothing (tests). ?render=2d|null overrides. */
  render?: { mode: '2d' | 'null' | 'billboard' | '3d'; simRng?: 'seeded' | 'legacy'; /** M2.11 ink art for enemies / items / traps / cards (false = M2.10 placeholders). ?art=off|on overrides. */ art?: boolean };
  status: {
    player: PlayerStatusTuning;
    enemy: { poison: { dps: number; maxStacks: number; tickMs: number; durationMs: number }; slow: { power: number }; bleed: { dmgPerPx: number } };
  };
  traps: TrapTuning;
  weapons: { startWeapon: WeaponId } & Record<WeaponId, WeaponDef>;
  cards: {
    combatDropChance: number; offerWeights: Record<'common' | 'rare' | 'legendary', number>; guardianWeights: Record<'common' | 'rare' | 'legendary', number>;
    dropWeights: Record<'common' | 'rare' | 'legendary', number>; treasureWeaponChance: number; goldPerKill: number; burnTickMs: number;
    /** M3: run binder size, hotkey card slots, 指定卡 carried into a run, gold when the binder is full, clear-reward weights, hotkey-card cooldown. */
    binderMax: number; hotkeys: number; carryMax: number; binderFullGold: number; clearWeights: Record<'common' | 'rare' | 'legendary', number>; cardUseCooldownMs: number;
  };
}

/** 2027-01-03 combat knobs: enemy attack telegraphs shortened centrally (floor keeps them readable); shielded regular enemies. */
export interface CombatTuning { telegraphReduceMs: number; telegraphMinMs: number; shieldChance: number; shieldHits: number }

export async function loadTuning(): Promise<Tuning> {
  const url = `${import.meta.env.BASE_URL}tuning.json?t=${Date.now()}`;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`tuning.json load failed: ${res.status}`);
  return (await res.json()) as Tuning;
}
