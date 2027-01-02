/**
 * M2.10 shared simulation definitions (no Phaser): entity/projectile/trap records in world units, the published GameState
 * shape and the window test hooks. Moved verbatim out of GameScene.ts.
 */
import { EXTRA_WEAPONS, loadTuning, WEAPON_IDS, type EnemyType, type SecondaryDef, type PuddleDef, type StatusId, type SwingStats, type TrapKind, type Tuning, type WeaponId } from '../tuning';
import { STATUS_DEFS, StatusSet, statusDef } from '../status';
import { DrainBar, Squash, fmtDamage } from '../feel';
import { floorCfg, planTraps, validateTraps, type TrapSpec } from '../dungeon/traps';
import weaponDoc from '../data/weapons.json';
import {
  CARDS, RARITY_COLOR, RARITY_CSS, RARITY_LABEL, SYNERGIES, cardById, computeStats, loadCodex, rewardRng, rollDrop, rollOffer, saveCodex,
  type CardStats,
} from '../cards';
import { parseSeed } from '../dungeon/rng';
import { checkLayout, generateFloor, type FloorLayout, type RoomNode } from '../dungeon/generate';
import {
  COLS, DIRS, DIR_VEC, OPPOSITE, ROWS, TEMPLATES, TILE, doorCells, entryTile, markers, templateById, validateTemplate,
  type Dir, type RoomType, type Template,
} from '../dungeon/templates';
import { FlowField, UNREACHABLE } from '../dungeon/pathfind';
import { Backpack, HOTBAR_SLOTS, ITEMS, cssToInt, itemById, itemEffectText, rollItemId } from '../items';

/** Canvas font: bundled OFL Noto Sans CJK TC subset (public/fonts) first, then common system CJK fonts. */
export const FONT = '"Wanjuan UI", "Noto Sans TC", "Noto Sans CJK TC", "PingFang TC", "Microsoft JhengHei", sans-serif';

export type PState = 'idle' | 'move' | 'dodge' | 'hurt' | 'dead';
export type Mode = 'dungeon' | 'feel';

// grid cell values
export const FLOOR = 0, WALL = 1, DOOR = 2;

export interface Enemy {
  id: number;
  type: string;
  def: EnemyType;
  x: number; y: number;
  vx: number; vy: number;      // knockback velocity
  hp: number;
  backoffLeft: number;         // after hitting the player: drift away, no chase
  stunLeft: number;            // after being hit by the player
  flashLeft: number;
  spawnLeft: number;           // spawn grace: inactive, harmless
  fireCd: number;
  windupLeft: number;
  z: number;                   // M2.10: height above the floor (always 0 today; a 2.5D/3D view reads it)
  color: number;               // M2.10: placeholder colour from tuning (the view reads it; was a Phaser rectangle)
  // unified statuses (burn / poison / slow / stun / bleed): from cards, weapons, traps
  fx: StatusSet;
  lx: number; ly: number;      // last position (bleed counts distance moved)
  // enemy AI state machine (spitter / charger / bomber / turret / guardian)
  st: 'move' | 'wind' | 'act' | 'rec'; stT: number;
  dx: number; dy: number;      // locked attack direction
  tx: number; ty: number;      // locked target point (slam)
  pat: number; combo: number; phase2: boolean;
  maxHp: number; dmg: number; spd: number; cdm: number;
  tele: Tele | null;
  // M3 4.5 expansion (optional; absent on default runs)
  elite?: EliteAffix;          // 精英詞綴: thick 厚紙 / wet 濕墨
  paperArmor?: number;         // 禁書令 12: remaining paper-armour points (> 0 = damage halved)
  paperArmorMax?: number;
  shieldHits?: number;         // 2027-01-03: shielded regular enemy, hits left before the shield breaks (0 = broken, undefined = never shielded)
  shieldMax?: number;
  gp?: GuardPat;               // guardian / boss: the pattern currently winding up
  rain?: Array<{ x: number; y: number }>;   // 館長的新章: locked landing circles of 墨雨落頁
  summoned?: boolean;          // spawned by a room event / challenge wave
  bossAdd?: boolean;           // 2026-12-25: one of the 2 adds in an exit (guardian / boss) room
  // 2026-12-27 unique moveset state
  moveSpots?: Array<{ x: number; y: number; r: number }>;
  burrow?: boolean;
  sweep?: { a0: number; a1: number; len: number; t: number; total: number; dmg: number; hitCd: number };
  leap?: { sx: number; sy: number; tx: number; ty: number; t: number; total: number; r: number };
  wave?: { x: number; y: number; r: number; maxR: number; thick: number; dmg: number; hit: boolean };
}
export type GuardPat = 'slam' | 'ring' | 'charge' | 'rain';
export type EliteAffix = 'thick' | 'wet';

/** M2.8 enemy intent tag: what this enemy will do next and how soon (ready 0..1; alert = winding up right now). */
export type IntentKind = 'contact' | 'shoot' | 'fan' | 'ring' | 'charge' | 'bomb' | 'slam';
export interface Intent { kind: IntentKind; n: number; ready: number; alert: boolean; color: number }
export type PopStyle = 'hit' | 'big' | 'dot' | 'player';

/** Attack telegraph shown before a dangerous move: red lines (dash / shots) or a red circle (blast / slam). k = 0..1 progress. */
export interface Tele { kind: 'lines' | 'circle'; x: number; y: number; angles: number[]; len: number; w: number; r: number; k: number; total: number; spots?: Array<{ x: number; y: number; r: number }>; innerR?: number; arcDeg?: number; parallelOffset?: number }
export interface Ring { x: number; y: number; r0: number; r1: number; born: number; ms: number; color: number }

export interface Bolt { x: number; y: number; vx: number; vy: number; r: number; dmg: number; fill: number; stroke: number; fx?: { status: StatusId; ms?: number }; kind?: 'normal' | 'boomerang' | 'zigzag' | 'ricochet' | 'split' | 'mote'; age?: number; maxAge?: number; bounces?: number; ox?: number; oy?: number; baseVx?: number; baseVy?: number; amp?: number; freq?: number; splitAt?: number; blastR?: number; ownerId?: number }
/** Player ink bolt (墨水筆). Hits the first enemy it touches; pierce lets it continue. */
export interface PBolt { x: number; y: number; vx: number; vy: number; r: number; dist: number; maxDist: number; pierce: number; hit: Set<number>; sw: SwingStats; fill: number; stroke: number }
export interface Trap { x: number; y: number; r: number; left: number; tick: number; total: number }
export interface CardDrop { roomId: number; x: number; y: number; cardId: string }
export interface GroundWeapon { roomId: number; x: number; y: number; weapon: WeaponId; armed: boolean }
export type WeaponSlot = WeaponId | 'practice';
export type SecKind = 'thrust' | 'slam' | 'spread' | 'lasso' | 'snip' | 'drench' | 'whirl';
export const SEC_KIND: Record<string, SecKind> = { practice: 'thrust', quill: 'thrust', tome: 'slam', pen: 'spread', whip: 'lasso', scissors: 'snip', staff: 'drench', boomerang: 'whirl' };
/** A trap on the floor of the current room (runtime state of a TrapSpec). Phase times in ms. */
export interface FloorTrap {
  id: number; kind: TrapKind; c: number; r: number; x: number; y: number; toxic: boolean; skin: string; skinName: string;   // M3 themed skin (view + names only)
  size: number;   // pool side in tiles (1 normally, 2 = floor 1 shallow pool 2x2); (c, r) = top-left tile, (x, y) = centre
  phase: 'idle' | 'warn' | 'active' | 'rest'; t: number; idleLen: number;
  hit: Set<number>; cd: number; lane: { x0: number; y0: number; x1: number; y1: number; dir: number } | null;
}
export interface Arrow { x: number; y: number; vx: number; vy: number; hit: Set<number> }
export interface Puddle { x: number; y: number; r: number; left: number; total: number; tick: number; def: PuddleDef; big: boolean }
export interface Lob { x0: number; y0: number; x1: number; y1: number; t: number; total: number; rad: number; sw: SwingStats; def: PuddleDef | undefined; big: boolean }
export interface Boom { x: number; y: number; dx: number; dy: number; phase: 'out' | 'back'; dist: number; max: number; hit: Set<number>; sw: SwingStats; spin: number; age: number }
export interface Whirl { left: number; total: number; ang: number; rehit: Map<number, number>; sw: SwingStats; orbit: number; radius: number; rehitMs: number }
export interface SlashFx { a: number; arc: number; r0: number; r1: number; born: number; ms: number; color: number; w: number }
export const WEAPON_INFO = weaponDoc.weapons as Array<{ id: string; icon: string; desc: string; sec: string }>;
export const WEAPONS_KEY = 'wanjuan.weapons.v1';
export const TRAP_INFO: Array<{ kind: TrapKind; name: string; from: number; desc: string }> = [
  { kind: 'blade', name: '刀頁地刺', from: 2, desc: '地板裂出紅光 0.75 秒後刀頁彈起；翻滾的無敵時間可以穿過。敵人也會被刺傷' },
  { kind: 'pool', name: '墨池', from: 2, desc: '踩進去會「浸墨」減速；綠色的毒墨池會疊「墨毒」（第 3 層起出現）' },
  { kind: 'vent', name: '火墨噴口', from: 3, desc: '噴口先亮起並擴大紅圈 0.95 秒，之後噴出火柱：傷害並點燃（翻滾可撲滅）' },
  { kind: 'plate', name: '壓力板', from: 4, desc: '踩上去（敵人也會）牆上的射口亮起紅色射線，0.75 秒後射出箭，沿整排飛行' },
];
export type ChoiceSource = 'treasure' | 'guardian' | 'test' | 'clear' | 'event';
export interface ItemDrop { roomId: number; x: number; y: number; itemId: string }
/** Start room, floor 1 (2026-12-24, user: 開場武器改只有3樣隨機): 3 distinct weapons picked per run from the run seed,
 *  evenly spaced on row 11 (columns 8 / 12 / 16; moved left from 11 / 15.5 / 20 so the 3rd one is
 *  clear of the chair/cabinet obstacle at columns 19-20, and the 1st keeps clear of the left obstacle at columns 4-5). A ?weapon=X start always has X among the three. */
export const START_PEDESTAL_COLS = [8, 12, 16];
export const START_PEDESTAL_ROW = 11;
/** Card ground drops: pickup radius (px) that opens the pickup confirmation. */
export const CARD_PICKUP_R = 20;

export const lerpColor = (a: number, b: number, t: number): number => {
  const r = ((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t, g = ((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t, bl = (a & 255) * (1 - t) + (b & 255) * t;
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
};

export interface GameState {
  [extra: string]: unknown;
  hud?: Record<string, unknown>;   // bottom HUD bounds (view only, overlap check)
  wheel?: { sel: number; entries: number[]; steps: number; pop: { x: number; y: number } | null; popDepth?: number | null };   // wheel selection (view only)
  ready: boolean;
  mode: Mode;
  frame: number;
  simSteps: number;
  fps: number;
  time: number;
  player: {
    x: number; y: number; vx: number; vy: number; hp: number; maxHp: number; state: PState; invulnerable: boolean; dead: boolean; stunLeftMs: number; facing: { x: number; y: number };
    status: Array<{ id: StatusId; leftMs: number; stacks: number }>; wardMs: number; stunImmuneMs: number; speedMult: number;
  };
  dodge: { elapsedMs: number; cooldownLeftMs: number; inIFrameWindow: boolean };
  attack: { activeMs: number; cooldownLeftMs: number; swings: number; hits: number };
  aim: { angleRad: number; angleDeg: number; source: 'mouse' | 'movement'; cursorWorld: { x: number; y: number } | null; mouseDown: boolean; contextMenuPrevented: number };
  dodgeDir: { x: number; y: number };
  /** First enemy in the room (M0 compatibility). x/y = -1 when the room has none. */
  enemy: { x: number; y: number; chase: boolean; backoffLeftMs: number };
  enemies: Array<{ id: number; type: string; behavior: string; x: number; y: number; hp: number; maxHp: number; active: boolean; state: string; tele: { kind: string; k: number; total: number; flash: boolean } | null; phase2: boolean; intent: Intent | null; sy: number; spring: number; size: number; view: Record<string, unknown> | null }>;
  hero: {
    loaded: boolean; active: boolean; configured: boolean; override: boolean | null; flip: number; size: { w: number; h: number } | null;
    pose: { flip: number; weaponDeg: number; headDeg: number; headDy: number; bodyDy: number; rootAngle: number; fill: boolean; tint: number; alpha: number } | null;
    hitbox: { w: number; h: number }; hitboxMarkerVisible: boolean; textures: Array<{ k: string; w: number; h: number }>;
  };
  feel: {
    pops: Array<{ eid: number; style: string; text: string; val: number; color: string }>; popsCreated: number; popsMerged: number; playerSy: number; playerSpring: number;
    boss: { visible: boolean; type: string; name: string; label: string; hp: number; maxHp: number; loss: number; notches: number[]; phase: number };
  };
  floorTraps: Array<{ id: number; kind: TrapKind; skin: string; skinName: string; size?: number; c: number; r: number; x: number; y: number; phase: string; t: number; toxic: boolean; lane: { x0: number; y0: number; x1: number; y1: number } | null }>;
  arrows: Array<{ x: number; y: number }>;
  weaponFx: {
    puddles: Array<{ x: number; y: number; r: number; leftMs: number; status: StatusId }>; lobs: Array<{ x: number; y: number; k: number }>;
    booms: Array<{ x: number; y: number; phase: string }>; whirl: { active: boolean; leftMs: number; books: Array<{ x: number; y: number }> };
  };
  bolts: number;
  room: { width: number; height: number; tile: number };
  floorTheme?: string;   // M3(c) view-only: active floor theme key
  decor?: { lights: number; ambient: number; pieces?: Array<{ x: number; y: number; w: number; h: number }>; floorTex?: boolean; tall?: number; tallFade?: number[]; tallDepth?: boolean; piecesOnWallsOnly?: boolean };
  dungeon: {
    seed: number; floor: number; floorSeed: number; roomId: number; roomType: RoomType; templateId: string;
    doorsLocked: boolean; exitActive: boolean; clearedRooms: number[]; visitedRooms: number[]; pages: number;
    roomCount: number; rooms: Array<{ id: number; gx: number; gy: number; type: RoomType; templateId: string; doors: Record<Dir, number> }>;
    transitions: number;
  };
  run: { floors: number; floor: number; won: boolean; timeMs: number; kills: number; damageTaken: number; hitsTaken: number; trapHits: number; statusDamage: number; statusApplied: number; enemyStatusApplied: number };
  stamina: { value: number; max: number; exhausted: boolean; flashMs: number; denied: number; exhaustedMs: number; spent: number; costMult: number };
  items: {
    backpack: Array<{ id: string; count: number }>; stacks: Array<{ id: string; count: number }>; slotsUsed: number; slots: number; stackCap: number;
    hotbar: Array<{ id: string | null; count: number }>; quick?: { hp: number; stamina: number }; useCooldownMs: number; uses: number; refused: number; panelOpen: boolean; selected: string | null;
    ground: Array<{ x: number; y: number; itemId: string }>; hud: { slotsVisible: number; staminaBarVisible: boolean; staminaFrac: number };
  };
  secondary: { name: string; kind: SecKind; state: 'none' | 'charge' | 'thrust'; cooldownLeftMs: number; chargeFrac: number; uses: number };
  ui: { heartsFilled: number; deathOverlayVisible: boolean; victoryVisible: boolean; minimapRooms: number; startHintVisible: boolean; startHintClosed?: boolean; startHintChipVisible?: boolean; startHintCloseRect?: { x: number; y: number; w: number; h: number }; startHintChipRect?: { x: number; y: number; w: number; h: number }; statusChips: string[]; openDoors: Dir[]; lockedDoors: Dir[]; doorHintArrow: boolean };
  paused: boolean;
  /** M2.10 presentation layer readout. */
  render: { mode: string; views: number; viewsCreated: number; viewsDestroyed: number; projectiles: number; manifestVersion: number; manifestEntities: string[]; simRng: string; art: boolean; artTextures: number; trapSprites: number; pickupSprites: number; hotbarArt: boolean[]; ghosts: number; ghostInfo: unknown[]; heroProps: string[] };
  weapon: { id: WeaponSlot; name: string; kind: 'melee' | 'ranged' | 'lob' | 'throw'; comboStep: number; swing: SwingStats; playerBolts: Array<{ x: number; y: number; dist: number }> };
  cards: {
    owned: Array<{ id: string; count: number }>; synergies: string[]; stats: CardStats;
    choice: { open: boolean; source: ChoiceSource | null; offers: string[]; history: Array<{ source: ChoiceSource; floor: number; roomId: number; offers: string[]; picked: string }> };
    drops: Array<{ x: number; y: number; cardId: string }>;
    pickup?: { cardId: string; full: boolean; duplicate: boolean; binder: string[]; rects: Array<{ act: string; i: number; x: number; y: number; w: number; h: number }> } | null; ignoredDrops?: number; groundWeapons: Array<{ x: number; y: number; weapon: WeaponId }>;
    pedestals: Array<{ x: number; y: number; weapon: WeaponId }>;
    binder: { count: number; max: number; refused: number; hot: Array<{ id: string; uses: number } | null>; used: number };
    pocket: { owned: string[]; carry: string[]; carriedThisRun: string[]; open: boolean };
    tabOpen: boolean; codexOpen: boolean; codex: { collected: string[]; total: number; shown: string[]; page: number; weapons: { collected: string[]; total: number } };
    gold: number; kills: number; shield: number; dodgeCharges: number; maxDodgeCharges: number; traps: Array<{ x: number; y: number; r: number; leftMs: number }>;
  };
  status: Array<{ id: number; burnMs: number; soakMs: number; list: Array<{ id: StatusId; leftMs: number; stacks: number }> }>;
  tuning: Tuning;
}

declare global {
  interface Window {
    __GAME_STATE__?: GameState;
    __GAME_TEST__?: {
      teleportPlayer(x: number, y: number): void;
      teleportEnemy(x: number, y: number): void;
      setEnemyChase(on: boolean): void;
      reset(): void;
      generate(seed: number, floor: number): FloorLayout;
      checkLayout(seed: number, floor: number): string[];
      validateTemplates(): Array<{ id: string; errors: string[] }>;
      gotoRoom(id: number, fromDir?: Dir): void;
      killAllEnemies(): void;
      setHp(hp: number): void;
      exitTile(): { x: number; y: number } | null;
      pageTile(): { x: number; y: number } | null;
      [extra: string]: unknown;
      spawnEnemy(type: string, x: number, y: number): void;
      clearEnemies(): void;
      giveCard(id: string): void;
      setWeapon(id: string): void;
      openChoice(offers?: string[]): void;
      pickChoice(i: number): void;
      clearCodex(): void;
      setPocket(owned: string[], carry?: string[] | null): void; reloadPocket(): void; toggleCarry(id: string): string[];
      useCard(i: number): boolean; forceVictory(): void; openPocket(): void;
      resetCards(): void;
      allCards(): Array<{ id: string; name: string; rarity: string; desc: string; tags: string[] }>;
      rollOffer(seed: number, floor: number, roomId: number, source: string): string[];
      setFloor(n: number): void;
      god(on: boolean): void;
      bot(on: boolean): void;
      simulate(maxMs: number, until?: 'cleared' | 'dead' | 'won'): { elapsedMs: number; cleared: boolean };
      spawnTyped(type: string, x: number, y: number): void;
      forceTonic(v: boolean | null): void;
      setStamina(v: number): void;
      giveItem(id: string, n?: number): boolean;
      dropItem(id: string, x: number, y: number): void;
      useSlot(i: number): void;
      assignSlot(i: number, id: string | null): void;
      openBag(): void;
      applyStatus(id: string, ms?: number): void;
      applyEnemyStatus(i: number, id: string, ms?: number): void;
      clearStatus(): void;
      spawnTrap(kind: string, c: number, r: number, o?: { toxic?: boolean; idleMs?: number; shooterDir?: 'e' | 'w' }): void;
      clearTraps(): void;
      trapPlan(seed: number, floor: number): Array<{ roomId: number; type: string; template: string; traps: TrapSpec[]; errors: string[]; rows: string[]; entries: Array<{ c: number; r: number }> }>;
      placeEnemy(i: number, x: number, y: number): void;
      resetCooldowns(): void;
      setCodexPage(n: number): void;
      botBlind(on: boolean): void;
      damageEnemyIdx(i: number, dmg: number, style?: string): void;
      /** M2.10: deterministic scenario through the scene (presenting every frame with the active renderer) + fingerprint. */
      runScenario(floors?: number): unknown[];
      fingerprint(): unknown;
      simDump(all?: boolean): Record<string, unknown>;
      eventCounts(): Record<string, number>;
    };
  }
}
