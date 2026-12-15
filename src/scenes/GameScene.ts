import Phaser from 'phaser';
import { EXTRA_WEAPONS, loadTuning, WEAPON_IDS, type EnemyType, type SecondaryDef, type PuddleDef, type StatusId, type SwingStats, type TrapKind, type Tuning, type WeaponId } from '../tuning';
import { STATUS_DEFS, StatusSet, statusDef } from '../status';
import { DrainBar, Squash, fmtDamage } from '../feel';
import { HeroSprite, type HeroMeta } from '../hero';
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
const FONT = '"Wanjuan UI", "Noto Sans TC", "Noto Sans CJK TC", "PingFang TC", "Microsoft JhengHei", sans-serif';

type PState = 'idle' | 'move' | 'dodge' | 'hurt' | 'dead';
type Mode = 'dungeon' | 'feel';

// grid cell values
const FLOOR = 0, WALL = 1, DOOR = 2;

interface Enemy {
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
  rect: Phaser.GameObjects.Rectangle;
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
  sq: Squash;                  // M2.8 squash & stretch spring (visual only)
}

/** M2.8 enemy intent tag: what this enemy will do next and how soon (ready 0..1; alert = winding up right now). */
type IntentKind = 'contact' | 'shoot' | 'fan' | 'ring' | 'charge' | 'bomb' | 'slam';
interface Intent { kind: IntentKind; n: number; ready: number; alert: boolean; color: number }
type PopStyle = 'hit' | 'big' | 'dot' | 'player';
interface Pop { t: Phaser.GameObjects.Text; eid: number; style: PopStyle; val: number; born: number; x: number; y: number; color: string; tag: string }

/** Attack telegraph shown before a dangerous move: red lines (dash / shots) or a red circle (blast / slam). k = 0..1 progress. */
interface Tele { kind: 'lines' | 'circle'; x: number; y: number; angles: number[]; len: number; w: number; r: number; k: number; total: number }
interface Ring { x: number; y: number; r0: number; r1: number; born: number; ms: number; color: number }

interface Bolt { x: number; y: number; vx: number; vy: number; r: number; dmg: number; obj: Phaser.GameObjects.Arc; fx?: { status: StatusId; ms?: number } }
/** Player ink bolt (墨水筆). Hits the first enemy it touches; pierce lets it continue. */
interface PBolt { x: number; y: number; vx: number; vy: number; r: number; dist: number; maxDist: number; pierce: number; hit: Set<number>; sw: SwingStats; obj: Phaser.GameObjects.Arc }
interface Trap { x: number; y: number; r: number; left: number; tick: number; total: number }
interface CardDrop { roomId: number; x: number; y: number; cardId: string }
interface GroundWeapon { roomId: number; x: number; y: number; weapon: WeaponId; armed: boolean }
type WeaponSlot = WeaponId | 'practice';
type SecKind = 'thrust' | 'slam' | 'spread' | 'lasso' | 'snip' | 'drench' | 'whirl';
const SEC_KIND: Record<string, SecKind> = { practice: 'thrust', quill: 'thrust', tome: 'slam', pen: 'spread', whip: 'lasso', scissors: 'snip', staff: 'drench', boomerang: 'whirl' };
/** A trap on the floor of the current room (runtime state of a TrapSpec). Phase times in ms. */
interface FloorTrap {
  id: number; kind: TrapKind; c: number; r: number; x: number; y: number; toxic: boolean;
  phase: 'idle' | 'warn' | 'active' | 'rest'; t: number; idleLen: number;
  hit: Set<number>; cd: number; lane: { x0: number; y0: number; x1: number; y1: number; dir: number } | null;
}
interface Arrow { x: number; y: number; vx: number; vy: number; hit: Set<number> }
interface Puddle { x: number; y: number; r: number; left: number; total: number; tick: number; def: PuddleDef; big: boolean }
interface Lob { x0: number; y0: number; x1: number; y1: number; t: number; total: number; rad: number; sw: SwingStats; def: PuddleDef | undefined; big: boolean }
interface Boom { x: number; y: number; dx: number; dy: number; phase: 'out' | 'back'; dist: number; max: number; hit: Set<number>; sw: SwingStats; spin: number; age: number }
interface Whirl { left: number; total: number; ang: number; rehit: Map<number, number>; sw: SwingStats; orbit: number; radius: number; rehitMs: number }
interface SlashFx { a: number; arc: number; r0: number; r1: number; born: number; ms: number; color: number; w: number }
const WEAPON_INFO = weaponDoc.weapons as Array<{ id: string; icon: string; desc: string; sec: string }>;
const WEAPONS_KEY = 'wanjuan.weapons.v1';
const TRAP_INFO: Array<{ kind: TrapKind; name: string; from: number; desc: string }> = [
  { kind: 'blade', name: '刀頁地刺', from: 2, desc: '地板裂出紅光 0.75 秒後刀頁彈起；翻滾的無敵時間可以穿過。敵人也會被刺傷' },
  { kind: 'pool', name: '墨池', from: 2, desc: '踩進去會「浸墨」減速；綠色的毒墨池會疊「墨毒」（第 3 層起出現）' },
  { kind: 'vent', name: '火墨噴口', from: 3, desc: '噴口先亮起並擴大紅圈 0.95 秒，之後噴出火柱：傷害並點燃（翻滾可撲滅）' },
  { kind: 'plate', name: '壓力板', from: 4, desc: '踩上去（敵人也會）牆上的射口亮起紅色射線，0.75 秒後射出箭，沿整排飛行' },
];
type ChoiceSource = 'treasure' | 'guardian' | 'test';
interface ItemDrop { roomId: number; x: number; y: number; itemId: string }
/** Start room, floor 1: the three core weapons always; two of the four newer ones rotate in per run (seeded), on two more pedestals. */
const CORE_PEDESTALS: Array<{ weapon: WeaponId; c: number; r: number }> = [
  { weapon: 'quill', c: 14, r: 11 }, { weapon: 'tome', c: 16, r: 11 }, { weapon: 'pen', c: 18, r: 11 },
];
const EXTRA_PEDESTAL_COLS = [12, 10];

const lerpColor = (a: number, b: number, t: number): number => {
  const r = ((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t, g = ((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t, bl = (a & 255) * (1 - t) + (b & 255) * t;
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
};

export interface GameState {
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
  enemies: Array<{ id: number; type: string; behavior: string; x: number; y: number; hp: number; maxHp: number; active: boolean; state: string; tele: { kind: string; k: number; total: number; flash: boolean } | null; phase2: boolean; intent: Intent | null; sy: number; spring: number }>;
  hero: {
    loaded: boolean; active: boolean; configured: boolean; override: boolean | null; flip: number; size: { w: number; h: number } | null;
    pose: { flip: number; weaponDeg: number; headDeg: number; headDy: number; bodyDy: number; rootAngle: number; fill: boolean; tint: number; alpha: number } | null;
    hitbox: { w: number; h: number }; hitboxMarkerVisible: boolean; textures: Array<{ k: string; w: number; h: number }>;
  };
  feel: {
    pops: Array<{ eid: number; style: string; text: string; val: number; color: string }>; popsCreated: number; popsMerged: number; playerSy: number; playerSpring: number;
    boss: { visible: boolean; type: string; name: string; label: string; hp: number; maxHp: number; loss: number; notches: number[]; phase: number };
  };
  floorTraps: Array<{ id: number; kind: TrapKind; c: number; r: number; x: number; y: number; phase: string; t: number; toxic: boolean; lane: { x0: number; y0: number; x1: number; y1: number } | null }>;
  arrows: Array<{ x: number; y: number }>;
  weaponFx: {
    puddles: Array<{ x: number; y: number; r: number; leftMs: number; status: StatusId }>; lobs: Array<{ x: number; y: number; k: number }>;
    booms: Array<{ x: number; y: number; phase: string }>; whirl: { active: boolean; leftMs: number; books: Array<{ x: number; y: number }> };
  };
  bolts: number;
  room: { width: number; height: number; tile: number };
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
    hotbar: Array<{ id: string | null; count: number }>; useCooldownMs: number; uses: number; refused: number; panelOpen: boolean; selected: string | null;
    ground: Array<{ x: number; y: number; itemId: string }>; hud: { slotsVisible: number; staminaBarVisible: boolean; staminaFrac: number };
  };
  secondary: { name: string; kind: SecKind; state: 'none' | 'charge' | 'thrust'; cooldownLeftMs: number; chargeFrac: number; uses: number };
  ui: { heartsFilled: number; deathOverlayVisible: boolean; victoryVisible: boolean; minimapRooms: number; startHintVisible: boolean; statusChips: string[]; openDoors: Dir[]; lockedDoors: Dir[]; doorHintArrow: boolean };
  paused: boolean;
  weapon: { id: WeaponSlot; name: string; kind: 'melee' | 'ranged' | 'lob' | 'throw'; comboStep: number; swing: SwingStats; playerBolts: Array<{ x: number; y: number; dist: number }> };
  cards: {
    owned: Array<{ id: string; count: number }>; synergies: string[]; stats: CardStats;
    choice: { open: boolean; source: ChoiceSource | null; offers: string[]; history: Array<{ source: ChoiceSource; floor: number; roomId: number; offers: string[]; picked: string }> };
    drops: Array<{ x: number; y: number; cardId: string }>; groundWeapons: Array<{ x: number; y: number; weapon: WeaponId }>;
    pedestals: Array<{ x: number; y: number; weapon: WeaponId }>;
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
      spawnEnemy(type: string, x: number, y: number): void;
      clearEnemies(): void;
      giveCard(id: string): void;
      setWeapon(id: string): void;
      openChoice(offers?: string[]): void;
      pickChoice(i: number): void;
      clearCodex(): void;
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
    };
  }
}

export class GameScene extends Phaser.Scene {
  private tuning!: Tuning;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;
  private mode: Mode = 'dungeon';
  private feelTemplateId = 'm0_feel';
  private urlSeed: number | null = null;

  // player sim state (M0)
  private px = 0; private py = 0; private vx = 0; private vy = 0;
  private hp = 0;
  private state: PState = 'idle';
  private facing = { x: 1, y: 0 };
  private dodgeT = -1;
  private dodgeDir = { x: 1, y: 0 };
  private cooldownLeft = 0;
  private hitInvulnLeft = 0;
  private stunLeft = 0;
  private dodgeBuffer = 0;
  private dead = false;

  // attack (M1)
  private attackBuffer = 0;
  private attackActive = 0;
  private attackCd = 0;
  private attackHit = new Set<number>();
  private attackDir = { x: 1, y: 0 };
  private swings = 0;
  private attackHits = 0;
  private attackSwing = 0;       // ms left of the visible swing effect
  private attackSwingTotal = 1;
  // mouse aiming
  private mouseSeen = false;
  private cursorWorld: { x: number; y: number } | null = null;
  private mouseDown = false;
  private aim = { x: 1, y: 0 };
  private hitStopLeft = 0;
  private contextMenuPrevented = 0;
  private aimGfx!: Phaser.GameObjects.Graphics;
  private slashGfx!: Phaser.GameObjects.Graphics;
  private simSteps = 0;

  // weapons (M2)
  private weaponId: WeaponSlot = 'quill';
  private urlWeapon: WeaponId | null = null;
  private curSwing!: SwingStats;
  private comboStep = -1;
  private sinceSwing = 1e9;
  private swingCrit = false;
  private playerBolts: PBolt[] = [];
  // page cards (M2)
  private owned = new Map<string, number>();
  private stats: CardStats = computeStats(new Map());
  private choice: { open: boolean; source: ChoiceSource | null; offers: string[]; roomId: number } = { open: false, source: null, offers: [], roomId: -1 };
  private choiceHistory: Array<{ source: ChoiceSource; floor: number; roomId: number; offers: string[]; picked: string }> = [];
  private choiceUi: Phaser.GameObjects.Container | null = null;
  private choiceCards: Array<{ bg: Phaser.GameObjects.Rectangle; x: number; y: number; w: number; h: number; color: number }> = [];
  private tabOpen = false;
  private codexOpen = false;
  private panelUi: Phaser.GameObjects.Container | null = null;
  private codex = new Set<string>();
  private gold = 0;
  private kills = 0;
  private killsTowardHeal = 0;
  private shield = 0;
  private dodgeCharges = 1;
  private critReady = false;
  private lastHitBlocked = false;
  private traps: Trap[] = [];
  private drops: CardDrop[] = [];
  private groundWeapons: GroundWeapon[] = [];
  private lastKill = { x: 400, y: 240 };
  // run structure (M2.5)
  private runFloors = 5;
  private won = false;
  private runMs = 0;
  private damageTaken = 0;
  private hitsTaken = 0;
  private godMode = false;
  private botOn = false;
  private botDir = { x: 0, y: 0 };
  private botReact = 0;
  private tonicForce: boolean | null = null;
  private victoryUi!: Phaser.GameObjects.Container;
  private victoryText!: Phaser.GameObjects.Text;
  private secHud!: Phaser.GameObjects.Text;
  // stamina (體力) + consumables (M2.6)
  private stamina = 100;
  private staminaIdle = 0;
  private exhausted = false;
  private staminaFlash = 0;
  private denyCd = 0;
  private denied = 0;
  private exhaustedMs = 0;
  private staminaSpent = 0;
  private secPaid = 0;
  private bag = new Backpack(12, 6);
  private hotbar: Array<string | null> = [null, null, null, null];
  private useCd = 0;
  private itemUses = 0;
  private itemRefused = 0;
  private fullMsgCd = 0;
  private itemDrops: ItemDrop[] = [];
  private lying = new Set<number>();
  private roomKills = 0;
  private bagOpen = false;
  private bagSel: string | null = null;
  private bagDrag = false;
  private bagRects: Array<{ kind: 'stack' | 'hot'; i: number; id: string | null; x: number; y: number; w: number; h: number }> = [];
  private bagInfo: Phaser.GameObjects.Text | null = null;
  private audio: AudioContext | null = null;
  private stLabel!: Phaser.GameObjects.Text;
  private stBg!: Phaser.GameObjects.Rectangle;
  private stFill!: Phaser.GameObjects.Rectangle;
  private stText!: Phaser.GameObjects.Text;
  private hotBg: Phaser.GameObjects.Rectangle[] = [];
  private hotIcon: Phaser.GameObjects.Text[] = [];
  private hotCount: Phaser.GameObjects.Text[] = [];
  private hotCd: Phaser.GameObjects.Rectangle[] = [];
  private hotFlash: Array<{ ms: number; color: number }> = [{ ms: 0, color: 0 }, { ms: 0, color: 0 }, { ms: 0, color: 0 }, { ms: 0, color: 0 }];
  // statuses (M2.7)
  private pst = new StatusSet();
  private ward = 0;
  private stunImmune = 0;
  private dotFlash = 0;
  private wardMsgCd = 0;
  private bleedLast = { x: 0, y: 0 };
  private statusDamage = 0;
  private statusApplied = 0;
  private enemyStatusApplied = 0;
  private botBlind = false;
  private trapHits = 0;
  private statusTexts: Phaser.GameObjects.Text[] = [];
  private statusGfx!: Phaser.GameObjects.Graphics;
  // floor traps + new weapons (M2.7)
  private floorTraps: FloorTrap[] = [];
  private arrows: Arrow[] = [];
  private trapGfx!: Phaser.GameObjects.Graphics;
  private nextTrapId = 1;
  private puddles: Puddle[] = [];
  private lobs: Lob[] = [];
  private booms: Boom[] = [];
  private whirl: Whirl | null = null;
  private delayed: Array<{ t: number; fn: () => void }> = [];
  private slashFx: SlashFx[] = [];
  private extraPed: WeaponId[] = [];
  private weaponsSeen = new Set<string>();
  private codexPage = 0;
  private codexTabs: Array<{ page: number; x: number; y: number; w: number; h: number }> = [];
  // secondary attack (right click / K)
  private rightDown = false;
  private keyK = false;
  private secBuffer = 0;
  private secCd = 0;
  private secUses = 0;
  private sec = { state: 'none' as 'none' | 'charge' | 'thrust', t: 0, dx: 1, dy: 0, sx: 0, sy: 0, power: 1, hit: new Set<number>() };
  private rings: Ring[] = [];
  private quiet = false;
  private hero: HeroSprite | null = null;
  private heroLoadFailed = false;
  private heroActive = false;
  private heroFlip: 1 | -1 = 1;
  private heroOverride: boolean | null = null;   // ?hero=off / ?hero=on (tests, comparison shots)
  // M2.8 feel: damage numbers, player squash, boss bar
  private pops: Pop[] = [];
  private popPool: Phaser.GameObjects.Text[] = [];
  private popNext: PopStyle | null = null;
  private popColor = '';
  private popTag = '';   // word shown next to a big number (暴擊 / 鞭梢)
  private popsCreated = 0;
  private popsMerged = 0;
  private psq = new Squash();
  private bossDrain = new Map<number, DrainBar>();
  private bossGfx!: Phaser.GameObjects.Graphics;
  private bossLabel!: Phaser.GameObjects.Text;
  private bossShown = false;
  private fanFx: { a: number; spread: number; len: number; born: number } | null = null;
  private fxGfx!: Phaser.GameObjects.Graphics;
  private pickupGfx!: Phaser.GameObjects.Graphics;
  private cardIcons: Phaser.GameObjects.GameObject[] = [];
  private cardIconRects: Array<{ id: string; x: number; y: number; w: number; h: number }> = [];
  private tooltip!: Phaser.GameObjects.Text;

  // enemies
  private enemies: Enemy[] = [];
  private bolts: Bolt[] = [];
  private enemyChase = true;
  private nextEnemyId = 1;
  private flow = new FlowField(COLS, ROWS);
  private flowTile = { c: -1, r: -1 };
  private flowAge = 0;

  // dungeon
  private seed = 0;
  private floor = 1;
  private layout!: FloorLayout;
  private roomId = 0;
  private grid: number[][] = [];
  private template!: Template;
  private doorsLocked = false;
  private cleared = new Set<number>();
  private visited = new Set<number>();
  private collected = new Set<number>(); // treasure rooms whose page was taken
  private pages = 0;
  private transitions = 0;

  // visuals
  private roomGfx!: Phaser.GameObjects.Graphics;
  private doorGfx!: Phaser.GameObjects.Graphics;
  private propGfx!: Phaser.GameObjects.Graphics;
  private minimap!: Phaser.GameObjects.Graphics;
  private playerRect!: Phaser.GameObjects.Rectangle;
  private hearts: Phaser.GameObjects.Rectangle[] = [];
  private cdBar!: Phaser.GameObjects.Rectangle;
  private hudText!: Phaser.GameObjects.Text;
  private banner!: Phaser.GameObjects.Text;
  private bannerLeft = 0;
  private debugText!: Phaser.GameObjects.Text;
  private deathOverlay!: Phaser.GameObjects.Container;
  private debugOn = false;
  private frameCount = 0;
  private minimapRooms = 0;
  private leftStartOnce = false;          // start-room hint hidden after leaving the start room the first time
  private hintBox!: Phaser.GameObjects.Container;
  private signLabels: Phaser.GameObjects.Text[] = [];
  private doorPulse = 0;
  private doorHintArrow = false;

  constructor() {
    super('Game');
  }

  init(data: { tuning: Tuning }): void {
    this.tuning = data.tuning;
  }

  preload(): void {
    this.load.font('Wanjuan UI', `${import.meta.env.BASE_URL}fonts/wanjuan-ui.ttf`, 'truetype');
    // M2.9 hero cutout layers (if anything fails to load the game keeps the M0 square)
    const art = `${import.meta.env.BASE_URL}art/hero/`;
    this.load.json('hero-meta', `${art}hero.json`);
    for (const k of ['body', 'head', 'weapon']) this.load.image(`hero-${k}`, `${art}${k}.png`);
    this.load.on('loaderror', (f: { key: string }) => { if (f.key.startsWith('hero-')) this.heroLoadFailed = true; });
  }

  create(): void {
    const qs = new URLSearchParams(window.location.search);
    this.mode = qs.get('mode') === 'feel' ? 'feel' : 'dungeon';
    const roomParam = qs.get('room');
    if (roomParam && templateById(roomParam)) this.feelTemplateId = roomParam;
    this.urlSeed = parseSeed(qs.get('seed'));
    const wq = qs.get('weapon');
    if (wq && (WEAPON_IDS as string[]).includes(wq)) this.urlWeapon = wq as WeaponId;
    this.codex = loadCodex();
    try { const raw = window.localStorage.getItem(WEAPONS_KEY); const arr = raw ? (JSON.parse(raw) as unknown) : []; if (Array.isArray(arr)) for (const x of arr) if (typeof x === 'string' && (WEAPON_IDS as string[]).includes(x)) this.weaponsSeen.add(x); } catch { /* private mode */ }
    this.runFloors = this.tuning.run.floors;
    const fl = Number(qs.get('floors'));
    if (Number.isInteger(fl) && fl >= 1 && fl <= 20) this.runFloors = fl;

    this.roomGfx = this.add.graphics().setDepth(0);
    this.propGfx = this.add.graphics().setDepth(1);
    this.doorGfx = this.add.graphics().setDepth(2);
    this.trapGfx = this.add.graphics().setDepth(2);
    this.statusGfx = this.add.graphics().setDepth(12);
    this.bossGfx = this.add.graphics().setDepth(21);
    this.bossLabel = this.add.text(400, 42, '', { fontFamily: FONT, fontSize: '11px', color: '#ffffff', fontStyle: 'bold', stroke: '#000000', strokeThickness: 3 }).setOrigin(0.5).setDepth(22).setVisible(false);
    this.pickupGfx = this.add.graphics().setDepth(3);
    this.fxGfx = this.add.graphics().setDepth(4);
    this.playerRect = this.add.rectangle(0, 0, this.tuning.player.size, this.tuning.player.size, 0xe8d9a8).setStrokeStyle(2, 0x3a2a14).setDepth(6);
    const hp = qs.get('hero');
    this.heroOverride = hp === 'off' ? false : hp === 'on' ? true : null;
    if (!this.heroLoadFailed && this.cache.json.has('hero-meta') && ['body', 'head', 'weapon'].every((k) => this.textures.exists(`hero-${k}`))) {
      this.hero = new HeroSprite(this, this.tuning.hero, this.cache.json.get('hero-meta') as HeroMeta);
    }
    this.aimGfx = this.add.graphics().setDepth(7);
    this.slashGfx = this.add.graphics().setDepth(8);
    this.cdBar = this.add.rectangle(0, 0, 24, 3, 0x6ec1e4).setDepth(7);

    this.add.text(12, 5, 'HP', { fontFamily: FONT, fontSize: '14px', color: '#e8d9a8' }).setDepth(20);
    this.hudText = this.add.text(150, 5, '', { fontFamily: FONT, fontSize: '14px', color: '#e8d9a8', backgroundColor: '#14101c' }).setDepth(20).setPadding(4, 1, 4, 1);
    this.minimap = this.add.graphics().setDepth(21);
    this.banner = this.add.text(400, 120, '', { fontFamily: FONT, fontSize: '28px', color: '#f4d35e', fontStyle: 'bold', backgroundColor: '#14101ccc' }).setOrigin(0.5).setPadding(10, 4, 10, 4).setDepth(35).setVisible(false);

    const ovBg = this.add.rectangle(400, 240, 800, 480, 0x0a0610, 0.72);
    const ovTitle = this.add.text(400, 200, 'SWALLOWED BY INK', { fontFamily: 'monospace', fontSize: '40px', color: '#d0463c', fontStyle: 'bold' }).setOrigin(0.5);
    const ovSub = this.add.text(400, 250, 'YOU DIED', { fontFamily: 'monospace', fontSize: '20px', color: '#e8d9a8' }).setOrigin(0.5);
    const ovHint = this.add.text(400, 300, 'Press ENTER or SPACE to restart', { fontFamily: 'monospace', fontSize: '16px', color: '#cfc3a0' }).setOrigin(0.5);
    this.deathOverlay = this.add.container(0, 0, [ovBg, ovTitle, ovSub, ovHint]).setDepth(45).setVisible(false);
    const vBg = this.add.rectangle(400, 240, 800, 480, 0x07040c, 0.82);
    const vTitle = this.add.text(400, 130, '通關！', { fontFamily: FONT, fontSize: '52px', color: '#f4d35e', fontStyle: 'bold' }).setOrigin(0.5);
    const vSub = this.add.text(400, 188, '館長倒下了，你帶著書頁走出了萬卷迷城', { fontFamily: FONT, fontSize: '20px', color: '#e8d9a8' }).setOrigin(0.5);
    this.victoryText = this.add.text(400, 270, '', { fontFamily: FONT, fontSize: '17px', color: '#cfc3a0', align: 'center', lineSpacing: 6 }).setOrigin(0.5);
    const vHint = this.add.text(400, 380, 'Enter / Space：再來一局（圖鑑會保留）', { fontFamily: FONT, fontSize: '17px', color: '#7fffd4' }).setOrigin(0.5);
    this.victoryUi = this.add.container(0, 0, [vBg, vTitle, vSub, this.victoryText, vHint]).setDepth(46).setVisible(false);
    this.secHud = this.add.text(792, 474, '', { fontFamily: FONT, fontSize: '13px', color: '#e8d9a8', backgroundColor: '#14101ccc' }).setOrigin(1, 1).setPadding(4, 1, 4, 1).setDepth(20);

    this.stLabel = this.add.text(12, 19, '體力', { fontFamily: FONT, fontSize: '11px', color: '#cfc3a0' }).setDepth(20);
    this.stBg = this.add.rectangle(46, 26, 124, 9, 0x1a1420).setOrigin(0, 0.5).setStrokeStyle(2, 0x3a2f4a).setDepth(20);
    this.stFill = this.add.rectangle(48, 26, 120, 5, 0x6bd36b).setOrigin(0, 0.5).setDepth(21);
    this.stText = this.add.text(176, 26, '', { fontFamily: 'monospace', fontSize: '10px', color: '#cfc3a0' }).setOrigin(0, 0.5).setDepth(20);
    for (let i = 0; i < HOTBAR_SLOTS; i++) {
      const x = this.hotX(i), y = 464;
      this.hotBg.push(this.add.rectangle(x, y, 28, 28, 0x1c1528, 0.95).setStrokeStyle(2, 0x6b5a8a).setDepth(20));
      this.hotIcon.push(this.add.text(x, y + 1, '', { fontFamily: FONT, fontSize: '16px', color: '#ffffff' }).setOrigin(0.5).setDepth(21));
      this.hotCount.push(this.add.text(x + 13, y + 13, '', { fontFamily: 'monospace', fontSize: '10px', color: '#ffffff', backgroundColor: '#000000aa' }).setOrigin(1, 1).setDepth(22));
      this.add.text(x - 13, y - 13, `${i + 1}`, { fontFamily: 'monospace', fontSize: '10px', color: '#cfc3a0' }).setOrigin(0, 0).setDepth(22);
      this.hotCd.push(this.add.rectangle(x - 14, y + 14, 28, 0, 0x000000, 0.65).setOrigin(0, 1).setDepth(23));
    }

    const hintBg = this.add.rectangle(0, 0, 500, 164, 0x120c1c, 0.94).setStrokeStyle(3, 0xc9a24a);
    const hintTitle = this.add.text(0, -64, '萬卷迷城 · 第 1 層', { fontFamily: FONT, fontSize: '20px', color: '#f4d35e', fontStyle: 'bold' }).setOrigin(0.5);
    const hintKeys = this.add.text(0, -10, 'WASD / 方向鍵   移動      Space / Shift   翻滾\n滑鼠瞄準   左鍵攻擊（按住連擊）   J / Z   鍵盤攻擊\n右鍵 / K   副攻擊（每把武器不同）    踩上右下台座換武器\nTAB 本局卡片    B 背包    1–4 使用道具    C 圖鑑    F3 除錯面板', { fontFamily: FONT, fontSize: '15px', color: '#f4ecd0', align: 'center', lineSpacing: 4 }).setOrigin(0.5);
    const hintGoal = this.add.text(0, 62, '▶ 走進發光的門，開始探索 ◀', { fontFamily: FONT, fontSize: '18px', color: '#7fffd4', fontStyle: 'bold' }).setOrigin(0.5);
    this.hintBox = this.add.container(400, 150, [hintBg, hintTitle, hintKeys, hintGoal]).setDepth(34).setVisible(false);
    this.tooltip = this.add.text(0, 0, '', { fontFamily: FONT, fontSize: '13px', color: '#f4ecd0', backgroundColor: '#120c1cee', wordWrap: { width: 230, useAdvancedWrap: true } })
      .setPadding(6, 4, 6, 4).setDepth(58).setVisible(false);

    this.debugText = this.add.text(12, 62, '', { fontFamily: 'monospace', fontSize: '11px', color: '#9fffa0', backgroundColor: '#000000' }).setDepth(30).setVisible(false).setResolution(2);

    const kb = this.input.keyboard!;
    const K = Phaser.Input.Keyboard.KeyCodes;
    this.keys = kb.addKeys({
      w: K.W, a: K.A, s: K.S, d: K.D, up: K.UP, left: K.LEFT, down: K.DOWN, right: K.RIGHT,
      space: K.SPACE, shift: K.SHIFT,
    }) as Record<string, Phaser.Input.Keyboard.Key>;
    kb.addCapture('SPACE,UP,DOWN,LEFT,RIGHT,F3,TAB');
    // Buffer presses on the key event itself so a very short tap between two frames is never lost.
    // While dead, SPACE restarts instead of dodging.
    const buf = () => Math.max(this.tuning.dodge.inputBufferMs, 1);
    kb.on('keydown-SPACE', (e: KeyboardEvent) => {
      if (e.repeat || this.isPaused()) return;
      if (this.dead || this.won) { this.restart(); return; }
      this.dodgeBuffer = buf();
    });
    kb.on('keydown-SHIFT', (e: KeyboardEvent) => { if (!e.repeat && !this.dead && !this.isPaused()) this.dodgeBuffer = buf(); });
    const queueAttack = (e: KeyboardEvent) => { if (!e.repeat && !this.dead && !this.isPaused()) this.attackBuffer = buf(); };
    // card choice: 1 / 2 / 3 ; panels: TAB (this run's cards), C (codex), Esc closes panels
    // 1-4: while the card choice is open 1-3 pick a card; in the backpack they assign the selected item; otherwise they use the hotkey item
    const numKey = (i: number) => (e: KeyboardEvent) => { if (!e.repeat) this.numberKey(i); };
    kb.on('keydown-ONE', numKey(0)); kb.on('keydown-TWO', numKey(1)); kb.on('keydown-THREE', numKey(2)); kb.on('keydown-FOUR', numKey(3));
    kb.on('keydown-NUMPAD_ONE', numKey(0)); kb.on('keydown-NUMPAD_TWO', numKey(1)); kb.on('keydown-NUMPAD_THREE', numKey(2)); kb.on('keydown-NUMPAD_FOUR', numKey(3));
    kb.on('keydown-B', (e: KeyboardEvent) => { if (!e.repeat) this.togglePanel('bag'); });
    kb.on('keydown-I', (e: KeyboardEvent) => { if (!e.repeat) this.togglePanel('bag'); });
    kb.on('keydown-TAB', (e: KeyboardEvent) => { e.preventDefault(); if (!e.repeat) this.togglePanel('tab'); });
    kb.on('keydown-C', (e: KeyboardEvent) => { if (!e.repeat) this.togglePanel('codex'); });
    const codexNav = (d: number) => (e: KeyboardEvent) => { if (!e.repeat && this.codexOpen) this.setCodexPage(this.codexPage + d); };
    kb.on('keydown-LEFT', codexNav(-1)); kb.on('keydown-RIGHT', codexNav(1)); kb.on('keydown-A', codexNav(-1)); kb.on('keydown-D', codexNav(1));
    kb.on('keydown-ESC', () => { if (this.tabOpen || this.codexOpen || this.bagOpen) this.togglePanel(null); });
    kb.on('keydown-K', (e: KeyboardEvent) => { if (!e.repeat && !this.dead && !this.isPaused()) { this.keyK = true; this.secBuffer = buf(); } });
    kb.on('keyup-K', () => { this.keyK = false; });
    kb.on('keydown-J', queueAttack);
    kb.on('keydown-Z', queueAttack);
    // mouse: moving = aim (full 360°); left button = attack; holding it repeats at the cooldown (tuning.attack.holdRepeat)
    const readCursor = (p: Phaser.Input.Pointer) => {
      const w = this.cameras.main.getWorldPoint(p.x, p.y);
      this.cursorWorld = { x: w.x, y: w.y };
      this.mouseSeen = true;
    };
    this.input.on('pointermove', readCursor);
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      readCursor(p);
      if (this.isPaused()) {
        if (this.bagOpen) { this.bagPointer(p.button); return; }
        if (this.codexOpen) { this.codexClick(); return; }
        if (p.button === 0 && this.choice.open) {
          const w = this.cursorWorld!;
          const i = this.choiceCards.findIndex((c) => w.x >= c.x && w.x <= c.x + c.w && w.y >= c.y && w.y <= c.y + c.h);
          if (i >= 0) this.pickChoice(i);
        }
        return;
      }
      if (p.button === 2) { if (!this.dead) { this.rightDown = true; this.secBuffer = buf(); } return; }
      if (p.button !== 0) return;
      this.mouseDown = true;
      if (!this.dead) this.attackBuffer = buf();
    });
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => { if (p.button === 0 && this.bagOpen) this.bagRelease(); if (p.button === 0) this.mouseDown = false; if (p.button === 2) this.rightDown = false; });
    this.input.on('pointerupoutside', () => { this.mouseDown = false; this.rightDown = false; });
    this.input.on('gameout', () => { this.mouseDown = false; this.rightDown = false; });
    const canvas = this.game.canvas;
    canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); this.contextMenuPrevented++; }, true);
    canvas.style.touchAction = 'none';
    canvas.style.userSelect = 'none';

    const toggleDebug = (e: KeyboardEvent) => { if (e.repeat) return; this.debugOn = !this.debugOn; };
    kb.on('keydown-F3', toggleDebug);
    kb.on('keydown-BACKTICK', toggleDebug);
    kb.on('keydown-R', (e: KeyboardEvent) => { if (!e.repeat) this.reloadTuning(); });
    kb.on('keydown-ENTER', (e: KeyboardEvent) => { if (!e.repeat && (this.dead || this.won)) this.restart(); });
    kb.addCapture('ENTER');

    window.__GAME_TEST__ = {
      teleportPlayer: (x, y) => { this.px = x; this.py = y; },
      teleportEnemy: (x, y) => { const e = this.enemies[0]; if (e) { e.x = x; e.y = y; } },
      setEnemyChase: (on) => { this.enemyChase = on; },
      reset: () => this.restart(),
      generate: (seed, floor) => generateFloor(seed, floor),
      checkLayout: (seed, floor) => checkLayout(generateFloor(seed, floor)),
      validateTemplates: () => TEMPLATES.map((t) => ({ id: t.id, errors: validateTemplate(t) })),
      gotoRoom: (id, fromDir) => { if (this.mode === 'dungeon' && this.layout.rooms[id]) this.enterRoom(id, fromDir ?? this.anyDoorDir(id)); },
      killAllEnemies: () => { for (const e of [...this.enemies]) this.damageEnemy(e, 999, 0, 0); },
      spawnEnemy: (type: string, x: number, y: number) => this.spawnEnemy(type, x, y, 0),
      clearEnemies: () => this.clearEnemies(),
      setHp: (hp) => { this.hp = Math.max(1, Math.min(this.maxHp(), hp)); },
      setFloor: (n) => { if (this.mode === 'dungeon') { this.closeChoiceUi(); this.resetPlayerTimers(); this.startFloor(Math.max(1, n)); } },
      god: (on) => { this.godMode = on; },
      bot: (on) => { this.botOn = on; if (!on) { this.botDir = { x: 0, y: 0 }; this.mouseDown = false; } },
      simulate: (maxMs, until = 'cleared') => this.simulate(maxMs, until),
      spawnTyped: (type, x, y) => this.spawnEnemy(type, x, y, 0),
      forceTonic: (v) => { this.tonicForce = v; },
      setStamina: (v) => { this.stamina = Math.max(0, Math.min(this.tuning.stamina.max, v)); this.staminaIdle = 0; this.updateExhausted(); },
      giveItem: (id, n = 1) => this.addItem(id, n),
      dropItem: (id, x, y) => { this.itemDrops.push({ roomId: this.roomId, x, y, itemId: id }); },
      useSlot: (i) => this.useHotkey(i),
      assignSlot: (i, id) => { this.hotbar[i] = id; },
      openBag: () => this.togglePanel('bag'),
      applyStatus: (id, ms) => { this.inflictPlayer(id as StatusId, ms); },
      applyEnemyStatus: (i, id, ms) => { const e = this.enemies[i]; if (e) this.applyEnemyStatus(e, id as StatusId, ms); },
      clearStatus: () => { this.pst.clear(); this.stunLeft = 0; this.ward = 0; this.stunImmune = 0; },
      spawnTrap: (kind, c, r, o) => this.spawnTrapAt(kind as TrapKind, c, r, o),
      clearTraps: () => { this.floorTraps = []; this.arrows = []; },
      trapPlan: (seed, floor) => generateFloor(seed, floor).rooms.map((rm) => {
        const t = templateById(rm.templateId)!;
        const traps = rm.type === 'combat' ? planTraps(seed, floor, rm.id, t, this.tuning.traps) : [];
        return { roomId: rm.id, type: rm.type, template: t.id, traps, errors: validateTraps(t, traps, this.tuning.traps), rows: t.rows, entries: DIRS.map((d) => entryTile(d)) };
      }),
      placeEnemy: (i, x, y) => { const e = this.enemies[i]; if (e) { e.x = x; e.y = y; e.lx = x; e.ly = y; } },
      resetCooldowns: () => { this.attackCd = 0; this.secCd = 0; this.cooldownLeft = 0; this.dodgeCharges = this.stats.dodgeCharges; },
      setCodexPage: (n) => this.setCodexPage(n),
      botBlind: (on) => { this.botBlind = on; },
      damageEnemyIdx: (i, dmg, style) => { const e = this.enemies[i]; if (e) { this.popNext = (style as PopStyle) ?? 'hit'; this.damageEnemy(e, dmg, 0, 0, 0, 0); } },
      giveCard: (id) => this.giveCard(id, false),
      setWeapon: (id) => { if ((WEAPON_IDS as string[]).includes(id) || id === 'practice') this.setWeapon(id as WeaponSlot, false); },
      openChoice: (offers) => this.openChoice('test', offers ?? rollOffer(this.seed, this.floor, this.roomId, 'test', this.tuning.cards.offerWeights)),
      pickChoice: (i) => this.pickChoice(i),
      clearCodex: () => { this.codex.clear(); saveCodex(this.codex); },
      resetCards: () => { this.owned.clear(); this.refreshStats(); },
      allCards: () => CARDS.map((c) => ({ id: c.id, name: c.name, rarity: c.rarity, desc: c.desc, tags: c.tags })),
      rollOffer: (seed, floor, roomId, source) => rollOffer(seed, floor, roomId, source, source === 'guardian' ? this.tuning.cards.guardianWeights : this.tuning.cards.offerWeights),
      exitTile: () => this.findMarker('X'),
      pageTile: () => this.findMarker('T'),
    };

    this.restart();
    this.publish(true);
  }

  // ------------------------------------------------------------------ run / floor / room setup

  /** Fresh run. Feel mode: reload the M0 test room. Dungeon: floor 1 (same seed if ?seed= was given). */
  private restart(): void {
    const t = this.tuning;
    this.closeChoiceUi();
    this.togglePanel(null);
    this.won = false; this.runMs = 0; this.damageTaken = 0; this.hitsTaken = 0;
    this.secCd = 0; this.secBuffer = 0; this.secUses = 0; this.sec.state = 'none'; this.rightDown = false; this.keyK = false;
    this.rings = []; this.fanFx = null;
    this.owned.clear();
    this.stats = computeStats(this.owned);
    this.gold = 0; this.kills = 0; this.killsTowardHeal = 0; this.critReady = false;
    this.drops = []; this.groundWeapons = []; this.choiceHistory = [];
    this.pst.clear(); this.ward = 0; this.stunImmune = 0; this.dotFlash = 0; this.statusDamage = 0; this.statusApplied = 0; this.enemyStatusApplied = 0; this.trapHits = 0;
    this.floorTraps = []; this.arrows = []; this.puddles = []; this.lobs = []; this.booms = []; this.whirl = null; this.delayed = []; this.slashFx = [];
    this.extraPed = [];
    this.itemDrops = []; this.lying.clear(); this.bag.clear(); this.hotbar = [null, null, null, null]; this.useCd = 0; this.itemUses = 0; this.itemRefused = 0;
    this.bagSel = null; this.stamina = t.stamina.max; this.exhausted = false; this.staminaIdle = 0; this.staminaFlash = 0; this.denyCd = 0;
    this.denied = 0; this.exhaustedMs = 0; this.staminaSpent = 0; this.secPaid = 0; this.syncBag();
    this.setWeapon(this.mode === 'feel' ? (this.urlWeapon ?? 'practice') : (this.urlWeapon ?? t.weapons.startWeapon), false);
    this.rebuildCardIcons();
    this.hp = this.maxHp();
    this.dead = false;
    this.resetPlayerTimers();
    this.facing = { x: 1, y: 0 };
    this.vx = this.vy = 0;
    this.state = 'idle';
    this.enemyChase = t.enemy.chase;
    this.rebuildHearts();
    if (this.mode === 'feel') {
      this.setupFeelRoom();
    } else {
      this.leftStartOnce = false;
      this.floor = 1;
    this.seed = this.urlSeed ?? (Math.floor(Math.random() * 2 ** 31) >>> 0);
      this.extraPed = this.rollPedestalExtras();
      this.pages = 0;
      this.startFloor(1);
    }
  }

  private resetPlayerTimers(): void {
    this.dodgeT = -1; this.cooldownLeft = 0; this.hitInvulnLeft = 0; this.stunLeft = 0; this.dodgeBuffer = 0;
    this.attackBuffer = 0; this.attackActive = 0; this.attackCd = 0; this.attackHit.clear();
    this.sec.state = 'none'; this.secBuffer = 0;
    this.dodgeCharges = this.stats.dodgeCharges; this.comboStep = -1; this.sinceSwing = 1e9; this.hitStopLeft = 0;
  }

  private setupFeelRoom(): void {
    this.template = templateById(this.feelTemplateId)!;
    this.grid = this.buildGrid(this.template, { n: -1, e: -1, s: -1, w: -1 });
    this.doorsLocked = false;
    this.clearEnemies();
    this.shield = this.stats.shieldPerRoom;
    this.px = 3 * TILE; this.py = 7.5 * TILE;
    const ms = markers(this.template).filter((m) => 'crh'.includes(m.ch));
    if (ms.length) {
      for (const m of ms) this.spawnEnemy(this.markerType(m.ch), (m.c + 0.5) * TILE, (m.r + 0.5) * TILE, 0);
    } else {
      this.spawnEnemy('inkblot', 21 * TILE, 7.5 * TILE, 0); // M0 position
    }
    this.drawRoom();
    this.drawMinimap();
  }

  private startFloor(floor: number): void {
    this.floor = floor;
    this.layout = generateFloor(this.seed, floor);
    this.pst.clear(); this.ward = 0; this.stunImmune = 0; // a new floor starts clean
    this.cleared.clear();
    this.visited.clear();
    this.collected.clear();
    this.drops = [];
    this.itemDrops = [];
    this.lying.clear();
    this.groundWeapons = [];
    this.enterRoom(this.layout.startId, null);
    this.px = 12.5 * TILE; this.py = 7.5 * TILE;
    this.showBanner(floor === 1 ? '第 1 層' : `第 ${floor} 層`);
  }

  private nextFloor(): void {
    this.resetPlayerTimers();
    this.vx = this.vy = 0;
    this.startFloor(this.floor + 1);
  }

  private anyDoorDir(id: number): Dir {
    const r = this.layout.rooms[id];
    return DIRS.find((d) => r.doors[d] >= 0) ?? 'w';
  }

  /** Enter a room. fromDir = the side of the NEW room the player comes in through (null = spawn in centre). */
  private enterRoom(id: number, fromDir: Dir | null): void {
    const node = this.layout.rooms[id];
    if (this.mode === 'dungeon' && this.transitions > 0 && this.roomId === this.layout.startId && id !== this.roomId) this.leftStartOnce = true;
    this.roomId = id;
    this.template = templateById(node.templateId)!;
    this.grid = this.buildGrid(this.template, node.doors);
    const firstVisit = !this.visited.has(id);
    this.visited.add(id);
    this.clearEnemies();
    this.roomKills = 0;
    this.shield = this.stats.shieldPerRoom;
    this.buildFloorTraps(id);
    if (firstVisit && node.type === 'treasure') this.rollTreasureWeapon(id);
    if (fromDir) {
      const e = entryTile(fromDir);
      this.px = (e.c + 0.5) * TILE; this.py = (e.r + 0.5) * TILE;
    } else {
      this.px = 12.5 * TILE; this.py = 7.5 * TILE;
    }
    if (!this.cleared.has(id)) {
      if (this.spawnRoomEnemies(id) === 0) this.cleared.add(id);
    }
    if (firstVisit && this.mode === 'dungeon') this.spawnLyingItem(id);
    this.doorsLocked = this.enemies.length > 0;
    this.flowTile = { c: -1, r: -1 };
    this.transitions++;
    this.drawRoom();
    this.drawMinimap();
  }

  private markerType(ch: string): string {
    return ch === 'r' ? 'scribe' : ch === 'h' ? 'tome' : 'inkblot';
  }

  /** Per-floor multipliers (all in tuning.scaling). Windups are never scaled, so telegraphs stay equally readable. */
  private floorMult(): { hp: number; dmg: number; spd: number; cd: number } {
    const s = this.tuning.scaling, f = Math.max(0, this.floor - 1);
    return { hp: 1 + s.hpPerFloor * f, dmg: 1 + s.damagePerFloor * f, spd: 1 + s.speedPerFloor * f, cd: Math.max(s.minCooldownMult, 1 - s.cooldownPerFloor * f) };
  }

  private dmgOf(base: number): number {
    return base <= 0 ? 0 : Math.max(1, Math.min(base + 1, Math.round(base * this.floorMult().dmg)));
  }

  private pickSpawn(ch: 'c' | 'r' | 'h' | 'extra', rng: () => number): string {
    const rows = this.tuning.dungeon.spawnTable[ch].filter((r) => r.from <= this.floor);
    const total = rows.reduce((a, r) => a + r.weight, 0);
    let x = rng() * total;
    for (const r of rows) { x -= r.weight; if (x < 0) return r.type; }
    return rows[rows.length - 1].type;
  }

  /** Spawn a room's enemies from its markers (type picked by floor + seed), plus floor-scaled extras in combat rooms. Returns the count. */
  private spawnRoomEnemies(id: number): number {
    const node = this.layout.rooms[id];
    const delay = this.tuning.dungeon.enemySpawnDelayMs;
    const rng = rewardRng(this.seed, this.floor, id, 'spawns');
    const isBoss = node.type === 'exit' && this.floor >= this.runFloors;
    let n = 0;
    for (const m of markers(this.template).filter((k) => 'crh'.includes(k.ch))) {
      const type = m.ch === 'h' && node.type === 'exit' ? (isBoss ? 'boss' : 'guardian') : this.pickSpawn(m.ch as 'c' | 'r' | 'h', rng);
      if (isBoss && m.ch !== 'h') continue; // the final guardian fights alone
      this.spawnEnemy(type, (m.c + 0.5) * TILE, (m.r + 0.5) * TILE, delay);
      n++;
    }
    if (node.type === 'combat') {
      const sc = this.tuning.scaling;
      let extra = Math.floor(sc.extraEnemiesPerFloor * (this.floor - 1) + rng());
      extra = Math.min(extra, Math.max(0, sc.maxEnemies - n));
      for (let tries = 0; extra > 0 && tries < 60; tries++) {
        const c = 1 + Math.floor(rng() * (COLS - 2)), r = 1 + Math.floor(rng() * (ROWS - 2));
        if (this.grid[r][c] !== FLOOR || this.floorTraps.some((tr) => tr.c === c && tr.r === r)) continue;
        const x = (c + 0.5) * TILE, y = (r + 0.5) * TILE;
        if (Math.hypot(x - this.px, y - this.py) < sc.minExtraDistancePx) continue;
        if (this.enemies.some((e) => Math.hypot(e.x - x, e.y - y) < 44)) continue;
        this.spawnEnemy(this.pickSpawn('extra', rng), x, y, delay);
        extra--; n++;
      }
    }
    return n;
  }

  private buildGrid(t: Template, doors: Record<Dir, number>): number[][] {
    const g: number[][] = t.rows.map((row) => [...row].map((ch): number => (ch === "#" ? WALL : FLOOR)));
    for (const d of DIRS) if (doors[d] >= 0) for (const c of doorCells(d)) g[c.r][c.c] = DOOR;
    return g;
  }

  private findMarker(ch: string): { x: number; y: number } | null {
    const m = markers(this.template).find((k) => k.ch === ch);
    return m ? { x: (m.c + 0.5) * TILE, y: (m.r + 0.5) * TILE } : null;
  }

  // ------------------------------------------------------------------ enemies

  private spawnEnemy(type: string, x: number, y: number, delay: number): void {
    const def = this.tuning.enemyTypes[type] ?? this.tuning.enemyTypes.inkblot;
    const color = Phaser.Display.Color.HexStringToColor(def.color).color;
    const rect = this.add.rectangle(x, y, def.size, def.size, color).setStrokeStyle(2, 0x2a0d0a).setDepth(5);
    const m = this.floorMult();
    const hp = Math.max(1, Math.round(def.hp * m.hp));
    rect.setStrokeStyle(def.behavior === 'guardian' ? 4 : 2, def.behavior === 'guardian' ? 0xf4d35e : 0x2a0d0a);
    this.enemies.push({
      id: this.nextEnemyId++, type, def, x, y, vx: 0, vy: 0, hp,
      backoffLeft: 0, stunLeft: 0, flashLeft: 0, spawnLeft: delay, fireCd: (def.fireCooldownMs ?? 0) * 0.6, windupLeft: 0, rect,
      fx: new StatusSet(), lx: x, ly: y,
      st: 'move', stT: 0, dx: 1, dy: 0, tx: x, ty: y, pat: 0, combo: 0, phase2: false,
      maxHp: hp, dmg: this.dmgOf(def.contactDamage), spd: m.spd, cdm: m.cd, tele: null, sq: new Squash(),
    });
  }

  private clearEnemies(): void {
    this.enemies.forEach((e) => e.rect.destroy());
    this.enemies = [];
    this.bossDrain.clear();
    for (const p of this.pops) { p.t.setVisible(false); this.popPool.push(p.t); }
    this.pops = [];
    this.bolts.forEach((b) => b.obj.destroy());
    this.bolts = [];
    this.playerBolts.forEach((b) => b.obj.destroy());
    this.playerBolts = [];
    this.traps = [];
    this.puddles = []; this.lobs = []; this.booms = []; this.whirl = null; this.delayed = []; this.slashFx = []; this.arrows = [];
  }

  /** Raw damage + knockback + stun. kb/stun default to the current swing. Handles kills. */
  private damageEnemy(e: Enemy, dmg: number, nx: number, ny: number, kb?: number, stun?: number): void {
    const style = this.popNext ?? 'hit', tag = this.popTag;
    this.popNext = null; this.popTag = '';
    if (!this.enemies.includes(e)) return;
    const sw = this.curSwing;
    e.hp -= dmg;
    e.flashLeft = 90;
    if (dmg < 999) {
      this.popDamage(e.id, e.x, e.y - e.def.size / 2 - 6, dmg, style, style === 'dot' ? this.popColor : '', tag);
      e.sq.kick(-this.tuning.feel.squash.hitSquash * (style === 'dot' ? 0.25 : Math.min(1.4, 0.55 + dmg * 0.25)));
      if (e.def.behavior === 'guardian') this.bossDrain.get(e.id)?.hit(this.tuning.feel.boss);
    }
    let st = stun ?? sw.enemyStunMs;
    let k = kb ?? sw.knockbackSpeed;
    if (e.def.armor) { st = 0; k *= 0.2; }          // guardians don't flinch
    if (e.def.behavior === 'turret') k = 0;
    if (st > 0) { e.stunLeft = Math.max(e.stunLeft, st); e.windupLeft = 0; if (e.st !== 'move') this.setSt(e, 'move'); e.tele = null; } // a hit interrupts a wind-up
    if (k > 0) { e.vx = nx * k; e.vy = ny * k; }
    if (e.hp <= 1e-6) {
      e.rect.destroy();
      this.enemies = this.enemies.filter((q) => q !== e);
      this.onEnemyKilled(e);
      if (this.enemies.length === 0 && this.mode === 'dungeon') this.onRoomCleared();
    }
  }

  /** A weapon hit (melee swing or ink bolt): card multipliers, crit, statuses, then damage. */
  private hitEnemy(e: Enemy, base: number, nx: number, ny: number, sw: SwingStats): void {
    const s = this.stats;
    let dmg = base * s.dmgMult * this.weakMult();
    const crit = this.swingCrit || (s.crit > 0 && Math.random() < s.crit);
    if (crit) dmg *= s.critMult;
    if (e.fx.has('slow')) dmg *= s.soakDmgMult;
    if (s.burnDps > 0) this.applyBurn(e, s.burnDps, s.burnMs);
    if (s.soakSlow > 0) this.applyEnemyStatus(e, 'slow', s.soakMs, s.soakSlow);
    if (s.venomStacks > 0) this.applyEnemyStatus(e, 'poison', undefined, undefined, s.venomStacks);
    if (sw.fx && (sw.fx.chance ?? 1) >= Math.random()) this.applyEnemyStatus(e, sw.fx.status, sw.fx.ms, sw.fx.power);
    const ex = e.x, ey = e.y;
    this.popNext = crit || this.popNext === 'big' ? 'big' : 'hit';
    if (crit) this.popTag = '暴擊';
    this.damageEnemy(e, dmg, nx, ny, sw.knockbackSpeed, sw.enemyStunMs);
    if (crit && !this.tuning.feel.damageNumbers.enabled) this.floatText(ex, ey - 22, '暴擊', '#ffd34a');
  }

  private applyBurn(e: Enemy, dps: number, ms: number): void {
    this.applyEnemyStatus(e, 'burn', ms, dps);
  }

  /** Put a status on an enemy (cards, weapons, traps). Armoured enemies (guardians, boss) shrug off stun. */
  private applyEnemyStatus(e: Enemy, id: StatusId, ms?: number, power?: number, stacks = 1): void {
    if (!this.enemies.includes(e)) return;
    const T = this.tuning.status.enemy;
    const fresh = !e.fx.has(id);
    if (id === 'burn') e.fx.apply('burn', ms ?? 2500, { power: power ?? 1, tickMs: this.tuning.cards.burnTickMs });
    else if (id === 'poison') e.fx.apply('poison', ms ?? T.poison.durationMs, { power: power ?? T.poison.dps, stacks, maxStacks: T.poison.maxStacks, tickMs: T.poison.tickMs });
    else if (id === 'slow') e.fx.apply('slow', ms ?? 1500, { power: power ?? T.slow.power });
    else if (id === 'bleed') { if (fresh) { e.lx = e.x; e.ly = e.y; } e.fx.apply('bleed', ms ?? 3000, { power: 1 }); }
    else if (id === 'stun') {
      if (e.def.armor) return;
      const d = ms ?? 500;
      e.stunLeft = Math.max(e.stunLeft, d); e.windupLeft = 0; if (e.st !== 'move') this.setSt(e, 'move'); e.tele = null;
      e.fx.apply('stun', d);
    } else return;
    if (fresh) this.enemyStatusApplied++;
  }

  /** Damage multiplier from the player's own 虛弱 status. */
  private weakMult(): number { return this.pst.has('weaken') ? this.tuning.status.player.weaken.dmgMult : 1; }

  /** Per-frame status work for one enemy: bleed (distance moved), then the timers with burn / poison ticks. False if it died. */
  private tickEnemyStatus(e: Enemy, dtMs: number): boolean {
    if (e.fx.list.length === 0) { e.lx = e.x; e.ly = e.y; return true; }
    const T = this.tuning.status.enemy;
    const bl = e.fx.get('bleed');
    if (bl) {
      bl.acc += Math.hypot(e.x - e.lx, e.y - e.ly) * T.bleed.dmgPerPx;
      if (bl.acc >= 0.2) { const d = bl.acc; bl.acc = 0; this.popNext = 'dot'; this.popColor = statusDef('bleed').css; this.damageEnemy(e, d, 0, 0, 0, 0); if (!this.enemies.includes(e)) return false; }
    }
    e.lx = e.x; e.ly = e.y;
    const bt = this.tuning.cards.burnTickMs;
    e.fx.update(dtMs, (s) => (s.id === 'burn' ? bt : s.id === 'poison' ? T.poison.tickMs : 0), (s) => {
      if (s.id === 'burn') {
        const wet = e.fx.has('slow') && this.stats.synergies.includes('wet_ink') ? 1.5 : 1;
        this.popNext = 'dot'; this.popColor = statusDef('burn').css;
        this.damageEnemy(e, s.power * (bt / 1000) * this.stats.burnMult * wet, 0, 0, 0, 0);
      } else if (s.id === 'poison') {
        this.popNext = 'dot'; this.popColor = statusDef('poison').css;
        this.damageEnemy(e, s.power * s.stacks * (T.poison.tickMs / 1000), 0, 0, 0, 0);
      }
    });
    return this.enemies.includes(e);
  }

  private onEnemyKilled(e: Enemy): void {
    const s = this.stats;
    this.lastKill = { x: e.x, y: e.y };
    this.kills++;
    this.gold += this.tuning.cards.goldPerKill + s.goldBonus;
    if (s.healEvery > 0) {
      this.killsTowardHeal++;
      if (this.killsTowardHeal >= s.healEvery) {
        this.killsTowardHeal = 0;
        if (!this.dead && this.hp < this.maxHp()) { this.hp++; this.floatText(this.px, this.py - 24, '+1', '#7fff8a'); }
      }
    }
    // 焚書之火: burning enemies pass the fire on
    if (e.fx.has('burn') && s.burnSpread > 0) {
      const dps = Math.max(e.fx.get('burn')?.power ?? 1, 1);
      for (const o of this.enemies) if (Math.hypot(o.x - e.x, o.y - e.y) < s.burnSpread) this.applyBurn(o, dps, Math.max(s.burnMs, 1500));
    }
    // a few enemies drop a consumable
    if (this.mode === 'dungeon' && e.def.behavior !== 'guardian') {
      this.roomKills++;
      const it = this.tuning.items, r = rewardRng(this.seed, this.floor, this.roomId, `edrop:${this.roomKills}`);
      if (r() < it.enemyDropChance) this.spawnItemDrop(rollItemId(r, it.types, this.floor), e.x, e.y);
    }
    // 連鎖引用: ink burst
    if (s.chainDmg > 0) {
      this.fxBurst(e.x, e.y, s.chainRadius, 0x6b4ad8);
      for (const o of [...this.enemies]) {
        const d = Math.hypot(o.x - e.x, o.y - e.y);
        if (d < s.chainRadius + o.def.size / 2) this.damageEnemy(o, s.chainDmg * s.dmgMult, (o.x - e.x) / (d || 1), (o.y - e.y) / (d || 1), 120, 80);
      }
    }
  }

  private onRoomCleared(): void {
    if (this.cleared.has(this.roomId)) return;
    this.cleared.add(this.roomId);
    const type = this.layout.rooms[this.roomId].type;
    if (type === 'combat') {
      const c = this.tuning.cards;
      const id = rollDrop(this.seed, this.floor, this.roomId, Math.min(1, c.combatDropChance + this.stats.dropBonus), c.dropWeights);
      if (id) {
        const p = this.nearestFloor(this.lastKill.x, this.lastKill.y);
        this.drops.push({ roomId: this.roomId, x: p.x, y: p.y, cardId: id });
      }
    }
    if (this.mode === 'dungeon' && (type === 'combat' || (type === 'exit' && this.floor < this.runFloors))) {
      const it = this.tuning.items, r = rewardRng(this.seed, this.floor, this.roomId, 'itemdrop');
      if (r() < (type === 'combat' ? it.clearDropChance : it.guardianDropChance)) this.spawnItemDrop(rollItemId(r, it.types, this.floor), this.lastKill.x + 30, this.lastKill.y);
    }
    this.doorsLocked = false;
    this.bolts.forEach((b) => b.obj.destroy());
    this.bolts = [];
    this.showBanner(type === 'exit' ? '樓梯打開了' : '房間已清除');
    this.drawRoom();
    this.drawMinimap();
    if (type === 'exit') {
      if (this.floor >= this.runFloors) { this.victory(); return; }
      const heal = this.tuning.run.healOnFloorClear;
      if (heal > 0 && this.hp < this.maxHp()) { this.hp = Math.min(this.maxHp(), this.hp + heal); this.floatText(this.px, this.py - 24, `+${heal} 生命`, '#7fff8a'); }
      this.openChoice('guardian', rollOffer(this.seed, this.floor, this.roomId, 'guardian', this.tuning.cards.guardianWeights));
    }
  }

  private victory(): void {
    this.won = true;
    this.mouseDown = false; this.rightDown = false; this.attackBuffer = 0; this.sec.state = 'none';
    this.bolts.forEach((b) => b.obj.destroy()); this.bolts = [];
    const sec = Math.floor(this.runMs / 1000);
    const cards = [...this.owned.values()].reduce((a, n) => a + n, 0);
    this.victoryText.setText(`通關 ${this.runFloors} 層    用時 ${Math.floor(sec / 60)} 分 ${sec % 60} 秒\n擊倒 ${this.kills} 個敵人    書頁 ${this.pages}    墨錠 ${this.gold}\n書頁卡 ${cards} 張    武器：${this.weaponName(this.weaponId)}    受傷 ${this.hitsTaken} 次`);
    this.showBanner('通關！');
  }

  // ------------------------------------------------------------------ collision helpers

  private solidAt(x: number, y: number): boolean {
    return this.solidTile(Math.floor(x / TILE), Math.floor(y / TILE));
  }

  private solidTile(c: number, r: number): boolean {
    if (c < 0 || r < 0 || c >= COLS || r >= ROWS) return true;
    const v = this.grid[r][c];
    return v === WALL || (v === DOOR && this.doorsLocked);
  }

  private boxHitsWall(cx: number, cy: number, half: number): boolean {
    const e = 0.001;
    return (
      this.solidAt(cx - half, cy - half) || this.solidAt(cx + half - e, cy - half) ||
      this.solidAt(cx - half, cy + half - e) || this.solidAt(cx + half - e, cy + half - e)
    );
  }

  /** Axis-separated move with wall collision, in small steps so fast dodges can't tunnel. */
  private moveWithCollision(dx: number, dy: number, size: number, p: { x: number; y: number }): { x: number; y: number; hitX: boolean; hitY: boolean } {
    const half = size / 2;
    let hitX = false, hitY = false;
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 4));
    const sx = dx / steps, sy = dy / steps;
    for (let i = 0; i < steps; i++) {
      if (!this.boxHitsWall(p.x + sx, p.y, half)) p.x += sx; else hitX = true;
      if (!this.boxHitsWall(p.x, p.y + sy, half)) p.y += sy; else hitY = true;
    }
    return { x: p.x, y: p.y, hitX, hitY };
  }

  private movePlayer(dx: number, dy: number): void {
    const r = this.moveWithCollision(dx, dy, this.tuning.player.size, { x: this.px, y: this.py });
    this.px = r.x; this.py = r.y;
    if (r.hitX) this.vx = 0;
    if (r.hitY) this.vy = 0;
  }

  private moveEnemy(e: Enemy, dx: number, dy: number): void {
    const r = this.moveWithCollision(dx, dy, e.def.size, { x: e.x, y: e.y });
    e.x = r.x; e.y = r.y;
    if (r.hitX) e.vx = 0;
    if (r.hitY) e.vy = 0;
  }

  /** True if a box of `half` can slide in a straight line from a to b without touching a wall. */
  private clearLine(ax: number, ay: number, bx: number, by: number, half: number): boolean {
    const d = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(1, Math.ceil(d / 6));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      if (this.boxHitsWall(ax + (bx - ax) * t, ay + (by - ay) * t, half)) return false;
    }
    return true;
  }

  private awayFromPlayer(e: Enemy): { x: number; y: number } {
    const dx = e.x - this.px, dy = e.y - this.py;
    const d = Math.hypot(dx, dy);
    return d > 0.5 ? { x: dx / d, y: dy / d } : { x: -this.facing.x, y: -this.facing.y };
  }

  /** Push the enemy out to separationPx from the player, trying other directions if a wall blocks. */
  private separateEnemy(e: Enemy): void {
    const sep = this.tuning.enemy.separationPx;
    if (Math.hypot(e.x - this.px, e.y - this.py) >= sep) return;
    const n = this.awayFromPlayer(e);
    const base = Math.atan2(n.y, n.x);
    for (const off of [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2, (3 * Math.PI) / 4, (-3 * Math.PI) / 4, Math.PI]) {
      const a = base + off;
      const cx = this.px + Math.cos(a) * sep, cy = this.py + Math.sin(a) * sep;
      if (!this.boxHitsWall(cx, cy, e.def.size / 2)) { e.x = cx; e.y = cy; return; }
    }
  }

  // ------------------------------------------------------------------ player state helpers

  private inputDir(): { x: number; y: number } {
    if (this.botOn) return { ...this.botDir };
    const k = this.keys;
    let x = 0, y = 0;
    if (k.a.isDown || k.left.isDown) x -= 1;
    if (k.d.isDown || k.right.isDown) x += 1;
    if (k.w.isDown || k.up.isDown) y -= 1;
    if (k.s.isDown || k.down.isDown) y += 1;
    const len = Math.hypot(x, y);
    return len > 0 ? { x: x / len, y: y / len } : { x: 0, y: 0 };
  }

  private isInvulnerable(): boolean {
    return this.hitInvulnLeft > 0 || this.inIFrameWindow();
  }

  private inIFrameWindow(): boolean {
    const d = this.tuning.dodge;
    return this.dodgeT >= 0 && this.dodgeT >= d.iFrameStartMs && this.dodgeT < Math.min(d.durationMs, d.iFrameEndMs + this.stats.iframeBonusMs);
  }

  /** Apply a hit to the player from a source point. Returns true if it landed. */
  private hurtPlayer(srcX: number, srcY: number, dmg: number, enemy: Enemy | null, fx?: { status: StatusId; ms?: number }): boolean {
    this.lastHitBlocked = false;
    if (this.isInvulnerable() || this.hp <= 0 || this.dead) return false;
    const t = this.tuning;
    if (this.shield > 0) {
      // 書衣護盾: block this hit completely
      this.shield--;
      this.lastHitBlocked = true;
      this.hitInvulnLeft = t.hit.invulnMs;
      this.fxBurst(this.px, this.py, 26, 0x7fe8ff);
      this.floatText(this.px, this.py - 26, '護盾', '#7fe8ff');
      if (enemy) {
        const dx = enemy.x - this.px, dy = enemy.y - this.py, d = Math.hypot(dx, dy) || 1;
        enemy.vx = (dx / d) * t.enemy.knockbackSpeed; enemy.vy = (dy / d) * t.enemy.knockbackSpeed;
        enemy.backoffLeft = t.enemy.backoffMs;
        this.separateEnemy(enemy);
      }
      return true;
    }
    this.hp = Math.max(0, this.hp - dmg);
    this.damageTaken += dmg; this.hitsTaken++;
    this.popDamage(-1, this.px, this.py - 18, dmg, 'player', '');
    this.psq.kick(-this.tuning.feel.squash.hitSquash);
    if (this.godMode) this.hp = this.maxHp();
    this.hitInvulnLeft = t.hit.invulnMs;
    this.stunLeft = t.hit.stunMs;
    if (this.dodgeT >= 0) { this.dodgeT = -1; if (this.cooldownLeft <= 0) this.cooldownLeft = t.dodge.cooldownMs; } // hit in recovery cancels the roll
    const dx = this.px - srcX, dy = this.py - srcY;
    const d = Math.hypot(dx, dy);
    const n = d > 0.5 ? { x: dx / d, y: dy / d } : { x: -this.facing.x, y: -this.facing.y };
    this.vx = n.x * t.hit.knockbackSpeed; this.vy = n.y * t.hit.knockbackSpeed;
    if (enemy) {
      if (!enemy.def.armor && enemy.def.behavior !== 'turret') {
        enemy.vx = -n.x * t.enemy.knockbackSpeed; enemy.vy = -n.y * t.enemy.knockbackSpeed;
        enemy.backoffLeft = t.enemy.backoffMs;
      }
      if (enemy.st === 'act') this.setSt(enemy, 'rec');   // a dash that connected ends in recovery
    }
    this.state = 'hurt';
    if (this.hp <= 0) this.die(enemy);
    else {
      if (enemy && !enemy.def.armor) this.separateEnemy(enemy);
      if (fx) this.inflictPlayer(fx.status, fx.ms);   // a status only ever comes from a hit that actually landed (not rolled through, not shield-blocked)
    }
    return true;
  }

  // ------------------------------------------------------------------ statuses on the player (異常狀態)

  private slowMult(): number { return this.pst.has('slow') ? this.tuning.status.player.slow.speedMult : 1; }

  /** Inflict a status on the player. Honors the 淨化墨水 ward, stun immunity and the 防蠹書套 resist. Returns true if it took hold. */
  private inflictPlayer(id: StatusId, ms?: number): boolean {
    if (this.dead || this.won) return false;
    const T = this.tuning.status.player;
    if (this.ward > 0) {
      if (this.wardMsgCd <= 0) { this.wardMsgCd = 700; this.floatText(this.px, this.py - 32, '抵抗', '#bfe8ff'); }
      return false;
    }
    if (id === 'stun' && this.stunImmune > 0) return false;
    const base: Record<StatusId, number> = { burn: T.burn.durationMs, poison: T.poison.durationMs, slow: T.slow.durationMs, stun: T.stun.durationMs, bleed: T.bleed.durationMs, weaken: T.weaken.durationMs, fatigue: T.fatigue.durationMs };
    const keep = 1 - this.stats.statusResist;
    const dur = Math.max(200, (ms ?? base[id]) * keep);
    const before = this.pst.get(id)?.stacks ?? 0;
    const r = this.pst.apply(id, dur, {
      tickMs: id === 'burn' ? T.burn.tickMs : id === 'poison' ? T.poison.tickMs : undefined,
      maxStacks: id === 'poison' ? T.poison.maxStacks : 1, power: id === 'slow' ? T.slow.speedMult : 0,
    });
    let fresh = r.fresh;
    if (id === 'poison' && !r.fresh && before < T.poison.maxStacks) {   // each extra stack adds a tick's worth of time
      r.entry.left += T.poison.stackAddMs * keep; r.entry.total = Math.max(r.entry.total, r.entry.left); fresh = true;
    }
    if (id === 'stun') {
      this.stunLeft = Math.max(this.stunLeft, dur);
      this.stunImmune = dur + T.stun.immuneMs;
      this.attackActive = 0; this.attackBuffer = 0; this.dodgeBuffer = 0;
    }
    if (id === 'bleed' && r.fresh) this.bleedLast = { x: this.px, y: this.py };
    if (fresh) {
      const d = statusDef(id);
      this.statusApplied++;
      this.floatText(this.px, this.py - 32, d.name + (id === 'poison' ? ` ×${r.entry.stacks}` : ''), d.css);
      this.fxBurst(this.px, this.py, 16, d.color);
      this.beep(id === 'stun' ? 330 : id === 'burn' ? 260 : 210, 120, 'sawtooth', 0.04, 140);
    }
    return true;
  }

  /** Damage over time: never lethal (leaves 1 HP) unless tuning.status.player.dotLethal. */
  private dotHurt(n: number): void {
    if (this.dead || n <= 0) return;
    const before = this.hp;
    this.hp = this.tuning.status.player.dotLethal ? Math.max(0, this.hp - n) : Math.max(1, this.hp - n);
    const lost = before - this.hp;
    if (lost > 0) {
      this.damageTaken += lost; this.statusDamage += lost; this.dotFlash = 200;
      this.popDamage(-1, this.px + 10, this.py - 20, lost, 'player', '#ff6a5a');
      this.beep(120, 90, 'square', 0.035, 90);
    }
    if (this.godMode) this.hp = this.maxHp();
    if (this.hp <= 0) this.die(null);
  }

  private updatePlayerStatus(dtMs: number): void {
    this.ward = Math.max(0, this.ward - dtMs);
    this.stunImmune = Math.max(0, this.stunImmune - dtMs);
    this.dotFlash = Math.max(0, this.dotFlash - dtMs);
    this.wardMsgCd = Math.max(0, this.wardMsgCd - dtMs);
    if (this.pst.list.length === 0) { this.bleedLast = { x: this.px, y: this.py }; return; }
    const T = this.tuning.status.player;
    const bl = this.pst.get('bleed');
    if (bl) {
      bl.acc += Math.hypot(this.px - this.bleedLast.x, this.py - this.bleedLast.y) / T.bleed.pxPerDmg;
      if (bl.acc >= 1) { bl.acc -= 1; this.dotHurt(1); }
    }
    this.bleedLast = { x: this.px, y: this.py };
    this.pst.update(dtMs, (e) => (e.id === 'burn' ? T.burn.tickMs : e.id === 'poison' ? T.poison.tickMs : 0), (e) => {
      this.dotHurt(e.id === 'burn' ? T.burn.dmg : T.poison.dmg);
    });
  }

  /** 解毒書籤 (dot: burn / poison / bleed) and 淨化墨水 (all of them + a short ward against new statuses). */
  private cleansePlayer(mode: 'dot' | 'all'): number {
    const ids: StatusId[] = mode === 'all' ? STATUS_DEFS.map((s) => s.id) : ['burn', 'poison', 'bleed'];
    const gone = this.pst.clear(ids);
    if (gone.includes('stun')) this.stunLeft = 0;
    if (mode === 'all') this.ward = this.tuning.status.player.wardMs;
    return gone.length;
  }

  private die(killer: Enemy | null): void {
    this.dead = true;
    this.state = 'dead';
    this.dodgeT = -1;
    this.dodgeBuffer = 0;
    this.attackBuffer = 0;
    this.attackActive = 0;
    this.stunLeft = 0;
    this.vx = this.vy = 0;
    for (const e of this.enemies) { e.vx = e.vy = 0; e.backoffLeft = 0; e.windupLeft = 0; }
    if (killer) this.separateEnemy(killer);
    this.bolts.forEach((b) => b.obj.destroy());
    this.bolts = [];
  }

  // ------------------------------------------------------------------ main loop

  update(_time: number, deltaMs: number): void {
    const dtMs = Math.min(deltaMs, 50);
    const dt = dtMs / 1000;
    const t = this.tuning;
    this.frameCount++;

    // victory screen: the world freezes
    if (this.won) {
      this.renderUi(); this.render(); this.publish(false);
      return;
    }

    // card choice / TAB / codex panels pause the whole simulation
    if (this.isPaused()) {
      this.renderUi();
      this.render();
      this.publish(false);
      return;
    }

    if (this.cooldownLeft > 0) {
      this.cooldownLeft = Math.max(0, this.cooldownLeft - dtMs);
      if (this.cooldownLeft <= 0) this.dodgeCharges = Math.min(this.stats.dodgeCharges, this.dodgeCharges + 1);
    }
    if (this.dodgeCharges < this.stats.dodgeCharges && this.cooldownLeft <= 0 && this.dodgeT < 0) this.cooldownLeft = t.dodge.cooldownMs;
    this.hitInvulnLeft = Math.max(0, this.hitInvulnLeft - dtMs);
    this.stunLeft = Math.max(0, this.stunLeft - dtMs);
    this.attackCd = Math.max(0, this.attackCd - dtMs);
    this.secCd = Math.max(0, this.secCd - dtMs);
    this.secBuffer = Math.max(0, this.secBuffer - dtMs);
    this.bannerLeft = Math.max(0, this.bannerLeft - dtMs);
    this.useCd = Math.max(0, this.useCd - dtMs);
    this.denyCd = Math.max(0, this.denyCd - dtMs);
    this.staminaFlash = Math.max(0, this.staminaFlash - dtMs);
    this.fullMsgCd = Math.max(0, this.fullMsgCd - dtMs);
    for (const f of this.hotFlash) f.ms = Math.max(0, f.ms - dtMs);

    // hit-stop: briefly freeze the simulation after a melee hit so it feels punchy
    if (this.hitStopLeft > 0 && !this.dead) {
      this.hitStopLeft = Math.max(0, this.hitStopLeft - deltaMs);
      this.attackSwing = Math.max(0, this.attackSwing - deltaMs * 0.35); // swing lingers during the freeze
      this.renderUi();
      this.render();
      this.publish(false);
      return;
    }
    this.simSteps++;
    if (!this.dead) this.runMs += dtMs;

    if (this.dead) {
      this.state = 'dead';
      this.dodgeBuffer = 0;
      this.attackBuffer = 0;
      this.render();
      this.publish(false);
      return;
    }

    if (this.botOn) this.botControl(dtMs);
    const dir = this.inputDir();
    if (dir.x !== 0 || dir.y !== 0) this.facing = dir;

    this.updateAim();

    // ---- dodge start (movement direction; if standing still, toward the cursor)
    if (this.dodgeBuffer > 0 && this.dodgeT < 0 && this.dodgeCharges > 0 && this.stunLeft <= 0 && this.hp > 0 && this.spend(t.stamina.costs.dodge)) {
      this.dodgeT = 0;
      this.dodgeCharges--;
      this.dodgeDir = dir.x !== 0 || dir.y !== 0 ? dir : (this.mouseSeen ? { ...this.aim } : this.facing);
      this.state = 'dodge';
      this.dodgeBuffer = 0;
      this.attackActive = 0;
      if (this.sec.state === 'charge') this.refund(this.secPaid); // a cancelled slam charge gives its stamina back
      if (this.tuning.status.player.burn.douseOnDodge && this.pst.remove('burn')) { this.floatText(this.px, this.py - 30, '撲滅', '#9fe8ff'); this.beep(500, 80, 'triangle', 0.03, 300); } // roll to put the fire out
      this.sec.state = 'none'; // dodging cancels a charge / thrust
      const s = this.stats;
      if (s.trapDmg > 0) this.traps.push({ x: this.px, y: this.py, r: s.trapRadius, left: s.trapMs, total: s.trapMs, tick: 0 }); // 墨水陷阱
      if (s.critAfterDodge) this.critReady = true; // 時停書籤
    }
    this.dodgeBuffer = Math.max(0, this.dodgeBuffer - dtMs);

    // ---- attack start: left mouse (auto-repeat while held) or J / Z, aimed at the cursor
    this.sinceSwing += dtMs;
    const heldRepeat = this.mouseDown && t.attack.holdRepeat;
    this.updateSecondary(dtMs);
    if ((this.attackBuffer > 0 || heldRepeat) && this.dodgeT < 0 && this.stunLeft <= 0 && this.attackCd <= 0 && this.sec.state === 'none') this.startAttack();
    this.attackBuffer = Math.max(0, this.attackBuffer - dtMs);
    this.attackSwing = Math.max(0, this.attackSwing - dtMs);

    // ---- movement (M0)
    const walking = this.dodgeT < 0 && this.sec.state !== 'thrust' && this.stunLeft <= 0 && (dir.x !== 0 || dir.y !== 0);
    if (this.dodgeT >= 0) {
      const speed = t.dodge.distance / (t.dodge.durationMs / 1000);
      this.vx = this.dodgeDir.x * speed; this.vy = this.dodgeDir.y * speed;
      const step = Math.min(dtMs, t.dodge.durationMs - this.dodgeT);
      this.movePlayer(this.vx * step / 1000, this.vy * step / 1000);
      this.dodgeT += dtMs;
      if (this.dodgeT >= t.dodge.durationMs) {
        this.dodgeT = -1;
        if (this.cooldownLeft <= 0) this.cooldownLeft = t.dodge.cooldownMs;
        this.vx *= 0.2; this.vy *= 0.2;
        this.state = 'idle';
      }
    } else if (this.sec.state === 'thrust') {
      // 突刺: a fast straight lunge, hitting everything on the line
      const sd = this.secDef();
      const speed = (sd.dashPx ?? 96) / ((sd.durationMs ?? 150) / 1000);
      const step = Math.min(dtMs, (sd.durationMs ?? 150) - this.sec.t);
      this.vx = this.sec.dx * speed; this.vy = this.sec.dy * speed;
      this.movePlayer(this.vx * step / 1000, this.vy * step / 1000);
      this.sec.t += dtMs;
      this.thrustHits();
      if (this.sec.t >= (sd.durationMs ?? 150)) { this.sec.state = 'none'; this.vx *= 0.2; this.vy *= 0.2; }
    } else if (this.stunLeft > 0) {
      this.state = 'hurt';
      this.applyFriction(t.player.friction * dt);
      this.movePlayer(this.vx * dt, this.vy * dt);
    } else {
      if (dir.x !== 0 || dir.y !== 0) {
        const slow = this.sec.state === 'charge' ? (this.secDef().moveMult ?? 0.4) : 1;
        const maxSp = t.player.maxSpeed * this.stats.moveMult * slow * (this.exhausted ? t.stamina.exhaustedMoveMult : 1) * this.slowMult();
        this.vx += dir.x * t.player.accel * this.stats.moveMult * dt;
        this.vy += dir.y * t.player.accel * this.stats.moveMult * dt;
        const sp = Math.hypot(this.vx, this.vy);
        if (sp > maxSp) { this.vx *= maxSp / sp; this.vy *= maxSp / sp; }
        this.state = 'move';
      } else {
        this.applyFriction(t.player.friction * dt);
        this.state = Math.hypot(this.vx, this.vy) > 1 ? 'move' : 'idle';
      }
      this.movePlayer(this.vx * dt, this.vy * dt);
    }

    this.updateStamina(dtMs, walking, dir.x === 0 && dir.y === 0);
    this.updatePlayerStatus(dtMs);

    // ---- attack hit window: sector in front of the player (rangePx, arcDeg) centred on the aim direction
    if (this.attackActive > 0) {
      const sw = this.curSwing;
      const half = Phaser.Math.DegToRad(sw.arcDeg / 2);
      const range = sw.rangePx * this.stats.rangeMult;
      const aimA = Math.atan2(this.attackDir.y, this.attackDir.x);
      let landed = false;
      for (const e of [...this.enemies]) {
        if (this.attackHit.has(e.id) || e.spawnLeft > 0) continue;
        const dx = e.x - this.px, dy = e.y - this.py;
        const d = Math.hypot(dx, dy);
        const er = e.def.size / 2;
        if (d > range + er) continue;
        const diff = Math.abs(Phaser.Math.Angle.Wrap(Math.atan2(dy, dx) - aimA));
        const slack = d > er ? Math.asin(Math.min(1, er / d)) : Math.PI; // the enemy's body width counts
        if (diff > half + slack) continue;
        this.attackHit.add(e.id);
        this.attackHits++;
        const sx = e.x, sy = e.y;
        const wd = this.weaponId === 'practice' ? null : this.tuning.weapons[this.weaponId];
        const tip = !!wd?.tipFrac && d > range * wd.tipFrac;     // 書籤鞭: the last stretch of the lash hits harder
        if (tip) { this.popNext = 'big'; this.popTag = '鞭梢'; }
        this.hitEnemy(e, sw.damage * (tip ? (wd?.tipMult ?? 1.5) : 1), this.attackDir.x, this.attackDir.y, sw); // knockback along the aim
        if (tip && !this.tuning.feel.damageNumbers.enabled) this.floatText(sx, sy - 24, '鞭梢', '#ff9ab8');
        if (wd?.pullSpeed) this.pullEnemy(e, wd.pullSpeed, 34);
        this.hitStopLeft = Math.max(this.hitStopLeft, sw.hitStopMs);
        this.spawnHitSpark(sx, sy);
        landed = true;
      }
      if (landed && this.weaponId === 'tome') this.cameras.main.shake(90, this.tuning.weapons.tome.shake ?? 0.005);
      this.attackActive = Math.max(0, this.attackActive - dtMs);
    }

    this.updatePlayerBolts(dt);
    this.updateDelayed(dtMs);
    this.updateLobs(dtMs);
    this.updatePuddles(dtMs);
    this.updateBooms(dt, dtMs);
    this.updateWhirl(dtMs);
    this.updateFloorTraps(dtMs);
    this.updateTraps(dtMs);
    this.updateEnemies(dtMs);
    this.updateFeel(dtMs);
    this.updateBolts(dt);

    // ---- contact damage (AABB overlap)
    for (const e of this.enemies) {
      if (e.spawnLeft > 0) continue;
      const reach = (t.player.size + e.def.size) / 2;
      if (e.dmg > 0 && Math.abs(this.px - e.x) < reach && Math.abs(this.py - e.y) < reach) {
        if (this.hurtPlayer(e.x, e.y, e.dmg, e, this.enemyFx(e, 'contact'))) {
          if (this.stats.thorns > 0 && !this.dead) {
            // 荊棘書籤 (x3 with 荊棘書衣 when the shield blocked it)
            const mult = this.lastHitBlocked && this.stats.synergies.includes('thorn_jacket') ? 3 : 1;
            const n = this.awayFromPlayer(e);
            this.floatText(e.x, e.y - 20, '荊棘', '#9fdc6a');
            this.damageEnemy(e, this.stats.thorns * mult, n.x, n.y, 0, 0);
          }
          break;
        }
      }
    }

    if (!this.dead) this.checkPickups();
    if (!this.dead && this.mode === 'dungeon') this.checkRoomEvents();

    this.renderUi();
    this.render();
    this.publish(false);
  }

  private updateEnemies(dtMs: number): void {
    const dt = dtMs / 1000;
    const t = this.tuning;
    // flow field toward the player's tile (rebuilt when the player changes tile, or periodically)
    const pc = Math.floor(this.px / TILE), pr = Math.floor(this.py / TILE);
    this.flowAge += dtMs;
    if (pc !== this.flowTile.c || pr !== this.flowTile.r || this.flowAge > t.dungeon.pathRepathMs * 4) {
      this.flow.build((c, r) => this.solidTile(c, r), pc, pr);
      this.flowTile = { c: pc, r: pr };
      this.flowAge = 0;
    }

    for (const e of [...this.enemies]) {
      e.flashLeft = Math.max(0, e.flashLeft - dtMs);
      if (e.spawnLeft > 0) { e.spawnLeft = Math.max(0, e.spawnLeft - dtMs); continue; }
      if (!this.tickEnemyStatus(e, dtMs)) continue;   // burn / poison / bleed ticks, timers (and the enemy may have died)
      e.backoffLeft = Math.max(0, e.backoffLeft - dtMs);
      e.stunLeft = Math.max(0, e.stunLeft - dtMs);
      e.fireCd = Math.max(0, e.fireCd - dtMs);

      if (e.backoffLeft > 0 || e.stunLeft > 0) {
        if (e.st !== 'move' && !e.def.armor) this.setSt(e, 'move');
        e.tele = null;
        this.moveEnemy(e, e.vx * dt, e.vy * dt);
        const sp = Math.hypot(e.vx, e.vy);
        const dec = 900 * dt;
        if (sp <= dec) { e.vx = e.vy = 0; } else { e.vx -= (e.vx / sp) * dec; e.vy -= (e.vy / sp) * dec; }
        continue;
      }
      if (!this.enemyChase) continue;

      const dist = Math.hypot(this.px - e.x, this.py - e.y);
      const los = this.clearLine(e.x, e.y, this.px, this.py, e.def.size / 2);
      if (e.def.behavior !== 'chase' && e.def.behavior !== 'ranged') {
        this.updateAi(e, dtMs, dist, los);
      } else if (e.def.behavior === 'ranged') {
        if (e.windupLeft > 0) {
          e.windupLeft -= dtMs;
          const total = e.def.windupMs ?? 300;
          const l = Math.hypot(this.px - e.x, this.py - e.y) || 1;
          e.tele = { kind: 'lines', x: e.x, y: e.y, angles: [Math.atan2(this.py - e.y, this.px - e.x)], len: Math.min(240, l), w: 2, r: 0, k: 1 - e.windupLeft / total, total };
          if (e.windupLeft <= 0) { e.windupLeft = 0; e.tele = null; this.fireBolt(e); }
          continue;
        }
        const pref = e.def.preferredRangePx ?? 160;
        if (los && dist < pref - 40) {
          const n = this.awayFromPlayer(e);
          this.moveEnemy(e, n.x * this.enemySpeed(e) * dt, n.y * this.enemySpeed(e) * dt);
        } else if (!los || dist > pref + 40) {
          this.stepToward(e, los, this.enemySpeed(e) * dt);
        }
        if (los && e.fireCd <= 0 && dist < pref + 140) e.windupLeft = e.def.windupMs ?? 300;

      } else {
        this.stepToward(e, los, this.enemySpeed(e) * dt);
      }
    }

    // keep enemies from stacking on each other
    for (let i = 0; i < this.enemies.length; i++) {
      for (let j = i + 1; j < this.enemies.length; j++) {
        const a = this.enemies[i], b = this.enemies[j];
        if (a.def.speed === 0 || b.def.speed === 0 || a.st === 'act' || b.st === 'act') continue;
        const min = (a.def.size + b.def.size) / 2;
        const dx = b.x - a.x, dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d < min && d > 0.01) {
          const push = (min - d) / 2;
          this.moveEnemy(a, (-dx / d) * push, (-dy / d) * push);
          this.moveEnemy(b, (dx / d) * push, (dy / d) * push);
        }
      }
    }
  }

  /** Move straight at the player when the line is clear, otherwise follow the flow field around walls. */
  private stepToward(e: Enemy, los: boolean, step: number): void {
    let tx = this.px, ty = this.py;
    if (!los) {
      const c = Math.floor(e.x / TILE), r = Math.floor(e.y / TILE);
      const nxt = this.flow.at(c, r) < UNREACHABLE ? this.flow.next((cc, rr) => this.solidTile(cc, rr), c, r) : null;
      if (nxt) {
        tx = (nxt.c + 0.5) * TILE; ty = (nxt.r + 0.5) * TILE;
        // if the enemy is off-centre in its tile, first re-centre on the blocked axis so its box clears corners
        const cx = (c + 0.5) * TILE, cy = (r + 0.5) * TILE;
        if (nxt.c !== c && Math.abs(e.y - cy) > 2 && this.boxHitsWall(e.x + Math.sign(tx - e.x) * 4, e.y, e.def.size / 2)) tx = e.x, ty = cy;
        else if (nxt.r !== r && Math.abs(e.x - cx) > 2 && this.boxHitsWall(e.x, e.y + Math.sign(ty - e.y) * 4, e.def.size / 2)) tx = cx, ty = e.y;
      }
    }
    const dx = tx - e.x, dy = ty - e.y;
    const d = Math.hypot(dx, dy);
    if (d > 1) this.moveEnemy(e, (dx / d) * Math.min(step, d), (dy / d) * Math.min(step, d));
  }

  /** The status an enemy's attack of this kind inflicts on the player, if its floor has been reached. */
  private enemyFx(e: Enemy, kind: 'contact' | 'bolt' | 'blast' | 'slam' | 'ring'): { status: StatusId; ms?: number } | undefined {
    const f = e.def.inflict?.[kind];
    return f && this.floor >= f.fromFloor ? { status: f.status, ms: f.ms } : undefined;
  }

  private fireBolt(e: Enemy): void {
    const d = Math.hypot(this.px - e.x, this.py - e.y) || 1;
    const sp = e.def.boltSpeed ?? 200;
    const r = e.def.boltRadius ?? 5;
    const fx = this.enemyFx(e, 'bolt');
    const stroke = e.def.boltColor ? parseInt(e.def.boltColor.replace('#', ''), 16) : 0xb48cd8;
    const obj = this.add.circle(e.x, e.y, r, 0x1a0f2e).setStrokeStyle(2, stroke).setDepth(8);
    this.bolts.push({ x: e.x, y: e.y, vx: ((this.px - e.x) / d) * sp, vy: ((this.py - e.y) / d) * sp, r, dmg: this.dmgOf(e.def.boltDamage ?? 1), obj, fx });
    e.fireCd = (e.def.fireCooldownMs ?? 1500) * e.cdm;
  }

  private enemyBolt(x: number, y: number, ang: number, speed: number, r: number, dmg: number, stroke = 0xb48cd8, fx?: { status: StatusId; ms?: number }): void {
    const obj = this.add.circle(x, y, r, 0x1a0f2e).setStrokeStyle(2, stroke).setDepth(8);
    this.bolts.push({ x, y, vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed, r, dmg, obj, fx });
  }

  private setSt(e: Enemy, st: Enemy['st']): void {
    e.st = st; e.stT = 0;
    if (st === 'move' || st === 'rec') e.tele = null;
  }

  /** Bosses (guardian / curator) never telegraph for less than feel.boss.minTelegraphMs. */
  private teleMs(e: Enemy, total: number): number {
    return e.def.behavior === 'guardian' ? Math.max(total, this.tuning.feel.boss.minTelegraphMs) : total;
  }

  private teleLines(e: Enemy, angles: number[], len: number, w: number, total: number): void {
    total = this.teleMs(e, total);
    e.tele = { kind: 'lines', x: e.x, y: e.y, angles, len, w, r: 0, k: 0, total };
  }

  private teleCircle(e: Enemy, x: number, y: number, r: number, total: number): void {
    total = this.teleMs(e, total);
    e.tele = { kind: 'circle', x, y, angles: [], len: 0, w: 0, r, k: 0, total };
  }

  /** Straight dash used by chargers and the guardian. Returns true when the dash is over. */
  private dashStep(e: Enemy, dt: number, maxPx: number): boolean {
    const sp = (e.def.dashSpeed ?? 400) * dt;
    const bx = e.x, by = e.y;
    this.moveEnemy(e, e.dx * sp, e.dy * sp);
    const moved = Math.hypot(e.x - bx, e.y - by);
    e.vx = e.vy = 0;
    e.combo += moved; // distance travelled while dashing
    return moved < sp * 0.4 || e.combo >= maxPx;
  }

  /** New enemy behaviours. Every dangerous move: visible red telegraph (>= 600 ms), locked direction, then a recovery window. */
  private updateAi(e: Enemy, dtMs: number, dist: number, los: boolean): void {
    const d = e.def, dt = dtMs / 1000, sp = this.enemySpeed(e);
    e.stT += dtMs;
    if (e.tele) e.tele.k = Math.min(1, e.stT / Math.max(1, e.tele.total));
    const aimAt = () => { const l = Math.hypot(this.px - e.x, this.py - e.y) || 1; e.dx = (this.px - e.x) / l; e.dy = (this.py - e.y) / l; };
    switch (d.behavior) {
      case 'spitter': {
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 650)) {
            const n = d.fan ?? 3, a0 = Math.atan2(e.dy, e.dx), sp2 = Phaser.Math.DegToRad(d.fanDeg ?? 24);
            for (let i = 0; i < n; i++) this.enemyBolt(e.x, e.y, a0 + (i - (n - 1) / 2) * (n > 1 ? sp2 / (n - 1) : 0), d.boltSpeed ?? 165, d.boltRadius ?? 5, this.dmgOf(d.boltDamage ?? 1), 0x5fe0c8, this.enemyFx(e, 'bolt'));
            e.fireCd = (d.fireCooldownMs ?? 2300) * e.cdm;
            this.setSt(e, 'move');
          }
          return;
        }
        const pref = d.preferredRangePx ?? 150;
        if (los && dist < pref - 40) { const n = this.awayFromPlayer(e); this.moveEnemy(e, n.x * sp * dt, n.y * sp * dt); }
        else if (!los || dist > pref + 40) this.stepToward(e, los, sp * dt);
        if (los && e.fireCd <= 0 && dist < pref + 120) {
          aimAt(); this.setSt(e, 'wind');
          const n = d.fan ?? 3, a0 = Math.atan2(e.dy, e.dx), sp2 = Phaser.Math.DegToRad(d.fanDeg ?? 24);
          this.teleLines(e, Array.from({ length: n }, (_, i) => a0 + (i - (n - 1) / 2) * (n > 1 ? sp2 / (n - 1) : 0)), 280, 3, d.windupMs ?? 650);
        }
        return;
      }
      case 'turret': {
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 750)) {
            e.pat++;
            const a0 = Math.atan2(e.dy, e.dx);
            if (e.pat % 3 === 0) for (let i = 0; i < 8; i++) this.enemyBolt(e.x, e.y, a0 + (i * Math.PI) / 4, (d.boltSpeed ?? 235) * 0.65, d.boltRadius ?? 5, this.dmgOf(d.boltDamage ?? 1), 0xe8c070, this.enemyFx(e, 'bolt'));
            else this.enemyBolt(e.x, e.y, a0, d.boltSpeed ?? 235, d.boltRadius ?? 5, this.dmgOf(d.boltDamage ?? 1), 0xe8c070, this.enemyFx(e, 'bolt'));
            e.fireCd = (d.fireCooldownMs ?? 2200) * e.cdm;
            this.setSt(e, 'move');
          }
          return;
        }
        if (los && e.fireCd <= 0) {
          aimAt(); this.setSt(e, 'wind');
          const a0 = Math.atan2(e.dy, e.dx);
          this.teleLines(e, (e.pat + 1) % 3 === 0 ? Array.from({ length: 8 }, (_, i) => a0 + (i * Math.PI) / 4) : [a0], (e.pat + 1) % 3 === 0 ? 120 : 420, 3, d.windupMs ?? 750);
        }
        return;
      }
      case 'charger': {
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 750)) { this.setSt(e, 'act'); e.tele = null; e.combo = 0; }
          return;
        }
        if (e.st === 'act') { if (this.dashStep(e, dt, d.dashMaxPx ?? 300)) { this.setSt(e, 'rec'); } return; }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 1000)) { e.fireCd = (d.fireCooldownMs ?? 1200) * e.cdm; this.setSt(e, 'move'); } return; }
        this.stepToward(e, los, sp * dt);
        if (los && dist < (d.triggerRangePx ?? 250) && dist > 60 && e.fireCd <= 0) {
          aimAt(); this.setSt(e, 'wind'); this.teleLines(e, [Math.atan2(e.dy, e.dx)], d.dashMaxPx ?? 300, d.size, d.windupMs ?? 750);
        }
        return;
      }
      case 'bomber': {
        if (e.st === 'wind') {
          if (e.tele) { e.tele.x = e.x; e.tele.y = e.y; }
          if (e.stT >= (d.fuseMs ?? 800)) {
            const r = d.blastRadiusPx ?? 58;
            this.fxRing(e.x, e.y, 8, r, 260, 0xffa030);
            this.fxBurst(e.x, e.y, r, 0xff7a1a);
            if (Math.hypot(this.px - e.x, this.py - e.y) < r + this.tuning.player.size / 2) this.hurtPlayer(e.x, e.y, this.dmgOf(d.blastDamage ?? 1), null, this.enemyFx(e, 'blast'));
            this.damageEnemy(e, 9999, 0, 0, 0, 0);
          }
          return;
        }
        this.stepToward(e, los, sp * dt);
        if (dist < (d.triggerRangePx ?? 54)) { this.setSt(e, 'wind'); this.teleCircle(e, e.x, e.y, d.blastRadiusPx ?? 58, d.fuseMs ?? 800); }
        return;
      }
      case 'guardian': { this.guardianAi(e, dtMs, dist, los); return; }
      default: return;
    }
  }

  private guardPatterns(e: Enemy): Array<'slam' | 'ring' | 'charge'> {
    if (e.type === 'boss') return ['slam', 'ring', 'charge'];
    if (this.floor <= 1) return ['slam'];
    if (this.floor === 2) return ['slam', 'ring'];
    return ['slam', 'ring', 'charge'];
  }

  private guardianAi(e: Enemy, dtMs: number, dist: number, los: boolean): void {
    const d = e.def, dt = dtMs / 1000, sp = this.enemySpeed(e);
    if (!e.phase2 && d.phase2Hp && e.hp <= e.maxHp * d.phase2Hp) {
      // phase change: cancel whatever was coming, stagger for a beat (free hits), then the faster pattern starts
      e.phase2 = true; this.fxRing(e.x, e.y, 10, 120, 400, 0xff3a5a); this.showBanner('館長發怒了！第二階段');
      this.setSt(e, 'rec'); e.tele = null; e.ty = 0; e.dy = 0; e.combo = 0;
      e.stT = (d.recoverMs ?? 600) - this.tuning.feel.boss.phasePauseMs;
      e.sq.kick(-0.35);
      this.cameras.main.shake(160, 0.005);
    }
    const mult = e.phase2 ? (d.phase2PauseMult ?? 0.6) : 1;
    const startSlam = (windup: number) => {
      // target is locked at the wind-up start: a visible circle you can simply walk out of
      e.tx = this.px; e.ty = this.py;
      this.setSt(e, 'wind'); this.teleCircle(e, e.tx, e.ty, d.slamRadiusPx ?? 66, windup);
    };
    if (e.st === 'wind') {
      const total = e.tele?.total ?? 800;
      if (e.stT < total) return;
      const pat = this.guardPatterns(e)[(e.pat - 1 + 30) % this.guardPatterns(e).length];
      if (pat === 'slam') {
        const r = d.slamRadiusPx ?? 66;
        this.fxRing(e.tx, e.ty, 6, r, 260, 0xff5a3a);
        this.fxBurst(e.tx, e.ty, r, 0xff3a2a);
        this.cameras.main.shake(120, 0.006);
        if (Math.hypot(this.px - e.tx, this.py - e.ty) < r + this.tuning.player.size / 2 - 2) this.hurtPlayer(e.tx, e.ty, this.dmgOf(d.slamDamage ?? 1), null, this.enemyFx(e, 'slam'));
        e.combo = 0;
        if (e.phase2 && e.type === 'boss' && e.dy !== -99) { e.dy = -99; startSlam(Math.max(650, (d.slamWindupMs ?? 900) * 0.75)); return; } // phase 2: a second slam right after
        e.dy = 0; this.setSt(e, 'rec'); return;
      }
      if (pat === 'ring') {
        const n = (d.ringCount ?? 10) + (e.phase2 ? (d.phase2RingExtra ?? 0) : 0);
        const off = (e.pat % 2) * (Math.PI / n);
        for (let i = 0; i < n; i++) this.enemyBolt(e.x, e.y, off + (i * 2 * Math.PI) / n, d.ringBoltSpeed ?? 150, d.boltRadius ?? 5, this.dmgOf(d.boltDamage ?? 1), 0xff7a9a, this.enemyFx(e, 'ring'));
        this.fxRing(e.x, e.y, 10, 60, 240, 0xff7a9a);
        this.setSt(e, 'rec'); return;
      }
      this.setSt(e, 'act'); e.combo = 0; return; // charge
    }
    if (e.st === 'act') { if (this.dashStep(e, dt, d.dashMaxPx ?? 280)) { this.setSt(e, 'rec'); e.ty = -1; } return; } // ty = -1: recovering from a charge (longer)
    if (e.st === 'rec') {
      if (e.stT >= (e.ty === -1 ? (d.chargeRecoverMs ?? 900) : (d.recoverMs ?? 600))) { e.ty = 0; this.setSt(e, 'move'); }
      return;
    }
    // move: chase until the pause is over, then pick the next pattern (fixed order, so it can be learned)
    this.stepToward(e, los, sp * dt);
    if (e.stT >= (d.pauseMs ?? 1400) * e.cdm * mult && (los || dist < 200)) {
      const pats = this.guardPatterns(e);
      const pat = pats[e.pat % pats.length];
      e.pat++;
      const l = Math.hypot(this.px - e.x, this.py - e.y) || 1;
      e.dx = (this.px - e.x) / l; e.dy = (this.py - e.y) / l;
      if (pat === 'slam') startSlam(d.slamWindupMs ?? 900);
      else if (pat === 'ring') {
        this.setSt(e, 'wind');
        const n = (d.ringCount ?? 10) + (e.phase2 ? (d.phase2RingExtra ?? 0) : 0), off = (e.pat % 2) * (Math.PI / n);
        e.tele = { kind: 'lines', x: e.x, y: e.y, angles: Array.from({ length: n }, (_, i) => off + (i * 2 * Math.PI) / n), len: 110, w: 3, r: 0, k: 0, total: this.teleMs(e, d.ringWindupMs ?? 750) };
      } else { this.setSt(e, 'wind'); this.teleLines(e, [Math.atan2(e.dy, e.dx)], d.dashMaxPx ?? 280, d.size, d.windupMs ?? 800); }
    }
  }

  private updateBolts(dt: number): void {
    const half = this.tuning.player.size / 2;
    for (const b of [...this.bolts]) {
      b.x += b.vx * dt; b.y += b.vy * dt;
      let gone = this.solidAt(b.x, b.y);
      if (!gone && Math.abs(b.x - this.px) < half + b.r && Math.abs(b.y - this.py) < half + b.r) {
        if (this.hurtPlayer(b.x - b.vx * 0.05, b.y - b.vy * 0.05, b.dmg, null, b.fx)) gone = true;
      }
      if (gone) { b.obj.destroy(); this.bolts = this.bolts.filter((k) => k !== b); }
    }
  }

  /** Doors, treasure pickup and exit stairs. */
  private checkRoomEvents(): void {
    const node = this.layout.rooms[this.roomId];
    if (!this.doorsLocked) {
      const edge = TILE * 0.6;
      let dir: Dir | null = null;
      if (this.px < edge) dir = 'w';
      else if (this.px > COLS * TILE - edge) dir = 'e';
      else if (this.py < edge) dir = 'n';
      else if (this.py > ROWS * TILE - edge) dir = 's';
      if (dir && node.doors[dir] >= 0) { this.enterRoom(node.doors[dir], OPPOSITE[dir]); return; }
    }
    if (node.type === 'treasure' && !this.collected.has(this.roomId)) {
      const p = this.findMarker('T');
      if (p && Math.hypot(p.x - this.px, p.y - this.py) < 22) {
        this.collected.add(this.roomId);
        this.pages++;
        this.showBanner('書頁 +1');
        this.drawRoom();
        this.drawMinimap();
        const run = this.tuning.run;
        const tonic = this.tonicForce ?? rewardRng(this.seed, this.floor, this.roomId, 'treasure-kind')() < run.treasureTonicChance;
        if (tonic) {
          // some treasure rooms hold a restorative instead of a card
          this.hp = Math.min(this.maxHp(), this.hp + run.tonicHeal);
          this.gold += run.tonicGold;
          this.showBanner(`墨水補劑：生命 +${run.tonicHeal}，墨錠 +${run.tonicGold}`);
          this.floatText(this.px, this.py - 24, `+${run.tonicHeal} 生命`, '#7fff8a');
          return;
        }
        this.openChoice('treasure', rollOffer(this.seed, this.floor, this.roomId, 'treasure', this.tuning.cards.offerWeights));
        return;
      }
    }
    if (node.type === 'exit' && this.cleared.has(this.roomId)) {
      const p = this.findMarker('X');
      if (p && Math.abs(p.x - this.px) < 16 && Math.abs(p.y - this.py) < 16) this.nextFloor();
    }
  }

  // ------------------------------------------------------------------ misc

  private showBanner(text: string): void {
    this.banner.setText(text);
    this.bannerLeft = 1200;
  }


  /** Aim direction: toward the mouse cursor (full 360°) once the mouse has moved; otherwise the last movement direction. */
  private updateAim(): void {
    if (this.mouseSeen && this.cursorWorld) {
      const dx = this.cursorWorld.x - this.px, dy = this.cursorWorld.y - this.py;
      const d = Math.hypot(dx, dy);
      if (d > 4) this.aim = { x: dx / d, y: dy / d };
    } else {
      this.aim = { ...this.facing };
    }
  }

  private startAttack(): boolean {
    this.updateAim();
    const w = this.weaponId === 'practice' ? null : this.tuning.weapons[this.weaponId];
    // 羽毛筆短劍 combo: swings within (cooldown + windowMs) of the last one chain 1 -> 2 -> finisher
    let sw: SwingStats = this.weaponStats(this.weaponId);
    let step = 0;
    if (w?.combo) {
      const chained = this.sinceSwing <= this.curSwing.cooldownMs + w.combo.windowMs;
      step = chained && this.comboStep >= 0 && this.comboStep < w.combo.hits - 1 ? this.comboStep + 1 : 0;
    }
    const finisher = !!w?.combo && step === w.combo.hits - 1;
    const cs = this.tuning.stamina.costs;
    if (w?.kind === 'throw' && this.booms.length >= (w.maxBooks ?? 2)) return false;   // both books are still in the air: the throw simply waits
    const cost = this.weaponId === 'quill' ? (finisher ? cs.quillFinisher : cs.quill) : cs[this.weaponId];
    if (!this.spend(cost)) return false;   // can't afford it: feedback (bar flash + 體力不足), the input is NOT silently eaten
    if (w?.combo) {
      this.comboStep = step;
      if (finisher) sw = { ...w.combo.finisher };
    } else {
      this.comboStep = this.weaponId === 'scissors' ? (this.comboStep === 0 ? 1 : 0) : 0;   // scissors alternate left / right blade
    }
    this.curSwing = sw;
    this.sinceSwing = 0;
    this.swingCrit = this.critReady;
    this.critReady = false;
    this.attackCd = sw.cooldownMs / this.stats.atkSpeedMult;
    this.attackDir = { ...this.aim };
    this.attackHit.clear();
    this.attackBuffer = 0;
    this.swings++;
    if (w?.kind === 'ranged') {
      // 墨水筆: an ink bolt that travels; hits the first enemy it touches
      this.attackActive = 0;
      this.attackSwing = 90;
      this.attackSwingTotal = 90;
      const r = w.boltRadius ?? 5;
      const sp = w.boltSpeed ?? 400;
      const sx = this.px + this.aim.x * 14, sy = this.py + this.aim.y * 14;
      const obj = this.add.circle(sx, sy, r, 0x2b1b55).setStrokeStyle(2, 0x9fe8ff).setDepth(8);
      this.playerBolts.push({ x: sx, y: sy, vx: this.aim.x * sp, vy: this.aim.y * sp, r, dist: 0, maxDist: sw.rangePx, pierce: this.stats.pierce, hit: new Set(), sw, obj });
    } else if (w?.kind === 'lob') {
      // 卷軸法杖: lob an ink ball to the cursor; it lands after flightMs and leaves a puddle
      this.attackActive = 0; this.attackSwing = 110; this.attackSwingTotal = 110;
      this.lobAt(this.lobTarget(w.rangePx), w.flightMs ?? 380, w.impactRadiusPx ?? 34, sw, w.puddle, false);
    } else if (w?.kind === 'throw') {
      // 迴旋書: flies out, turns around at max range (or a wall), comes back to the player; hits on both legs
      this.attackActive = 0; this.attackSwing = 80; this.attackSwingTotal = 80;
      this.booms.push({ x: this.px + this.aim.x * 14, y: this.py + this.aim.y * 14, dx: this.aim.x, dy: this.aim.y, phase: 'out', dist: 0, max: w.rangePx * this.stats.rangeMult, hit: new Set(), sw, spin: 0, age: 0 });
    } else {
      this.attackActive = sw.activeMs;
      this.attackSwing = sw.swingMs;
      this.attackSwingTotal = Math.max(1, sw.swingMs);
    }
    this.psq.kick(this.tuning.feel.squash.attackStretch);
    return true;
  }

  /** Base swing stats of a weapon slot (practice = the legacy tuning.attack block, used by the M0 feel room). */
  private weaponStats(id: WeaponSlot): SwingStats {
    if (id === 'practice') {
      const a = this.tuning.attack;
      return { damage: a.damage, rangePx: a.rangePx, arcDeg: a.arcDeg, cooldownMs: a.cooldownMs, activeMs: a.activeMs, swingMs: a.swingMs, hitStopMs: a.hitStopMs, knockbackSpeed: a.knockbackSpeed, enemyStunMs: a.enemyStunMs };
    }
    const w = this.tuning.weapons[id];
    return { damage: w.damage, rangePx: w.rangePx, arcDeg: w.arcDeg, cooldownMs: w.cooldownMs, activeMs: w.activeMs, swingMs: w.swingMs, hitStopMs: w.hitStopMs, knockbackSpeed: w.knockbackSpeed, enemyStunMs: w.enemyStunMs, fx: w.inflict };
  }

  private weaponName(id: WeaponSlot): string {
    return id === 'practice' ? '練習木劍' : this.tuning.weapons[id].name;
  }

  private setWeapon(id: WeaponSlot, announce: boolean): void {
    this.weaponId = id;
    this.curSwing = this.weaponStats(id);
    this.comboStep = -1;
    this.sinceSwing = 1e9;
    this.booms = []; this.whirl = null; this.lobs = [];
    if (id !== 'practice' && !this.weaponsSeen.has(id)) {
      this.weaponsSeen.add(id);
      try { window.localStorage.setItem(WEAPONS_KEY, JSON.stringify([...this.weaponsSeen])); } catch { /* private mode: the weapon codex just won't persist */ }
    }
    if (announce) this.showBanner(`裝備：${this.weaponName(id)}`);
  }

  // ------------------------------------------------------------------ secondary attacks (right click / K)

  private secKind(): SecKind {
    return SEC_KIND[this.weaponId] ?? 'thrust';
  }

  private secDef() {
    return this.tuning.weapons[this.weaponId === 'practice' ? 'quill' : this.weaponId].secondary;
  }

  private secSwing(): SwingStats {
    const s = this.secDef();
    return { damage: s.damage, rangePx: s.rangePx ?? 0, arcDeg: s.arcDeg ?? 0, cooldownMs: s.cooldownMs, activeMs: 0, swingMs: 0, hitStopMs: s.hitStopMs, knockbackSpeed: s.knockbackSpeed, enemyStunMs: s.enemyStunMs, fx: s.inflict };
  }

  private updateSecondary(dtMs: number): void {
    const sd = this.secDef(), kind = this.secKind();
    const held = this.rightDown || this.keyK;
    const free = this.dodgeT < 0 && this.stunLeft <= 0;
    if (this.sec.state === 'charge') {
      if (!free) { this.sec.state = 'none'; this.refund(this.secPaid); return; }       // hurt / dodge cancels the charge (stamina refunded)
      this.sec.t += dtMs;
      if (!held || this.sec.t >= (sd.chargeMs ?? 700)) this.releaseSlam();
      return;
    }
    if (this.sec.state === 'thrust') return;
    if (this.secBuffer <= 0 || this.secCd > 0 || !free) return;
    const scs = this.tuning.stamina.costs;
    const scost = scs[kind];
    if (!this.spend(scost)) { this.secBuffer = 0; return; }
    this.secPaid = scost * this.stats.staminaCostMult;
    this.updateAim();
    this.secBuffer = 0;
    this.attackActive = 0; this.attackSwing = 0; this.attackBuffer = 0;
    this.attackCd = Math.max(this.attackCd, 200);
    this.swingCrit = this.critReady; this.critReady = false;
    if (kind === 'slam') { this.sec.state = 'charge'; this.sec.t = 0; return; }
    this.secCd = sd.cooldownMs; this.secUses++;
    if (kind === 'thrust') {
      this.sec = { state: 'thrust', t: 0, dx: this.aim.x, dy: this.aim.y, sx: this.px, sy: this.py, power: 1, hit: new Set() };
      this.attackDir = { ...this.aim };
      return;
    }
    this.attackDir = { ...this.aim };
    if (kind === 'lasso') { this.doLasso(sd); return; }
    if (kind === 'snip') { this.doSnip(sd); return; }
    if (kind === 'drench') {
      this.attackSwing = 110; this.attackSwingTotal = 110;
      this.lobAt(this.lobTarget(sd.rangePx ?? 210), sd.flightMs ?? 420, sd.impactRadiusPx ?? 48, this.secSwing(), sd.puddle, true);
      return;
    }
    if (kind === 'whirl') { this.startWhirl(sd); return; }
    // spread: a fan of short-range ink pellets
    const n = sd.pellets ?? 5, spread = Phaser.Math.DegToRad(sd.spreadDeg ?? 46), a0 = Math.atan2(this.aim.y, this.aim.x);
    const sw = this.secSwing();
    for (let i = 0; i < n; i++) {
      const a = a0 + (i - (n - 1) / 2) * (n > 1 ? spread / (n - 1) : 0);
      const sx = this.px + Math.cos(a) * 14, sy = this.py + Math.sin(a) * 14, sp = sd.boltSpeed ?? 460;
      const obj = this.add.circle(sx, sy, 4, 0x2b1b55).setStrokeStyle(2, 0xb89cff).setDepth(8);
      this.playerBolts.push({ x: sx, y: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 4, dist: 0, maxDist: sd.rangePx ?? 230, pierce: this.stats.pierce, hit: new Set(), sw, obj });
    }
    this.fanFx = { a: a0, spread, len: sd.rangePx ?? 230, born: this.time.now };
    this.attackDir = { ...this.aim };
    this.attackSwing = 90; this.attackSwingTotal = 90;
  }

  // ------------------------------------------------------------------ new weapons (M2.7): whip, scissors, scroll staff, boomerang book

  private angleOk(e: Enemy, a0: number, halfRad: number): boolean {
    const dx = e.x - this.px, dy = e.y - this.py, d = Math.hypot(dx, dy), er = e.def.size / 2;
    const slack = d > er ? Math.asin(Math.min(1, er / d)) : Math.PI;
    return Math.abs(Phaser.Math.Angle.Wrap(Math.atan2(dy, dx) - a0)) <= halfRad + slack;
  }

  /** Instant sector hit (secondary attacks). Returns how many enemies it hit. */
  private sectorHit(sw: SwingStats, dir: { x: number; y: number }, range: number, arcDeg: number, hit: Set<number>): number {
    const a0 = Math.atan2(dir.y, dir.x), half = Phaser.Math.DegToRad(arcDeg / 2);
    let n = 0;
    for (const e of [...this.enemies]) {
      if (e.spawnLeft > 0 || hit.has(e.id)) continue;
      const d = Math.hypot(e.x - this.px, e.y - this.py);
      if (d > range + e.def.size / 2 || !this.angleOk(e, a0, half)) continue;
      hit.add(e.id); this.attackHits++; n++;
      const sx = e.x, sy = e.y;
      this.hitEnemy(e, sw.damage, d > 0.5 ? (e.x - this.px) / d : dir.x, d > 0.5 ? (e.y - this.py) / d : dir.y, sw);
      this.hitStopLeft = Math.max(this.hitStopLeft, sw.hitStopMs);
      this.spawnHitSpark(sx, sy);
    }
    return n;
  }

  /** Yank an enemy toward the player (stops pullTo px away). Guardians and turrets don't budge. */
  private pullEnemy(e: Enemy, maxSpeed: number, stopPx: number): void {
    if (!this.enemies.includes(e) || e.def.armor || e.def.behavior === 'turret') return;
    const dx = this.px - e.x, dy = this.py - e.y, d = Math.hypot(dx, dy) || 1;
    const need = d - stopPx - e.def.size / 2;
    if (need < 2) return;
    const v = Math.min(maxSpeed, Math.sqrt(2 * 900 * need));   // enemy knockback decays at 900 px/s^2
    e.vx = (dx / d) * v; e.vy = (dy / d) * v;
    e.stunLeft = Math.max(e.stunLeft, (v / 900) * 1000 + 20); e.windupLeft = 0; e.tele = null;
  }

  private addSlash(a: number, arc: number, r0: number, r1: number, ms: number, color: number, w = 3): void {
    this.slashFx.push({ a, arc, r0, r1, born: this.time.now, ms, color, w });
  }

  /** 捲拉: hook up to maxTargets enemies in a narrow cone and drag them to the player. */
  private doLasso(sd: SecondaryDef): void {
    const range = (sd.rangePx ?? 150) * this.stats.rangeMult, half = Phaser.Math.DegToRad((sd.arcDeg ?? 56) / 2), a0 = Math.atan2(this.aim.y, this.aim.x);
    const cand = this.enemies.filter((e) => e.spawnLeft <= 0 && Math.hypot(e.x - this.px, e.y - this.py) <= range + e.def.size / 2 && this.angleOk(e, a0, half))
      .sort((a, b) => Math.hypot(a.x - this.px, a.y - this.py) - Math.hypot(b.x - this.px, b.y - this.py)).slice(0, sd.maxTargets ?? 3);
    if (!cand.length) {
      // whiffed: the stamina comes back and the cooldown is short, so a miss never costs much
      this.refund(this.secPaid); this.secCd = 450; this.secUses--;
      this.floatText(this.px, this.py - 26, '落空', '#cfc3a0');
      this.addSlash(a0, 0, 10, range * 0.55, 160, 0x9a8aa8, 2);
      return;
    }
    const sw = this.secSwing();
    this.addSlash(a0, 0, 10, Math.min(range, Math.max(...cand.map((e) => Math.hypot(e.x - this.px, e.y - this.py)))), 200, 0xe86a8a, 4);
    for (const e of cand) {
      const d = Math.hypot(e.x - this.px, e.y - this.py) || 1, sx = e.x, sy = e.y;
      this.attackHits++;
      this.hitEnemy(e, sd.damage, (e.x - this.px) / d, (e.y - this.py) / d, sw);
      this.pullEnemy(e, sd.pullSpeed ?? 560, sd.pullToPx ?? 40);
      this.spawnHitSpark(sx, sy);
    }
    this.hitStopLeft = Math.max(this.hitStopLeft, sd.hitStopMs);
  }

  /** 雙剪: two wide crossing cuts, a moment apart (each can hit and re-apply bleed). */
  private doSnip(sd: SecondaryDef): void {
    const sw = this.secSwing(), range = (sd.rangePx ?? 60) * this.stats.rangeMult, arc = sd.arcDeg ?? 170;
    const dir = { ...this.aim }, a0 = Math.atan2(dir.y, dir.x);
    const cut = (flip: number) => {
      if (this.dead) return;
      this.sectorHit(sw, dir, range, arc, new Set());
      this.addSlash(a0 + flip * 0.55, Phaser.Math.DegToRad(arc * 0.55), range - 18, range, 150, 0xe8f2ff, 4);
    };
    cut(-1);
    this.delayed.push({ t: sd.gapMs ?? 130, fn: () => cut(1) });
  }

  private updateDelayed(dtMs: number): void {
    for (const d of [...this.delayed]) {
      d.t -= dtMs;
      if (d.t <= 0) { this.delayed = this.delayed.filter((q) => q !== d); d.fn(); }
    }
  }

  /** Where a lobbed ink ball lands: the cursor, clamped to range and stopped at the first wall. */
  private lobTarget(range: number): { x: number; y: number } {
    const maxR = range * this.stats.rangeMult;
    let dx = this.aim.x, dy = this.aim.y, d = maxR * 0.7;
    if (this.mouseSeen && this.cursorWorld) { dx = this.cursorWorld.x - this.px; dy = this.cursorWorld.y - this.py; d = Math.hypot(dx, dy); }
    if (d < 1) { dx = this.aim.x; dy = this.aim.y; d = 1; }
    const ux = dx / d, uy = dy / d, lim = Math.min(d, maxR);
    let t = 0;
    for (let s = 6; s <= lim; s += 6) { if (this.solidAt(this.px + ux * s, this.py + uy * s)) break; t = s; }
    return { x: this.px + ux * t, y: this.py + uy * t };
  }

  private lobAt(tgt: { x: number; y: number }, flightMs: number, rad: number, sw: SwingStats, def: PuddleDef | undefined, big: boolean): void {
    this.lobs.push({ x0: this.px, y0: this.py, x1: tgt.x, y1: tgt.y, t: 0, total: flightMs, rad, sw, def, big });
  }

  private updateLobs(dtMs: number): void {
    for (const l of [...this.lobs]) {
      l.t += dtMs;
      if (l.t < l.total) continue;
      this.lobs = this.lobs.filter((q) => q !== l);
      this.fxRing(l.x1, l.y1, 6, l.rad, 280, l.big ? 0x7ad33a : 0x58c4a8);
      this.fxBurst(l.x1, l.y1, l.rad, l.big ? 0x7ad33a : 0x58c4a8);
      for (const e of [...this.enemies]) {
        const d = Math.hypot(e.x - l.x1, e.y - l.y1);
        if (e.spawnLeft > 0 || d > l.rad + e.def.size / 2) continue;
        this.attackHits++;
        const sx = e.x, sy = e.y;
        this.hitEnemy(e, l.sw.damage, d > 0.5 ? (e.x - l.x1) / d : this.aim.x, d > 0.5 ? (e.y - l.y1) / d : this.aim.y, l.sw);
        this.hitStopLeft = Math.max(this.hitStopLeft, l.sw.hitStopMs);
        this.spawnHitSpark(sx, sy);
      }
      if (l.def) {
        this.puddles.push({ x: l.x1, y: l.y1, r: l.def.radiusPx, left: l.def.durationMs, total: l.def.durationMs, tick: 0, def: l.def, big: l.big });
        const same = this.puddles.filter((p) => p.big === l.big);
        for (let i = 0; i < same.length - l.def.max; i++) this.puddles = this.puddles.filter((p) => p !== same[i]);
      }
    }
  }

  private updatePuddles(dtMs: number): void {
    for (const p of [...this.puddles]) {
      p.left -= dtMs; p.tick -= dtMs;
      if (p.tick <= 0) {
        p.tick += p.def.tickMs;
        for (const e of [...this.enemies]) {
          if (e.spawnLeft > 0 || Math.hypot(e.x - p.x, e.y - p.y) > p.r + e.def.size / 4) continue;
          this.applyEnemyStatus(e, p.def.status, p.def.ms, p.def.power > 0 ? p.def.power : undefined);
          this.damageEnemy(e, p.def.dmg * this.stats.dmgMult * this.weakMult(), 0, 0, 0, 0);
        }
      }
      if (p.left <= 0) this.puddles = this.puddles.filter((q) => q !== p);
    }
  }

  private boomHit(b: Boom): void {
    const half = this.tuning.weapons.boomerang.boltRadius ?? 10;
    const dir = b.phase === 'out' ? { x: b.dx, y: b.dy } : (() => { const d = Math.hypot(this.px - b.x, this.py - b.y) || 1; return { x: (this.px - b.x) / d, y: (this.py - b.y) / d }; })();
    for (const e of [...this.enemies]) {
      if (e.spawnLeft > 0 || b.hit.has(e.id)) continue;
      if (Math.abs(e.x - b.x) > e.def.size / 2 + half || Math.abs(e.y - b.y) > e.def.size / 2 + half) continue;
      b.hit.add(e.id); this.attackHits++;
      const sx = e.x, sy = e.y;
      this.hitEnemy(e, b.sw.damage, dir.x, dir.y, b.sw);
      this.hitStopLeft = Math.max(this.hitStopLeft, b.sw.hitStopMs);
      this.spawnHitSpark(sx, sy);
    }
  }

  private updateBooms(dt: number, dtMs: number): void {
    const wd = this.tuning.weapons.boomerang;
    for (const b of [...this.booms]) {
      b.age += dtMs; b.spin += dt * 16;
      const sp = (b.phase === 'out' ? wd.outSpeed : wd.backSpeed) ?? 450, total = sp * dt, steps = Math.max(1, Math.ceil(total / 4));
      let caught = false;
      for (let i = 0; i < steps && !caught; i++) {
        const s = total / steps;
        if (b.phase === 'out') {
          const nx = b.x + b.dx * s, ny = b.y + b.dy * s;
          if (this.solidAt(nx, ny) || b.dist >= b.max) { b.phase = 'back'; b.hit.clear(); }
          else { b.x = nx; b.y = ny; b.dist += s; }
        } else {
          const tx = this.px - b.x, ty = this.py - b.y, d = Math.hypot(tx, ty);
          if (d < 16) { caught = true; break; }
          b.x += (tx / d) * Math.min(s, d); b.y += (ty / d) * Math.min(s, d);
        }
        this.boomHit(b);
      }
      if (caught || b.age > 4000) {
        this.booms = this.booms.filter((q) => q !== b);
        if (caught && (wd.catchRefund ?? 0) > 0 && this.stamina < this.tuning.stamina.max) {
          this.stamina = Math.min(this.tuning.stamina.max, this.stamina + (wd.catchRefund ?? 0)); this.updateExhausted();
          this.fxBurst(this.px, this.py, 14, 0xe8b04a); this.beep(780, 50, 'triangle', 0.03);
        }
      }
    }
  }

  private startWhirl(sd: SecondaryDef): void {
    this.whirl = { left: sd.durationMs ?? 2400, total: sd.durationMs ?? 2400, ang: Math.atan2(this.aim.y, this.aim.x), rehit: new Map(), sw: this.secSwing(), orbit: sd.orbitPx ?? 54, radius: sd.hitRadiusPx ?? 16, rehitMs: sd.rehitMs ?? 350 };
    this.fxRing(this.px, this.py, 8, (sd.orbitPx ?? 54) + 14, 260, 0xe8b04a);
  }

  private whirlBooks(): Array<{ x: number; y: number }> {
    const w = this.whirl;
    return w ? [0, Math.PI].map((o) => ({ x: this.px + Math.cos(w.ang + o) * w.orbit, y: this.py + Math.sin(w.ang + o) * w.orbit })) : [];
  }

  private updateWhirl(dtMs: number): void {
    const w = this.whirl;
    if (!w) return;
    w.left -= dtMs;
    w.ang += (this.tuning.weapons.boomerang.secondary.spinRadPerSec ?? 8) * (dtMs / 1000);
    for (const [id, ms] of [...w.rehit]) { if (ms - dtMs <= 0) w.rehit.delete(id); else w.rehit.set(id, ms - dtMs); }
    for (const bk of this.whirlBooks()) {
      for (const b of [...this.bolts]) if (Math.hypot(b.x - bk.x, b.y - bk.y) < w.radius + b.r + 4) { b.obj.destroy(); this.bolts = this.bolts.filter((q) => q !== b); this.fxBurst(b.x, b.y, 10, 0xe8b04a); }
      for (const e of [...this.enemies]) {
        if (e.spawnLeft > 0 || w.rehit.has(e.id) || Math.hypot(e.x - bk.x, e.y - bk.y) > w.radius + e.def.size / 2) continue;
        w.rehit.set(e.id, w.rehitMs); this.attackHits++;
        const d = Math.hypot(e.x - this.px, e.y - this.py) || 1, sx = e.x, sy = e.y;
        this.hitEnemy(e, w.sw.damage, (e.x - this.px) / d, (e.y - this.py) / d, w.sw);
        this.hitStopLeft = Math.max(this.hitStopLeft, w.sw.hitStopMs);
        this.spawnHitSpark(sx, sy);
      }
    }
    if (w.left <= 0) this.whirl = null;
  }

  private thrustHits(): void {
    const sd = this.secDef(), sw = this.secSwing();
    const { dx, dy } = this.sec;
    const cur = (this.px - this.sec.sx) * dx + (this.py - this.sec.sy) * dy;
    for (const e of [...this.enemies]) {
      if (this.sec.hit.has(e.id) || e.spawnLeft > 0) continue;
      const rx = e.x - this.sec.sx, ry = e.y - this.sec.sy;
      const along = rx * dx + ry * dy, perp = Math.abs(rx * dy - ry * dx);
      if (along < -6 || along > cur + 24 + e.def.size / 2 || perp > (sd.widthPx ?? 24) / 2 + e.def.size / 2) continue;
      this.sec.hit.add(e.id);
      this.attackHits++;
      const sx = e.x, sy = e.y;
      this.hitEnemy(e, sw.damage, dx, dy, sw);
      this.hitStopLeft = Math.max(this.hitStopLeft, sw.hitStopMs);
      this.spawnHitSpark(sx, sy);
    }
  }

  /** 重壓: release the charge. Power (damage and radius) scales with how long it was held. */
  private releaseSlam(): void {
    const sd = this.secDef();
    const power = Phaser.Math.Clamp(this.sec.t / (sd.chargeMs ?? 700), sd.minPower ?? 0.35, 1);
    const radius = Phaser.Math.Linear(sd.minRadiusPx ?? 56, sd.radiusPx ?? 104, power);
    const dmg = Math.max(1, Math.round(sd.damage * power));
    this.sec.state = 'none';
    this.secCd = sd.cooldownMs; this.secUses++;
    this.fxRing(this.px, this.py, 10, radius, 300, 0xf0c060);
    this.fxBurst(this.px, this.py, radius, 0xd9a441);
    this.cameras.main.shake(140, (sd.shake ?? 0.01) * (0.4 + 0.6 * power));
    this.attackCd = Math.max(this.attackCd, 300);
    // the shockwave also wipes enemy projectiles
    for (const b of [...this.bolts]) if (Math.hypot(b.x - this.px, b.y - this.py) < radius) { b.obj.destroy(); this.bolts = this.bolts.filter((q) => q !== b); }
    const sw: SwingStats = { ...this.secSwing(), knockbackSpeed: sd.knockbackSpeed * (0.5 + 0.5 * power), enemyStunMs: sd.enemyStunMs * power };
    for (const e of [...this.enemies]) {
      if (e.spawnLeft > 0) continue;
      const rx = e.x - this.px, ry = e.y - this.py, d = Math.hypot(rx, ry);
      if (d > radius + e.def.size / 2) continue;
      this.attackHits++;
      const sx = e.x, sy = e.y;
      this.hitEnemy(e, dmg, d > 0.5 ? rx / d : this.aim.x, d > 0.5 ? ry / d : this.aim.y, sw);
      this.hitStopLeft = Math.max(this.hitStopLeft, sd.hitStopMs);
      this.spawnHitSpark(sx, sy);
    }
    this.sec.power = power;
  }

  private fxRing(x: number, y: number, r0: number, r1: number, ms: number, color: number): void {
    this.rings.push({ x, y, r0, r1, born: this.time.now, ms, color });
  }

  // ------------------------------------------------------------------ stamina (體力)

  private updateExhausted(): void {
    const s = this.tuning.stamina;
    if (!this.exhausted && this.stamina < s.exhaustedBelow) this.exhausted = true;
    else if (this.exhausted && this.stamina >= s.exhaustRecover) this.exhausted = false;
  }

  /** Walking drains slowly (no regen while moving); standing still regenerates faster; spending restarts the regen delay. */
  private updateStamina(dtMs: number, walking: boolean, still: boolean): void {
    const s = this.tuning.stamina, dt = dtMs / 1000;
    this.staminaIdle += dtMs;
    if (walking) {
      this.staminaIdle = 0;
      this.stamina = Math.max(0, this.stamina - s.walkDrainPerSec * this.stats.staminaCostMult * dt);
      if (this.exhausted) this.stamina = Math.min(s.max, this.stamina + s.exhaustedTrickle * dt); // catching your breath while shuffling along
    } else if (this.staminaIdle >= s.regenDelayMs) {
      this.stamina = Math.min(s.max, this.stamina + s.regenPerSec * (still ? s.idleRegenMult : 1) * (this.pst.has('fatigue') ? this.tuning.status.player.fatigue.regenMult : 1) * dt);
    }
    this.updateExhausted();
    if (this.exhausted) this.exhaustedMs += dtMs;
  }

  /** Pay for an action. Returns false (with visible + audible feedback, never a silent drop) when it can't be afforded. */
  private spend(base: number): boolean {
    const cost = base * this.stats.staminaCostMult;
    if (this.stamina + 1e-6 < cost) { this.denyStamina(); return false; }
    this.stamina = Math.max(0, this.stamina - cost);
    this.staminaIdle = 0; this.staminaSpent += cost;
    this.updateExhausted();
    return true;
  }

  private refund(x: number): void {
    this.stamina = Math.min(this.tuning.stamina.max, this.stamina + x);
    this.secPaid = 0;
    this.updateExhausted();
  }

  private denyStamina(): void {
    if (this.denyCd > 0) return;
    this.denyCd = 380; this.staminaFlash = 350; this.denied++;
    this.floatText(this.px, this.py - 26, '體力不足', '#ff8a7a');
    this.beep(150, 130, 'sawtooth', 0.05, 105);
  }

  /** Tiny WebAudio blip (no asset files). Silent when the browser has no audio or is not allowed to start it yet. */
  private beep(freq: number, ms: number, type: OscillatorType = 'square', vol = 0.04, slideTo?: number): void {
    if (this.quiet) return;
    try {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.audio = this.audio ?? new AC();
      const ctx = this.audio;
      if (ctx.state === 'suspended') void ctx.resume();
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, ctx.currentTime);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, ctx.currentTime + ms / 1000);
      g.gain.setValueAtTime(vol, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + ms / 1000);
      o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + ms / 1000 + 0.02);
    } catch { /* audio is optional */ }
  }

  private renderStaminaHud(): void {
    const st = this.tuning.stamina;
    const frac = Phaser.Math.Clamp(this.stamina / st.max, 0, 1);
    const flash = this.staminaFlash > 0;
    const sh = flash ? (Math.floor(this.staminaFlash / 45) % 2 ? 2 : -2) : 0;
    this.stBg.setX(46 + sh).setStrokeStyle(flash ? 3 : 2, flash ? 0xff5a4a : 0x3a2f4a);
    this.stFill.setX(48 + sh).setSize(120 * frac, 5).setFillStyle(this.exhausted || frac <= 0.2 ? 0xd0463c : frac <= 0.4 ? 0xe6c84a : 0x6bd36b);
    this.stLabel.setColor(this.exhausted ? '#ff8a7a' : '#cfc3a0');
    this.stText.setText(this.exhausted ? '喘息中' : `${Math.round(this.stamina)}`).setColor(this.exhausted ? '#ff8a7a' : '#cfc3a0');
    for (let i = 0; i < HOTBAR_SLOTS; i++) {
      const id = this.hotbar[i], def = id ? itemById(id) : undefined, n = id ? this.bag.count(id) : 0;
      this.hotIcon[i].setText(def ? def.icon : '').setColor(def ? def.color : '#ffffff').setAlpha(n > 0 ? 1 : 0.35);
      this.hotCount[i].setText(def ? `${n}` : '').setVisible(!!def);
      const f = this.hotFlash[i];
      this.hotBg[i].setStrokeStyle(f.ms > 0 ? 3 : 2, f.ms > 0 ? f.color : def && n > 0 ? cssToInt(def.color) : 0x6b5a8a);
      this.hotCd[i].setSize(28, def ? 28 * Phaser.Math.Clamp(this.useCd / Math.max(1, this.tuning.items.useCooldownMs), 0, 1) : 0);
    }
  }

  // ------------------------------------------------------------------ consumables + backpack (背包)

  private hotX(i: number): number { return 530 + (i - 1.5) * 34; }

  private syncBag(): void {
    this.bag.slots = this.tuning.items.backpackSlots;
    this.bag.cap = this.tuning.items.stackCap;
  }

  /** Put an item in the backpack. New item types go to the first empty hotkey slot automatically. */
  private addItem(id: string, n = 1, announce = false): boolean {
    const def = itemById(id);
    if (!def || !this.bag.add(id, n)) return false;
    if (!this.hotbar.includes(id)) { const e = this.hotbar.indexOf(null); if (e >= 0) { this.hotbar[e] = id; this.hotFlash[e] = { ms: 500, color: 0x7fd8ff }; } }
    if (announce) {
      const slot = this.hotbar.indexOf(id);
      this.floatText(this.px, this.py - 26, `+${def.name}${slot >= 0 ? `（${slot + 1}）` : ''}`, def.color);
      this.beep(660, 70, 'triangle', 0.045, 990);
    }
    this.refreshBag();
    return true;
  }

  private spawnItemDrop(id: string, x: number, y: number): void {
    let p = this.nearestFloor(x, y);
    for (let k = 0; k < 4 && this.itemDrops.some((d) => d.roomId === this.roomId && Math.hypot(d.x - p.x, d.y - p.y) < 22); k++) p = this.nearestFloor(p.x + 28, p.y + 14);
    this.itemDrops.push({ roomId: this.roomId, x: p.x, y: p.y, itemId: id });
  }

  /** First visit of a combat / treasure room: sometimes a consumable is simply lying there (seeded). */
  private spawnLyingItem(roomId: number): void {
    const node = this.layout.rooms[roomId];
    if (node.type === 'exit' && this.floor >= this.runFloors && !this.lying.has(roomId)) {
      // supply cache at the door of the final room: 濃茶 + 濃縮墨水 before the 館長 fight
      this.lying.add(roomId);
      const dx = Math.sign(400 - this.px) || 1;
      this.spawnItemDrop('st_large', this.px + dx * 46, this.py - 18);
      this.spawnItemDrop('hp_large', this.px + dx * 46, this.py + 18);
      return;
    }
    if (this.lying.has(roomId) || (node.type !== 'combat' && node.type !== 'treasure')) return;
    this.lying.add(roomId);
    const it = this.tuning.items, r = rewardRng(this.seed, this.floor, roomId, 'lying');
    if (r() >= (node.type === 'combat' ? it.lyingChanceCombat : it.lyingChanceTreasure)) return;
    const id = rollItemId(r, it.types, this.floor);
    if (node.type === 'treasure') {
      const tm = markers(templateById(node.templateId)!).find((m) => m.ch === 'T');
      const p = tm ? this.nearestFloor((tm.c - 2.5) * TILE, (tm.r + 2) * TILE) : this.nearestFloor(12.5 * TILE, 9 * TILE);
      this.itemDrops.push({ roomId, x: p.x, y: p.y, itemId: id });
      return;
    }
    for (let tries = 0; tries < 80; tries++) {
      const c = 2 + Math.floor(r() * (COLS - 4)), rr = 2 + Math.floor(r() * (ROWS - 4));
      if (this.grid[rr][c] !== FLOOR) continue;
      const x = (c + 0.5) * TILE, y = (rr + 0.5) * TILE;
      if (Math.hypot(x - this.px, y - this.py) < 110 || this.enemies.some((e) => Math.hypot(e.x - x, e.y - y) < 60)) continue;
      this.itemDrops.push({ roomId, x, y, itemId: id });
      return;
    }
  }

  private numberKey(i: number): void {
    if (this.choice.open) { if (i < 3) this.pickChoice(i); return; }
    if (this.bagOpen) { this.bagKeyAssign(i); return; }
    if (this.tabOpen || this.codexOpen || this.dead || this.won) return;
    this.useHotkey(i);
  }

  private useHotkey(i: number): void {
    if (this.dead || this.won || this.isPaused() || i < 0 || i >= HOTBAR_SLOTS) return;
    const id = this.hotbar[i];
    if (!id) { this.hotFlash[i] = { ms: 250, color: 0x8a7a9a }; return; }
    this.useItem(id, i);
  }

  /** Use one unit. Refused (item kept, with feedback) when it would be wasted at full HP / full stamina. */
  private useItem(id: string, slot = -1): boolean {
    const def = itemById(id), tun = this.tuning.items.types[id];
    if (!def || !tun || this.dead || this.won) return false;
    const flash = (color: number) => { if (slot >= 0) this.hotFlash[slot] = { ms: 320, color }; };
    const refuse = (msg: string) => { this.itemRefused++; flash(0xff5a4a); this.floatText(this.px, this.py - 26, msg, '#ffb070'); this.beep(190, 110, 'square', 0.04, 140); return false; };
    if (this.useCd > 0) { flash(0x8a7a9a); return false; }   // the dark overlay on the slot is the feedback
    if (this.bag.count(id) <= 0) return refuse('沒有了');
    if (def.kind === 'hp' && this.hp >= this.maxHp()) return refuse('生命已滿');
    if (def.kind === 'stamina' && this.stamina >= this.tuning.stamina.max - 0.5) return refuse('體力已滿');
    const cleanseIds: StatusId[] = tun.cleanse === 'all' ? STATUS_DEFS.map((s) => s.id) : ['burn', 'poison', 'bleed'];
    if (def.kind === 'cleanse' && !this.pst.list.some((s) => cleanseIds.includes(s.id))) return refuse('沒有異常狀態');
    this.bag.take(id);
    let msg = `+${tun.amount} ${def.kind === 'hp' ? '生命' : '體力'}`;
    if (def.kind === 'hp') this.hp = Math.min(this.maxHp(), this.hp + tun.amount);
    else if (def.kind === 'stamina') { this.stamina = Math.min(this.tuning.stamina.max, this.stamina + tun.amount); this.updateExhausted(); }
    else { const n = this.cleansePlayer(tun.cleanse ?? 'dot'); msg = tun.cleanse === 'all' ? `淨化 ×${n}` : `解除 ×${n}`; }
    this.useCd = this.tuning.items.useCooldownMs;
    this.itemUses++;
    flash(0x7fff8a);
    this.fxBurst(this.px, this.py, 22, cssToInt(def.color));
    this.floatText(this.px, this.py - 26, msg, def.kind === 'hp' ? '#7fff8a' : def.kind === 'stamina' ? '#9fe8ff' : '#bfe8ff');
    this.beep(520, 90, 'triangle', 0.05, 880);
    this.refreshBag();
    return true;
  }

  /** Bot helper: use the best-fitting item of a kind. */
  private useBest(kind: 'hp' | 'stamina' | 'cleanse'): boolean {
    if (kind === 'cleanse') {
      const c = ITEMS.find((d) => d.kind === 'cleanse' && this.bag.count(d.id) > 0);
      return c ? this.useItem(c.id, this.hotbar.indexOf(c.id)) : false;
    }
    const need = kind === 'hp' ? this.maxHp() - this.hp : this.tuning.stamina.max - this.stamina;
    const opts = ITEMS.filter((d) => d.kind === kind && this.bag.count(d.id) > 0).map((d) => ({ id: d.id, a: this.tuning.items.types[d.id].amount })).sort((a, b) => a.a - b.a);
    if (!opts.length) return false;
    return this.useItem((opts.find((o) => o.a >= need) ?? opts[opts.length - 1]).id, this.hotbar.indexOf(opts[0].id));
  }

  private assignHot(slot: number, id: string): void {
    const prev = this.hotbar[slot], other = this.hotbar.indexOf(id);
    if (other >= 0 && other !== slot) this.hotbar[other] = prev;
    this.hotbar[slot] = id;
    this.hotFlash[slot] = { ms: 450, color: 0x7fd8ff };
    this.beep(660, 50, 'triangle', 0.035);
    this.refreshBag();
  }

  private hitBagRect(): { kind: 'stack' | 'hot'; i: number; id: string | null } | undefined {
    const w = this.cursorWorld;
    return w ? this.bagRects.find((q) => w.x >= q.x && w.x <= q.x + q.w && w.y >= q.y && w.y <= q.y + q.h) : undefined;
  }

  private bagKeyAssign(i: number): void {
    const hov = this.hitBagRect();
    const id = this.bagSel ?? (hov?.kind === 'stack' ? hov.id : null);
    if (i >= HOTBAR_SLOTS) return;
    if (!id) { this.hotFlash[i] = { ms: 300, color: 0xff5a4a }; return; }
    this.bagSel = id;
    this.assignHot(i, id);
  }

  private bagPointer(button: number): void {
    const r = this.hitBagRect();
    if (!r) { if (button === 0) { this.bagSel = null; this.refreshBag(); } return; }
    if (r.kind === 'stack') {
      if (button === 2) this.useItem(r.id!, this.hotbar.indexOf(r.id!));
      else if (button === 0) { this.bagSel = r.id; this.bagDrag = true; }
    } else if (button === 2) {
      this.hotbar[r.i] = null;
    } else if (button === 0) {
      if (this.bagSel) this.assignHot(r.i, this.bagSel); else this.bagSel = this.hotbar[r.i];
    }
    this.refreshBag();
  }

  /** Mouse released over a hotkey slot while dragging an item = assign (drag & drop). */
  private bagRelease(): void {
    if (!this.bagDrag) return;
    this.bagDrag = false;
    const r = this.hitBagRect();
    if (r && r.kind === 'hot' && this.bagSel) this.assignHot(r.i, this.bagSel);
  }

  private refreshBag(): void {
    if (!this.bagOpen) return;
    this.panelUi?.destroy();
    this.buildBagPanel();
  }

  private itemInfoText(id: string): string {
    const def = itemById(id);
    if (!def) return '';
    return `${def.icon} ${def.name}    持有 ${this.bag.count(id)}\n${itemEffectText(def, this.tuning.items.types[id].amount, this.tuning.items.types[id].cleanse)}    ${def.flavor}`;
  }

  private buildBagPanel(): void {
    const it = this.tuning.items;
    const items: Phaser.GameObjects.GameObject[] = [];
    this.bagRects = [];
    items.push(this.add.rectangle(400, 230, 760, 416, 0x0c0814, 0.96).setStrokeStyle(3, 0xc9a24a));
    items.push(this.add.text(400, 34, '背包', { fontFamily: FONT, fontSize: '22px', color: '#f4d35e', fontStyle: 'bold' }).setOrigin(0.5));
    items.push(this.add.text(400, 60, `格數 ${this.bag.slotsUsed()} / ${it.backpackSlots}    每格最多 ${it.stackCap} 個    體力 ${Math.round(this.stamina)} / ${this.tuning.stamina.max}`, { fontFamily: FONT, fontSize: '14px', color: '#cfc3a0' }).setOrigin(0.5));
    const stacks = this.bag.stacks();
    const cw = 78, gap = 8, cols = 6, x0 = 400 - (cols * (cw + gap) - gap) / 2;
    for (let i = 0; i < it.backpackSlots; i++) {
      const x = x0 + (i % cols) * (cw + gap), y = 80 + Math.floor(i / cols) * (cw + gap);
      const st = stacks[i], def = st ? itemById(st.id) : undefined;
      const sel = !!st && this.bagSel === st.id;
      const col = def ? cssToInt(def.color) : 0x3a3248;
      items.push(this.add.rectangle(x + cw / 2, y + cw / 2, cw, cw, 0x1c1528, 1).setStrokeStyle(sel ? 5 : 2, sel ? 0xffffff : col));
      if (st && def) {
        items.push(this.add.text(x + cw / 2, y + 28, def.icon, { fontFamily: FONT, fontSize: '30px', color: def.color }).setOrigin(0.5));
        items.push(this.add.text(x + cw / 2, y + 56, def.name, { fontFamily: FONT, fontSize: '11px', color: '#e8dcc0' }).setOrigin(0.5));
        items.push(this.add.text(x + cw - 4, y + 4, `×${st.count}`, { fontFamily: 'monospace', fontSize: '12px', color: '#ffffff', backgroundColor: '#000000aa' }).setOrigin(1, 0));
        this.bagRects.push({ kind: 'stack', i, id: st.id, x, y, w: cw, h: cw });
      }
    }
    items.push(this.add.text(400, 252, '快捷欄（遊戲中按 1–4 使用）', { fontFamily: FONT, fontSize: '14px', color: '#f4d35e', fontStyle: 'bold' }).setOrigin(0.5));
    for (let i = 0; i < HOTBAR_SLOTS; i++) {
      const hw = 84, x = 400 + (i - 1.5) * (hw + 14) - hw / 2, y = 270;
      const id = this.hotbar[i], def = id ? itemById(id) : undefined, n = id ? this.bag.count(id) : 0;
      items.push(this.add.rectangle(x + hw / 2, y + 40, hw, 80, 0x1c1528, 1).setStrokeStyle(def ? 3 : 2, def ? cssToInt(def.color) : 0x6b5a8a));
      items.push(this.add.text(x + 6, y + 4, `[ ${i + 1} ]`, { fontFamily: FONT, fontSize: '13px', color: '#ffffff', fontStyle: 'bold' }));
      if (def) {
        items.push(this.add.text(x + hw / 2, y + 36, def.icon, { fontFamily: FONT, fontSize: '28px', color: def.color }).setOrigin(0.5).setAlpha(n > 0 ? 1 : 0.35));
        items.push(this.add.text(x + hw / 2, y + 64, `${def.name} ×${n}`, { fontFamily: FONT, fontSize: '11px', color: '#e8dcc0' }).setOrigin(0.5));
      } else items.push(this.add.text(x + hw / 2, y + 40, '空', { fontFamily: FONT, fontSize: '16px', color: '#5a5070' }).setOrigin(0.5));
      this.bagRects.push({ kind: 'hot', i, id: id ?? null, x, y, w: hw, h: 80 });
    }
    this.bagInfo = this.add.text(400, 360, '', { fontFamily: FONT, fontSize: '14px', color: '#f4ecd0', align: 'center', lineSpacing: 5, wordWrap: { width: 700, useAdvancedWrap: true } }).setOrigin(0.5, 0);
    items.push(this.bagInfo);
    items.push(this.add.text(400, 424, 'B / I / Esc 關閉    左鍵點選或拖曳到快捷欄    右鍵：使用（快捷欄上右鍵：清空）', { fontFamily: FONT, fontSize: '12px', color: '#cfc3a0' }).setOrigin(0.5));
    this.panelUi = this.add.container(0, 0, items).setDepth(62);
  }

  private drawItemGlyph(g: Phaser.GameObjects.Graphics, id: string, x: number, y: number, bob: number): void {
    const def = itemById(id);
    if (!def) return;
    const col = cssToInt(def.color), big = id.endsWith('_large'), s = big ? 1.3 : 1, yy = y + bob;
    g.fillStyle(col, 0.16 + 0.08 * Math.sin(this.time.now / 200)).fillCircle(x, y, 17 * s);
    if (def.kind === 'hp') {
      g.fillStyle(0x2a1a30, 1).fillRect(x - 7 * s, yy - 4 * s, 14 * s, 13 * s);
      g.fillStyle(col, 1).fillRect(x - 5 * s, yy - 1 * s, 10 * s, 9 * s);
      g.fillStyle(0xd8d0c0, 1).fillRect(x - 3 * s, yy - 9 * s, 6 * s, 6 * s);
      g.fillStyle(0x8a5a2a, 1).fillRect(x - 3 * s, yy - 11 * s, 6 * s, 3 * s);
    } else if (def.kind === 'cleanse') {
      if (id === 'cleanse_small') {
        g.fillStyle(0xf4ecd0, 1).fillRect(x - 5, yy - 10, 10, 18);                 // a bookmark with a green leaf
        g.fillStyle(col, 1).fillTriangle(x - 4, yy + 8, x + 4, yy + 8, x, yy + 2).fillCircle(x, yy - 3, 4);
        g.lineStyle(1, 0x2a5a20, 1).lineBetween(x, yy - 6, x, yy);
      } else {
        g.fillStyle(0xe8f4ff, 0.9).fillRect(x - 6, yy - 3, 12, 11).fillRect(x - 3, yy - 8, 6, 5); // a clear vial with a bright drop
        g.fillStyle(col, 1).fillCircle(x, yy + 3, 3.5);
        g.lineStyle(1, 0xffffff, 1).lineBetween(x - 9, yy - 8, x - 6, yy - 5).lineBetween(x + 9, yy - 8, x + 6, yy - 5);
      }
    } else if (!big) {
      g.fillStyle(col, 1).fillRect(x - 4, yy - 10, 8, 17).fillTriangle(x - 4, yy + 7, x + 4, yy + 7, x, yy + 1);
      g.fillStyle(0x1a1420, 1).fillTriangle(x - 4, yy + 7, x + 4, yy + 7, x, yy + 2);
      g.fillStyle(0xf4ecd0, 1).fillRect(x - 1, yy - 8, 2, 6);
    } else {
      g.fillStyle(0xe8e0d0, 1).fillRect(x - 8, yy - 4, 16, 11);
      g.fillStyle(col, 1).fillRect(x - 6, yy - 2, 12, 5);
      g.lineStyle(2, 0xe8e0d0, 1).strokeCircle(x + 9, yy + 1, 4);
      g.lineStyle(2, col, 0.8).lineBetween(x - 3, yy - 6, x - 1, yy - 11).lineBetween(x + 3, yy - 6, x + 5, yy - 12);
    }
  }

  // ------------------------------------------------------------------ headless bot + fast simulation (balance sims / tests)

  private botControl(dtMs: number): void {
    let best: Enemy | null = null, bd = Infinity;
    for (const e of this.enemies) if (e.spawnLeft <= 0) { const d = Math.hypot(e.x - this.px, e.y - this.py); if (d < bd) { bd = d; best = e; } }
    this.botDir = { x: 0, y: 0 };
    // quaff like a person would: a stamina item when drained, ink when hurt
    if (this.useCd <= 0) {
      if (this.stamina < 15 && this.useBest('stamina')) { /* done */ } else if (this.hp <= 2 && this.useBest('hp')) { /* done */ }
      else if (this.hp <= 3 && this.pst.list.some((s) => s.id === 'burn' || s.id === 'poison' || s.id === 'bleed') && this.useBest('cleanse')) { /* done */ }
    }
    if (!best) {
      this.mouseDown = false;
      let tgt: ItemDrop | null = null, td = Infinity;
      for (const d of this.itemDrops) { const dd = Math.hypot(d.x - this.px, d.y - this.py); if (d.roomId === this.roomId && dd < td && this.bag.canAdd(d.itemId)) { td = dd; tgt = d; } }
      if (tgt && td > 4) this.botDir = { x: (tgt.x - this.px) / td, y: (tgt.y - this.py) / td };
      return;
    }
    this.cursorWorld = { x: best.x, y: best.y }; this.mouseSeen = true;
    const whip = this.weaponId === 'whip', pen = this.weaponId === 'pen', staff = this.weaponId === 'staff', boom = this.weaponId === 'boomerang', far = pen || staff || boom || whip;
    const reach = pen ? 280 : whip ? this.curSwing.rangePx * this.stats.rangeMult : staff ? 240 : boom ? 200 * this.stats.rangeMult : this.curSwing.rangePx * this.stats.rangeMult * 1.1 + best.def.size / 2;
    this.mouseDown = bd <= reach; // like a person: swing when something is in reach
    const want = pen ? 150 : whip ? this.curSwing.rangePx * this.stats.rangeMult * 0.8 : staff ? 170 : boom ? 140 : this.curSwing.rangePx * (this.weaponId === 'scissors' ? 0.85 : 0.6);
    const toward = { x: (best.x - this.px) / (bd || 1), y: (best.y - this.py) / (bd || 1) };
    if (bd > want + 10) this.botDir = toward;
    else if (far && bd < want - 40) this.botDir = { x: -toward.x, y: -toward.y };
    // threats: telegraphed attacks + incoming bolts, with a human-ish reaction delay
    let evade: { x: number; y: number } | null = null;
    const px = this.px, py = this.py;
    for (const e of this.enemies) {
      const t = e.tele; if (!t || evade) continue;
      if (t.kind === 'circle') {
        const d = Math.hypot(px - t.x, py - t.y);
        if (d < t.r + 16) evade = { x: (px - t.x) / (d || 1), y: (py - t.y) / (d || 1) };
      } else {
        for (const a of t.angles) {
          const ux = Math.cos(a), uy = Math.sin(a);
          const along = (px - t.x) * ux + (py - t.y) * uy, perp = (px - t.x) * uy - (py - t.y) * ux;
          if (along > -10 && along < t.len + 20 && Math.abs(perp) < t.w / 2 + 18) { const s = perp >= 0 ? 1 : -1; evade = { x: uy * s, y: -ux * s }; break; }
        }
      }
    }
    for (const b of this.bolts) {
      if (evade) break;
      const sp = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / sp, uy = b.vy / sp;
      const along = (px - b.x) * ux + (py - b.y) * uy, perp = (px - b.x) * uy - (py - b.y) * ux;
      if (along > 0 && along < 110 && Math.abs(perp) < 20) { const s = perp >= 0 ? 1 : -1; evade = { x: uy * s, y: -ux * s }; }
    }
    for (const a of this.botBlind ? [] : this.arrows) {
      if (evade) break;
      const ux = Math.sign(a.vx) || 1, along = (px - a.x) * ux, perp = py - a.y;
      if (along > 0 && along < 150 && Math.abs(perp) < 24) evade = { x: 0, y: perp >= 0 ? 1 : -1 };
    }
    // floor traps: step off a tile that is winding up / firing, stay out of an armed arrow lane, and give every trap a wide berth
    const T = this.tuning.traps;
    let rx = 0, ry = 0;
    for (const tr of this.botBlind ? [] : this.floorTraps) {
      const dx = px - tr.x, dy = py - tr.y, d = Math.hypot(dx, dy) || 1, armed = tr.phase === 'warn' || tr.phase === 'active';
      if (!evade && armed && (tr.kind === 'blade' || tr.kind === 'vent') && d < (tr.kind === 'vent' ? T.vent.radiusPx + 16 : 34)) evade = { x: dx / d, y: dy / d };
      if (!evade && armed && tr.kind === 'plate' && tr.lane && Math.abs(py - tr.lane.y0) < 26 && px > Math.min(tr.lane.x0, tr.lane.x1) - 10 && px < Math.max(tr.lane.x0, tr.lane.x1) + 10) evade = { x: 0, y: py >= tr.lane.y0 ? 1 : -1 };
      const keep = tr.kind === 'vent' ? T.vent.radiusPx + 26 : 52;
      if (d < keep) { const w = (keep - d) / keep; rx += (dx / d) * w; ry += (dy / d) * w; }
    }
    if (!evade && (rx || ry)) {
      const bx = this.botDir.x + rx * 1.8, by = this.botDir.y + ry * 1.8, bl = Math.hypot(bx, by) || 1;
      this.botDir = { x: bx / bl, y: by / bl };
    }
    if (evade) {
      this.botReact += dtMs;
      if (this.botReact >= 220) {
        this.botDir = evade; // walk out of the danger; roll too when a charge is ready
        if (this.dodgeCharges > 0 && this.dodgeT < 0) this.dodgeBuffer = Math.max(1, this.tuning.dodge.inputBufferMs);
      }
    } else this.botReact = 0;
  }

  /** Step the simulation without rendering (balance sims). Stops when the room is cleared / the player dies / the run is won. */
  private simulate(maxMs: number, until: 'cleared' | 'dead' | 'won'): { elapsedMs: number; cleared: boolean } {
    this.quiet = true;
    const step = 1000 / 60;
    let t = 0;
    const roomId = this.roomId;
    while (t < maxMs) {
      if (this.botOn && this.choice.open) this.pickChoice(0);
      this.update(0, step);
      t += step;
      if (until === 'cleared' && this.mode === 'dungeon' && this.cleared.has(roomId)) break;
      if (until === 'cleared' && this.mode !== 'dungeon' && this.enemies.length === 0) break;
      if (this.dead || (until === 'won' && this.won)) break;
    }
    this.quiet = false;
    this.render(); this.publish(false);
    return { elapsedMs: t, cleared: this.mode === 'dungeon' ? this.cleared.has(roomId) : this.enemies.length === 0 };
  }

  private maxHp(): number {
    return this.tuning.player.maxHp + this.stats.maxHpAdd;
  }

  private enemySpeed(e: Enemy): number {
    const sl = e.fx.get('slow');
    return e.def.speed * e.spd * (sl ? 1 - sl.power : 1);
  }

  // ------------------------------------------------------------------ page cards (M2)

  private isPaused(): boolean {
    return this.choice.open || this.tabOpen || this.codexOpen || this.bagOpen;
  }

  private refreshStats(): void {
    const prev = this.stats;
    this.stats = computeStats(this.owned);
    const s = this.stats;
    if (s.dodgeCharges > prev.dodgeCharges) this.dodgeCharges += s.dodgeCharges - prev.dodgeCharges;
    this.dodgeCharges = Math.min(this.dodgeCharges, s.dodgeCharges);
    if (s.shieldPerRoom > prev.shieldPerRoom) this.shield += s.shieldPerRoom - prev.shieldPerRoom;
    if (s.maxHpAdd !== prev.maxHpAdd) {
      if (s.maxHpAdd > prev.maxHpAdd) this.hp += s.maxHpAdd - prev.maxHpAdd;
      this.hp = Math.min(this.hp, this.maxHp());
      this.rebuildHearts();
    }
    this.rebuildCardIcons();
  }

  private giveCard(id: string, announce = true): void {
    const c = cardById(id);
    if (!c) return;
    this.owned.set(id, (this.owned.get(id) ?? 0) + 1);
    const isNew = !this.codex.has(id);
    this.codex.add(id);
    saveCodex(this.codex);
    this.refreshStats();
    if (announce) this.showBanner(`獲得「${c.name}」${isNew ? '（圖鑑新增）' : ''}`);
  }

  private openChoice(source: ChoiceSource, offers: string[]): void {
    this.choice = { open: true, source, offers: offers.slice(0, 3), roomId: this.roomId };
    this.mouseDown = false; this.attackBuffer = 0; this.dodgeBuffer = 0;
    this.togglePanel(null);
    this.buildChoiceUi();
  }

  private pickChoice(i: number): void {
    if (!this.choice.open || i < 0 || i >= this.choice.offers.length) return;
    const id = this.choice.offers[i];
    this.choiceHistory.push({ source: this.choice.source!, floor: this.floor, roomId: this.choice.roomId, offers: [...this.choice.offers], picked: id });
    this.closeChoiceUi();
    this.giveCard(id);
  }

  private closeChoiceUi(): void {
    this.choice = { open: false, source: null, offers: [], roomId: -1 };
    this.choiceUi?.destroy();
    this.choiceUi = null;
    this.choiceCards = [];
    this.mouseDown = false;
    this.attackBuffer = 0;
  }

  private buildChoiceUi(): void {
    this.choiceUi?.destroy();
    this.choiceCards = [];
    const items: Phaser.GameObjects.GameObject[] = [];
    items.push(this.add.rectangle(400, 240, 800, 480, 0x07040c, 0.8));
    const title = this.choice.source === 'guardian' ? '守門者倒下了：選一張書頁卡' : this.choice.source === 'treasure' ? '寶物房的書頁：選一張書頁卡' : '選一張書頁卡';
    items.push(this.add.text(400, 66, title, { fontFamily: FONT, fontSize: '24px', color: '#f4d35e', fontStyle: 'bold' }).setOrigin(0.5));
    this.choice.offers.forEach((id, i) => {
      const c = cardById(id)!;
      const cx = 400 + (i - 1) * 232, cy = 250, w = 204, h = 262;
      const col = RARITY_COLOR[c.rarity], css = RARITY_CSS[c.rarity];
      const bg = this.add.rectangle(cx, cy, w, h, 0x1c1528, 1).setStrokeStyle(4, col);
      items.push(bg);
      items.push(this.add.text(cx, cy - h / 2 + 16, RARITY_LABEL[c.rarity], { fontFamily: FONT, fontSize: '13px', color: css, fontStyle: 'bold' }).setOrigin(0.5));
      items.push(this.add.rectangle(cx, cy - 66, 60, 60, col, 0.22).setStrokeStyle(2, col));
      items.push(this.add.text(cx, cy - 66, c.icon, { fontFamily: FONT, fontSize: '34px', color: css }).setOrigin(0.5));
      items.push(this.add.text(cx, cy - 18, c.name, { fontFamily: FONT, fontSize: '21px', color: css, fontStyle: 'bold' }).setOrigin(0.5));
      items.push(this.add.text(cx, cy + 6, c.desc, { fontFamily: FONT, fontSize: '14px', color: '#f4ecd0', align: 'center', lineSpacing: 3, wordWrap: { width: w - 26, useAdvancedWrap: true } }).setOrigin(0.5, 0));
      const have = this.owned.get(id) ?? 0;
      items.push(this.add.text(cx, cy + h / 2 - 34, have ? `已擁有 ×${have}（可疊加）` : this.codex.has(id) ? '' : '新卡！', { fontFamily: FONT, fontSize: '12px', color: have ? '#cfc3a0' : '#7fffd4' }).setOrigin(0.5));
      items.push(this.add.text(cx, cy + h / 2 - 14, `[ ${i + 1} ]`, { fontFamily: FONT, fontSize: '15px', color: '#ffffff', fontStyle: 'bold' }).setOrigin(0.5));
      this.choiceCards.push({ bg, x: cx - w / 2, y: cy - h / 2, w, h, color: col });
    });
    items.push(this.add.text(400, 410, '點擊卡片，或按 1 / 2 / 3 選擇（選擇時遊戲暫停）', { fontFamily: FONT, fontSize: '15px', color: '#cfc3a0' }).setOrigin(0.5));
    this.choiceUi = this.add.container(0, 0, items).setDepth(60);
  }

  /** TAB = this run's cards + synergies; C = codex (圖鑑). Both pause the game. null closes. */
  private togglePanel(which: 'tab' | 'codex' | 'bag' | null): void {
    if (which && this.choice.open) return;
    if (which === 'bag' && (this.dead || this.won)) return;
    const wasTab = this.tabOpen, wasCodex = this.codexOpen, wasBag = this.bagOpen;
    this.tabOpen = which === 'tab' && !wasTab;
    this.codexOpen = which === 'codex' && !wasCodex;
    this.bagOpen = which === 'bag' && !wasBag;
    this.panelUi?.destroy();
    this.panelUi = null;
    if (!this.bagOpen) { this.bagSel = null; this.bagDrag = false; this.bagRects = []; this.bagInfo = null; }
    if (this.tabOpen) this.buildTabPanel();
    if (this.codexOpen) { if (!wasCodex) this.codexPage = 0; this.buildCodexPanel(); }
    if (this.bagOpen) this.buildBagPanel();
    if (this.tabOpen || this.codexOpen || this.bagOpen) { this.mouseDown = false; this.attackBuffer = 0; }
  }

  private buildTabPanel(): void {
    const items: Phaser.GameObjects.GameObject[] = [];
    items.push(this.add.rectangle(400, 240, 760, 440, 0x0c0814, 0.95).setStrokeStyle(3, 0xc9a24a));
    items.push(this.add.text(400, 40, '本局的書頁卡', { fontFamily: FONT, fontSize: '22px', color: '#f4d35e', fontStyle: 'bold' }).setOrigin(0.5));
    items.push(this.add.text(400, 68, `武器：${this.weaponName(this.weaponId)}    墨錠 ${this.gold}    擊倒 ${this.kills}    翻滾次數 ${this.stats.dodgeCharges}    護盾 ${this.shield}`, { fontFamily: FONT, fontSize: '14px', color: '#cfc3a0' }).setOrigin(0.5));
    const owned = [...this.owned.entries()];
    if (!owned.length) items.push(this.add.text(400, 130, '還沒有書頁卡。清除戰鬥房、寶物房與守門者可以拿到。', { fontFamily: FONT, fontSize: '15px', color: '#8a7a9a' }).setOrigin(0.5));
    owned.forEach(([id, n], i) => {
      const c = cardById(id)!;
      const col = i % 2, row = Math.floor(i / 2);
      const x = 40 + col * 370, y = 94 + row * 26;
      items.push(this.add.text(x, y, `${c.icon} ${c.name}${n > 1 ? ` ×${n}` : ''}`, { fontFamily: FONT, fontSize: '14px', color: RARITY_CSS[c.rarity], fontStyle: 'bold' }));
      items.push(this.add.text(x + 120, y + 1, c.desc, { fontFamily: FONT, fontSize: '12px', color: '#f4ecd0', fixedWidth: 240 }).setCrop(0, 0, 240, 20));
    });
    const sy = 94 + Math.max(1, Math.ceil(owned.length / 2)) * 26 + 14;
    items.push(this.add.text(40, sy, '組合效果', { fontFamily: FONT, fontSize: '16px', color: '#f4d35e', fontStyle: 'bold' }));
    SYNERGIES.forEach((syn, i) => {
      const on = this.stats.synergies.includes(syn.id);
      const need = syn.requires.map((g) => g.map((id) => cardById(id)?.name ?? id).join(' 或 ')).join(' + ');
      items.push(this.add.text(40, sy + 26 + i * 22, `${on ? '●' : '○'} ${syn.name}：${syn.desc}（${need}）`, { fontFamily: FONT, fontSize: '13px', color: on ? '#7fffd4' : '#7a6e88' }));
    });
    items.push(this.add.text(400, 446, 'TAB / Esc 關閉    C 圖鑑', { fontFamily: FONT, fontSize: '13px', color: '#cfc3a0' }).setOrigin(0.5));
    this.panelUi = this.add.container(0, 0, items).setDepth(62);
  }

  private setCodexPage(n: number): void {
    const pages = 4;
    this.codexPage = ((n % pages) + pages) % pages;
    if (this.codexOpen) { this.panelUi?.destroy(); this.panelUi = null; this.buildCodexPanel(); }
  }

  private codexClick(): void {
    const w = this.cursorWorld;
    const t = w ? this.codexTabs.find((q) => w.x >= q.x && w.x <= q.x + q.w && w.y >= q.y && w.y <= q.y + q.h) : undefined;
    if (t) this.setCodexPage(t.page);
  }

  private buildCodexPanel(): void {
    const items: Phaser.GameObjects.GameObject[] = [];
    items.push(this.add.rectangle(400, 240, 780, 460, 0x0c0814, 0.96).setStrokeStyle(3, 0xc9a24a));
    const got = CARDS.filter((c) => this.codex.has(c.id)).length;
    const wGot = WEAPON_IDS.filter((w) => this.weaponsSeen.has(w)).length;
    items.push(this.add.text(30, 14, `圖鑑  卡片 ${got}/${CARDS.length}  武器 ${wGot}/${WEAPON_IDS.length}`, { fontFamily: FONT, fontSize: '16px', color: '#f4d35e', fontStyle: 'bold' }));
    const tabs = ['卡片 1/2', '卡片 2/2', '武器', '狀態・陷阱'];
    this.codexTabs = [];
    tabs.forEach((label, i) => {
      const w = 104, x = 784 - (tabs.length - i) * (w + 6) + 6, y = 10, on = i === this.codexPage;
      items.push(this.add.rectangle(x + w / 2, y + 13, w, 26, on ? 0x2a2040 : 0x15101f, 1).setStrokeStyle(on ? 3 : 2, on ? 0xf4d35e : 0x5a4a6a));
      items.push(this.add.text(x + w / 2, y + 13, label, { fontFamily: FONT, fontSize: '14px', color: on ? '#f4d35e' : '#a898b8', fontStyle: on ? 'bold' : 'normal' }).setOrigin(0.5));
      this.codexTabs.push({ page: i, x, y, w, h: 26 });
    });
    if (this.codexPage >= 2) { this.buildCodexExtra(items); this.panelUi = this.add.container(0, 0, items).setDepth(62); return; }
    const cols = 5, cw = 150, ch = 124, per = 15, first = this.codexPage * per;
    CARDS.slice(first, first + per).forEach((c, k) => {
      const i = k;
      const x = 400 - (cols * cw) / 2 + (i % cols) * cw + 4, y = 50 + Math.floor(i / cols) * ch;
      const known = this.codex.has(c.id);
      const col = known ? RARITY_COLOR[c.rarity] : 0x3a3248;
      items.push(this.add.rectangle(x + (cw - 8) / 2, y + (ch - 8) / 2, cw - 8, ch - 8, 0x1c1528, 1).setStrokeStyle(2, col));
      if (known) {
        items.push(this.add.text(x + 6, y + 4, `${c.icon} ${c.name}`, { fontFamily: FONT, fontSize: '13px', color: RARITY_CSS[c.rarity], fontStyle: 'bold' }));
        items.push(this.add.text(x + 6, y + 26, c.desc, { fontFamily: FONT, fontSize: '12px', color: '#e8dcc0', lineSpacing: 2, wordWrap: { width: cw - 20, useAdvancedWrap: true } }).setCrop(0, 0, cw - 20, 86));
      } else {
        items.push(this.add.text(x + (cw - 8) / 2, y + (ch - 8) / 2, '？？？', { fontFamily: FONT, fontSize: '18px', color: '#5a5070' }).setOrigin(0.5));
      }
    });
    items.push(this.add.text(400, 458, '←/→ 或 A/D 換頁    C / Esc 關閉    圖鑑存在這台電腦的瀏覽器裡，死亡重來也不會消失', { fontFamily: FONT, fontSize: '13px', color: '#cfc3a0' }).setOrigin(0.5));
    this.panelUi = this.add.container(0, 0, items).setDepth(62);
  }

  /** Codex pages 3 and 4: weapons you have held, and a legend of statuses and traps. */
  private buildCodexExtra(items: Phaser.GameObjects.GameObject[]): void {
    const txt = (x: number, y: number, s: string, size: number, color: string, extra: Phaser.Types.GameObjects.Text.TextStyle = {}) =>
      items.push(this.add.text(x, y, s, { fontFamily: FONT, fontSize: `${size}px`, color, ...extra }));
    if (this.codexPage === 2) {
      const kindName: Record<string, string> = { melee: '近戰', ranged: '遠程', lob: '拋擲', throw: '迴旋' };
      WEAPON_IDS.forEach((id, i) => {
        const col = i % 2, row = Math.floor(i / 2), x = 22 + col * 384, y = 50 + row * 100, known = this.weaponsSeen.has(id);
        const wd = this.tuning.weapons[id], info = WEAPON_INFO.find((w) => w.id === id)!;
        const c = cssToInt(wd.color);
        items.push(this.add.rectangle(x + 186, y + 46, 372, 94, 0x1c1528, 1).setStrokeStyle(2, known ? c : 0x3a3248));
        if (!known) { items.push(this.add.text(x + 186, y + 46, '？？？', { fontFamily: FONT, fontSize: '18px', color: '#5a5070' }).setOrigin(0.5)); return; }
        txt(x + 8, y + 4, `${info.icon} ${wd.name}`, 15, wd.color, { fontStyle: 'bold' });
        txt(x + 150, y + 6, `${kindName[wd.kind]}・右鍵：${wd.secondary.name}${id === this.weaponId ? '（持有中）' : ''}`, 12, '#a898b8');
        items.push(this.add.text(x + 8, y + 23, info.desc, { fontFamily: FONT, fontSize: '12px', color: '#e8dcc0', lineSpacing: 0, wordWrap: { width: 354, useAdvancedWrap: true } }).setCrop(0, 0, 354, 33));
        items.push(this.add.text(x + 8, y + 58, info.sec, { fontFamily: FONT, fontSize: '12px', color: '#9fe8ff', lineSpacing: 0, wordWrap: { width: 354, useAdvancedWrap: true } }).setCrop(0, 0, 354, 33));
      });
      txt(30, 458, '←/→ 換頁    C / Esc 關閉    武器：踩上起始房台座、或在寶物房撿到後就會記錄在這裡', 13, '#cfc3a0');
      return;
    }
    const src: Record<string, string> = {
      burn: '來源：火墨噴口、餘燼抄寫員的火彈（第 3 層）、炸彈爆炸（第 4 層）。翻滾可撲滅',
      poison: '來源：蠹蟲接觸（第 3 層起）、毒墨池。每 1.6 秒 1 傷害；再中毒會疊層（最多 3），每層多撐 1.6 秒',
      slow: '來源：墨池、吐墨敵人的墨彈。移動速度 ×0.6',
      stun: '來源：守門者與館長的重壓。0.45 秒，之後 1.5 秒免疫',
      bleed: '來源：衝鋒書的撞擊（第 4 層起）。每走 300 像素受 1 傷害',
      weaken: '來源：書架砲台的金彈。造成的傷害 ×0.7',
      fatigue: '來源：館長的彈幕環。體力回復 ×0.4',
    };
    txt(22, 44, '異常狀態（頭上與左上角有圖示與倒數）', 14, '#f4d35e', { fontStyle: 'bold' });
    STATUS_DEFS.forEach((s, i) => {
      const y = 70 + i * 54;
      items.push(this.add.rectangle(34, y + 12, 22, 22, 0x1c1528, 1).setStrokeStyle(2, s.color));
      items.push(this.add.text(34, y + 12, s.icon, { fontFamily: FONT, fontSize: '14px', color: s.css, fontStyle: 'bold' }).setOrigin(0.5));
      txt(54, y, `${s.name}`, 14, s.css, { fontStyle: 'bold' });
      items.push(this.add.text(104, y + 1, s.desc, { fontFamily: FONT, fontSize: '12px', color: '#e8dcc0', wordWrap: { width: 270, useAdvancedWrap: true } }).setCrop(0, 0, 270, 18));
      items.push(this.add.text(54, y + 19, src[s.id], { fontFamily: FONT, fontSize: '11px', color: '#9a8aa8', wordWrap: { width: 330, useAdvancedWrap: true } }).setCrop(0, 0, 330, 30));
    });
    txt(408, 44, '陷阱（先看到紅色警告，再造成傷害）', 14, '#f4d35e', { fontStyle: 'bold' });
    TRAP_INFO.forEach((tr, i) => {
      const y = 70 + i * 66;
      items.push(this.add.rectangle(560, y + 28, 372, 60, 0x1c1528, 1).setStrokeStyle(2, 0x6b5a8a));
      txt(382 + 22, y + 2, `${tr.name}`, 14, '#ffb070', { fontStyle: 'bold' });
      txt(520, y + 4, `第 ${tr.from} 層起`, 12, '#a898b8');
      items.push(this.add.text(404, y + 22, tr.desc, { fontFamily: FONT, fontSize: '12px', color: '#e8dcc0', lineSpacing: 1, wordWrap: { width: 350, useAdvancedWrap: true } }).setCrop(0, 0, 350, 38));
    });
    txt(408, 342, '對付的方法', 14, '#f4d35e', { fontStyle: 'bold' });
    items.push(this.add.text(408, 364, '・解毒書籤：清除燃燒／墨毒／流血\n・淨化墨水：清除全部，之後 3 秒免疫新狀態\n・防蠹書套（卡片）：狀態持續時間 −40%\n・翻滾的無敵時間可以穿過陷阱，也會撲滅火焰\n・陷阱也會傷敵人：把他們引過去', { fontFamily: FONT, fontSize: '12px', color: '#e8dcc0', lineSpacing: 4 }));
    txt(30, 458, '←/→ 換頁    C / Esc 關閉', 13, '#cfc3a0');
  }

  /** HUD: owned cards as small icons along the bottom-left; hover for a tooltip. */
  private rebuildCardIcons(): void {
    this.cardIcons.forEach((o) => o.destroy());
    this.cardIcons = [];
    this.cardIconRects = [];
    if (!this.tooltip) return;
    let i = 0;
    for (const [id, n] of this.owned) {
      const c = cardById(id);
      if (!c) continue;
      const x = 12 + i * 26, y = 452;
      const col = RARITY_COLOR[c.rarity];
      this.cardIcons.push(this.add.rectangle(x + 11, y + 11, 22, 22, 0x1c1528, 0.95).setStrokeStyle(2, col).setDepth(20));
      this.cardIcons.push(this.add.text(x + 11, y + 11, c.icon, { fontFamily: FONT, fontSize: '13px', color: RARITY_CSS[c.rarity] }).setOrigin(0.5).setDepth(21));
      if (n > 1) this.cardIcons.push(this.add.text(x + 21, y + 21, `${n}`, { fontFamily: 'monospace', fontSize: '10px', color: '#ffffff', backgroundColor: '#000000aa' }).setOrigin(1, 1).setDepth(22));
      this.cardIconRects.push({ id, x, y, w: 22, h: 22 });
      i++;
    }
  }

  /** Per-frame UI that also runs while paused: hover highlight on choice cards, HUD tooltips. */
  private renderUi(): void {
    if (this.quiet) return;
    const w = this.cursorWorld;
    this.choiceCards.forEach((c) => {
      const hover = !!w && w.x >= c.x && w.x <= c.x + c.w && w.y >= c.y && w.y <= c.y + c.h;
      c.bg.setStrokeStyle(hover ? 7 : 4, c.color).setFillStyle(hover ? 0x2a2040 : 0x1c1528, 1);
    });
    let tip = '';
    if (w && !this.isPaused()) {
      const r = this.cardIconRects.find((q) => w.x >= q.x && w.x <= q.x + q.w && w.y >= q.y && w.y <= q.y + q.h);
      if (r) { const c = cardById(r.id)!; tip = `${c.name}（${RARITY_LABEL[c.rarity]}）×${this.owned.get(r.id)}\n${c.desc}`; }
    }
    if (this.bagOpen && this.bagInfo) {
      const hov = w ? this.bagRects.find((q) => w.x >= q.x && w.x <= q.x + q.w && w.y >= q.y && w.y <= q.y + q.h) : undefined;
      const id = hov ? (hov.kind === 'stack' ? hov.id : this.hotbar[hov.i]) : this.bagSel;
      this.bagInfo.setText(id ? this.itemInfoText(id) : '把滑鼠移到道具上看說明；點選道具後按 1–4（或點下方快捷欄）指派');
    }
    this.tooltip.setVisible(!!tip);
    if (tip && w) this.tooltip.setText(tip).setPosition(Math.min(w.x + 12, 800 - this.tooltip.width - 4), Math.max(4, w.y - this.tooltip.height - 8));
  }

  private floatText(x: number, y: number, s: string, color: string): void {
    if (this.quiet) return;
    const t = this.add.text(x, y, s, { fontFamily: FONT, fontSize: '13px', color, fontStyle: 'bold', stroke: '#000000', strokeThickness: 3 }).setOrigin(0.5).setDepth(40);
    this.tweens.add({ targets: t, y: y - 18, alpha: 0, duration: 600, onComplete: () => t.destroy() });
  }

  private fxBurst(x: number, y: number, r: number, color: number): void {
    if (this.quiet) return;
    const c = this.add.circle(x, y, r, color, 0.35).setStrokeStyle(2, color, 0.9).setDepth(9);
    c.setScale(0.4);
    this.tweens.add({ targets: c, scale: 1, alpha: 0, duration: 240, onComplete: () => c.destroy() });
  }

  private nearestFloor(x: number, y: number): { x: number; y: number } {
    const c0 = Math.floor(x / TILE), r0 = Math.floor(y / TILE);
    for (let rad = 0; rad < 8; rad++) {
      for (let dr = -rad; dr <= rad; dr++) for (let dc = -rad; dc <= rad; dc++) {
        const c = c0 + dc, r = r0 + dr;
        if (c > 0 && r > 0 && c < COLS - 1 && r < ROWS - 1 && this.grid[r][c] === FLOOR) return { x: (c + 0.5) * TILE, y: (r + 0.5) * TILE };
      }
    }
    return { x: 12.5 * TILE, y: 7.5 * TILE };
  }

  /** Treasure rooms sometimes hold a different weapon (seeded). */
  private rollTreasureWeapon(roomId: number): void {
    const rng = rewardRng(this.seed, this.floor, roomId, 'weapon');
    if (rng() >= this.tuning.cards.treasureWeaponChance) return;
    let wpn = WEAPON_IDS[Math.floor(rng() * WEAPON_IDS.length)];
    if (wpn === this.weaponId) wpn = WEAPON_IDS[(WEAPON_IDS.indexOf(wpn) + 1) % WEAPON_IDS.length];
    const tm = markers(templateById(this.layout.rooms[roomId].templateId)!).find((m) => m.ch === 'T');
    if (!tm) return;
    this.groundWeapons.push({ roomId, x: (tm.c + 0.5) * TILE, y: (tm.r + 3.5) * TILE, weapon: wpn, armed: true });
  }

  private pedestalsHere(): Array<{ weapon: WeaponId; x: number; y: number }> {
    if (this.mode !== 'dungeon' || !this.layout || this.floor !== 1 || this.roomId !== this.layout.startId) return [];
    return [
      ...CORE_PEDESTALS.map((p) => ({ weapon: p.weapon, x: (p.c + 0.5) * TILE, y: (p.r + 0.5) * TILE })),
      ...this.extraPed.map((w, i) => ({ weapon: w, x: (EXTRA_PEDESTAL_COLS[i] + 0.5) * TILE, y: 11.5 * TILE })),
    ];
  }

  /** Two of the four newer weapons are on pedestals in the start room this run (seeded by the run seed). */
  private rollPedestalExtras(): WeaponId[] {
    const rng = rewardRng(this.seed, 0, 0, 'pedestals'), pool = [...EXTRA_WEAPONS], out: WeaponId[] = [];
    for (let i = 0; i < 2; i++) out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
    return out;
  }

  /** Card drops, ground weapons (swap: old one is dropped) and start-room weapon pedestals. */
  private checkPickups(): void {
    for (const d of [...this.itemDrops]) {
      if (d.roomId !== this.roomId || this.mode !== 'dungeon') continue;
      if (Math.hypot(d.x - this.px, d.y - this.py) >= this.tuning.items.pickupRadiusPx) continue;
      if (this.addItem(d.itemId, 1, true)) this.itemDrops = this.itemDrops.filter((q) => q !== d);
      else if (this.fullMsgCd <= 0) { this.fullMsgCd = 1500; this.floatText(this.px, this.py - 26, '背包已滿', '#ff8a7a'); this.beep(160, 120, 'sawtooth', 0.05); }
    }
    for (const d of [...this.drops]) {
      if (d.roomId !== this.roomId || this.mode !== 'dungeon') continue;
      if (Math.hypot(d.x - this.px, d.y - this.py) < 20) {
        this.drops = this.drops.filter((q) => q !== d);
        this.giveCard(d.cardId);
      }
    }
    for (const g of this.groundWeapons) {
      if (g.roomId !== this.roomId) continue;
      const near = Math.hypot(g.x - this.px, g.y - this.py) < 18;
      if (!near) { g.armed = true; continue; }
      if (g.armed && this.weaponId !== 'practice') {
        const old = this.weaponId;
        this.setWeapon(g.weapon, true);
        g.weapon = old;
        g.armed = false;
      }
    }
    for (const p of this.pedestalsHere()) {
      if (p.weapon !== this.weaponId && Math.abs(p.x - this.px) < 14 && Math.abs(p.y - this.py) < 14) this.setWeapon(p.weapon, true);
    }
  }

  private updatePlayerBolts(dt: number): void {
    for (const b of [...this.playerBolts]) {
      const total = Math.hypot(b.vx, b.vy) * dt;
      const steps = Math.max(1, Math.ceil(total / 4));
      let gone = false;
      for (let i = 0; i < steps && !gone; i++) {
        b.x += (b.vx * dt) / steps; b.y += (b.vy * dt) / steps;
        b.dist += total / steps;
        if (this.solidAt(b.x, b.y) || b.dist >= b.maxDist) { gone = true; break; }
        // first enemy touched (closest to the bolt if several overlap this step)
        let best: Enemy | null = null, bd = Infinity;
        for (const e of this.enemies) {
          if (e.spawnLeft > 0 || b.hit.has(e.id)) continue;
          const half = e.def.size / 2 + b.r;
          if (Math.abs(e.x - b.x) < half && Math.abs(e.y - b.y) < half) { const d = Math.hypot(e.x - b.x, e.y - b.y); if (d < bd) { bd = d; best = e; } }
        }
        if (best) {
          b.hit.add(best.id);
          this.attackHits++;
          const sp = Math.hypot(b.vx, b.vy) || 1;
          const sx = best.x, sy = best.y;
          this.hitEnemy(best, b.sw.damage, b.vx / sp, b.vy / sp, b.sw);
          this.hitStopLeft = Math.max(this.hitStopLeft, b.sw.hitStopMs);
          this.spawnHitSpark(sx, sy);
          if (b.pierce > 0) b.pierce--; else gone = true;
        }
      }
      if (gone) { b.obj.destroy(); this.playerBolts = this.playerBolts.filter((q) => q !== b); }
    }
  }

  // ------------------------------------------------------------------ floor traps (陷阱)

  private buildFloorTraps(id: number): void {
    this.floorTraps = []; this.arrows = [];
    if (this.mode !== 'dungeon' || this.layout.rooms[id].type !== 'combat') return;
    for (const s of planTraps(this.seed, this.floor, id, this.template, this.tuning.traps)) this.floorTraps.push(this.makeTrap(s, this.tuning.traps.graceMs + s.offset));
  }

  private makeTrap(s: TrapSpec, idleLen: number): FloorTrap {
    let lane: FloorTrap['lane'] = null;
    if (s.kind === 'plate' && s.shooter) {
      const dir = s.shooter.dir === 'e' ? 1 : -1, r = s.shooter.r;
      let c = s.shooter.c + dir;
      while (c > 0 && c < COLS - 1 && this.grid[r][c] !== WALL) c += dir;
      lane = { x0: dir > 0 ? (s.shooter.c + 1) * TILE : s.shooter.c * TILE, y0: (r + 0.5) * TILE, x1: dir > 0 ? c * TILE : (c + 1) * TILE, y1: (r + 0.5) * TILE, dir };
    }
    return { id: this.nextTrapId++, kind: s.kind, c: s.c, r: s.r, x: (s.c + 0.5) * TILE, y: (s.r + 0.5) * TILE, toxic: !!s.toxic, phase: 'idle', t: 0, idleLen, hit: new Set(), cd: 0, lane };
  }

  private spawnTrapAt(kind: TrapKind, c: number, r: number, o?: { toxic?: boolean; idleMs?: number; shooterDir?: 'e' | 'w' }): void {
    const dir = o?.shooterDir ?? 'e';
    const spec: TrapSpec = { kind, c, r, offset: 0, toxic: o?.toxic, shooter: kind === 'plate' ? { c: dir === 'e' ? 0 : COLS - 1, r, dir } : undefined };
    this.floorTraps.push(this.makeTrap(spec, o?.idleMs ?? 0));
  }

  private trapActive(tr: FloorTrap): boolean { return tr.phase === 'active'; }

  /** Phases: idle -> warn (visible telegraph, never skipped) -> active (damage) -> idle. Plates wait for something to step on them. */
  private updateFloorTraps(dtMs: number): void {
    const T = this.tuning.traps;
    for (const tr of this.floorTraps) {
      tr.t += dtMs; tr.cd = Math.max(0, tr.cd - dtMs);
      if (tr.kind === 'blade' || tr.kind === 'vent') {
        const cfg = tr.kind === 'blade' ? T.blade : T.vent;
        if (tr.phase === 'idle' && tr.t >= tr.idleLen) { tr.phase = 'warn'; tr.t = 0; }
        else if (tr.phase === 'warn' && tr.t >= cfg.warnMs) { tr.phase = 'active'; tr.t = 0; tr.hit.clear(); this.beep(tr.kind === 'blade' ? 260 : 150, 110, 'sawtooth', 0.03, 90); }
        else if (tr.phase === 'active' && tr.t >= cfg.activeMs) { tr.phase = 'idle'; tr.t = 0; tr.idleLen = cfg.idleMs; }
        if (tr.phase === 'active') this.trapDamage(tr);
      } else if (tr.kind === 'pool') {
        this.poolEffects(tr);
      } else if (tr.kind === 'plate') {
        if (tr.phase === 'idle' && tr.t >= tr.idleLen && this.plateStepped(tr)) { tr.phase = 'warn'; tr.t = 0; this.beep(420, 70, 'square', 0.03); }
        else if (tr.phase === 'warn' && tr.t >= T.plate.warnMs) {
          tr.phase = 'active'; tr.t = 0;
          if (tr.lane) this.arrows.push({ x: tr.lane.x0, y: tr.lane.y0, vx: tr.lane.dir * T.plate.arrowSpeed, vy: 0, hit: new Set() });
          this.beep(300, 90, 'sawtooth', 0.03, 180);
        } else if (tr.phase === 'active' && tr.t >= 250) { tr.phase = 'rest'; tr.t = 0; }
        else if (tr.phase === 'rest' && tr.t >= T.plate.rearmMs) { tr.phase = 'idle'; tr.t = 0; tr.idleLen = 0; }
      }
    }
    this.updateArrows(dtMs / 1000);
  }

  private plateStepped(tr: FloorTrap): boolean {
    if (Math.abs(this.px - tr.x) < 13 && Math.abs(this.py - tr.y) < 13) return true;
    return this.enemies.some((e) => e.spawnLeft <= 0 && Math.abs(e.x - tr.x) < 13 && Math.abs(e.y - tr.y) < 13);
  }

  /** Blade / vent damage while ACTIVE. Player goes through hurtPlayer (so dodge i-frames and shields work); enemies are hurt once per activation. */
  private trapDamage(tr: FloorTrap): void {
    const T = this.tuning.traps, vent = tr.kind === 'vent';
    const R = T.vent.radiusPx;
    const inside = (x: number, y: number, pad: number) => vent ? Math.hypot(x - tr.x, y - tr.y) < R + pad : Math.abs(x - tr.x) < 16 + pad && Math.abs(y - tr.y) < 16 + pad;
    if (!this.dead && inside(this.px, this.py, vent ? 4 : 2)) {
      if (this.hurtPlayer(tr.x, tr.y, vent ? T.damage.vent : T.damage.blade, null, vent ? { status: 'burn' } : undefined)) this.trapHits++;
    }
    for (const e of [...this.enemies]) {
      if (e.spawnLeft > 0 || tr.hit.has(e.id) || !inside(e.x, e.y, e.def.size / 4)) continue;
      tr.hit.add(e.id);
      this.damageEnemy(e, vent ? T.enemyDamage.vent : T.enemyDamage.blade, 0, 0, 0, 80);
      if (vent) this.applyEnemyStatus(e, 'burn', 2000, 1);
      this.spawnHitSpark(e.x, e.y);
    }
  }

  private poolEffects(tr: FloorTrap): void {
    const T = this.tuning.traps;
    const inP = (x: number, y: number) => Math.abs(x - tr.x) < 16 && Math.abs(y - tr.y) < 16;
    const tick = tr.toxic && tr.cd <= 0;
    if (!this.dead && inP(this.px, this.py)) {
      if (tr.toxic) { if (tick) this.inflictPlayer('poison'); } else this.inflictPlayer('slow', T.pool.slowMs);
    }
    for (const e of [...this.enemies]) {
      if (e.spawnLeft > 0 || !inP(e.x, e.y)) continue;
      if (tr.toxic) { if (tick) this.applyEnemyStatus(e, 'poison'); } else this.applyEnemyStatus(e, 'slow', T.pool.slowMs);
    }
    if (tick) tr.cd = T.pool.toxicTickMs;
  }

  private updateArrows(dt: number): void {
    const T = this.tuning.traps, half = this.tuning.player.size / 2 + T.plate.arrowRadius - 3;
    for (const a of [...this.arrows]) {
      a.x += a.vx * dt; a.y += a.vy * dt;
      let gone = this.solidAt(a.x, a.y);
      if (!gone && !this.dead && Math.abs(a.x - this.px) < half && Math.abs(a.y - this.py) < half) {
        if (this.hurtPlayer(a.x - a.vx * 0.05, a.y - a.vy * 0.05, T.damage.arrow, null)) { this.trapHits++; gone = true; }
      }
      for (const e of [...this.enemies]) {
        if (e.spawnLeft > 0 || a.hit.has(e.id)) continue;
        if (Math.abs(e.x - a.x) < e.def.size / 2 + T.plate.arrowRadius && Math.abs(e.y - a.y) < e.def.size / 2 + T.plate.arrowRadius) {
          a.hit.add(e.id);
          this.damageEnemy(e, T.enemyDamage.arrow, Math.sign(a.vx), 0, 60, 80);
          this.spawnHitSpark(e.x, e.y);
        }
      }
      if (gone) this.arrows = this.arrows.filter((q) => q !== a);
    }
  }

  private updateTraps(dtMs: number): void {
    const s = this.stats;
    const ignite = s.synergies.includes('ignite_trap');
    for (const tr of [...this.traps]) {
      tr.left -= dtMs;
      tr.tick -= dtMs;
      if (tr.tick <= 0) {
        tr.tick += s.trapTick;
        for (const e of [...this.enemies]) {
          if (e.spawnLeft > 0 || Math.hypot(e.x - tr.x, e.y - tr.y) > tr.r + e.def.size / 2) continue;
          if (ignite) this.applyBurn(e, Math.max(1, s.burnDps), Math.max(2000, s.burnMs));
          if (s.soakMs > 0) this.applyEnemyStatus(e, 'slow', s.soakMs, s.soakSlow);
          this.damageEnemy(e, s.trapDmg * s.dmgMult, 0, 0, 0, 0);
        }
      }
      if (tr.left <= 0) this.traps = this.traps.filter((q) => q !== tr);
    }
  }

  private spawnHitSpark(x: number, y: number): void {
    const spark = this.add.star(x, y, 6, 4, 12, 0xfff3b0, 1).setDepth(9);
    this.tweens.add({ targets: spark, scale: 2.2, alpha: 0, angle: 40, duration: 180, onComplete: () => spark.destroy() });
  }

  /**
   * Aim indicator (always while alive): small arc + arrow around the player pointing at the cursor, tinted per weapon
   * (墨水筆 adds a dotted aim line). Swing: crescent sweeping through the attack arc; each weapon looks different.
   */
  private drawAimAndSlash(): void {
    const g = this.aimGfx.clear();
    const sg = this.slashGfx.clear();
    if (this.dead || this.won) return;
    const a = Math.atan2(this.aim.y, this.aim.x);
    const r = this.tuning.player.size / 2 + 12 + (this.heroActive ? 8 : 0);   // art only: keep the aim arrow clear of the hero's quill
    const ready = this.attackCd <= 0;
    const wcol = this.weaponColor();
    const col = ready ? wcol : 0x5a7a72;
    const span = Phaser.Math.DegToRad(this.weaponId === 'tome' ? 52 : 34);
    g.lineStyle(this.weaponId === 'tome' ? 4 : 3, col, ready ? 0.95 : 0.6);
    g.beginPath();
    g.arc(this.px, this.py, r, a - span, a + span, false);
    g.strokePath();
    const tip = r + 10;
    g.fillStyle(col, ready ? 0.95 : 0.6);
    g.fillTriangle(
      this.px + Math.cos(a) * tip, this.py + Math.sin(a) * tip,
      this.px + Math.cos(a - 0.24) * (r + 1), this.py + Math.sin(a - 0.24) * (r + 1),
      this.px + Math.cos(a + 0.24) * (r + 1), this.py + Math.sin(a + 0.24) * (r + 1),
    );
    if (this.weaponId === 'pen') {
      for (let d = tip + 8; d < tip + 70; d += 10) g.fillStyle(col, 0.5).fillCircle(this.px + Math.cos(a) * d, this.py + Math.sin(a) * d, 1.5);
    } else if (this.weaponId === 'boomerang') {
      const reach = this.tuning.weapons.boomerang.rangePx * this.stats.rangeMult;
      for (let d = tip + 8; d < reach; d += 14) g.fillStyle(col, 0.4).fillCircle(this.px + Math.cos(a) * d, this.py + Math.sin(a) * d, 1.6);
    } else if (this.weaponId === 'staff') {
      // landing reticle: where the ink ball will come down (solid = impact, dotted = the puddle it leaves)
      const w = this.tuning.weapons.staff, tg = this.lobTarget(w.rangePx);
      g.lineStyle(2, col, 0.75).strokeCircle(tg.x, tg.y, w.impactRadiusPx ?? 34);
      for (let k = 0; k < 18; k++) { const aa = (k / 18) * Math.PI * 2; g.fillStyle(col, 0.45).fillCircle(tg.x + Math.cos(aa) * (w.puddle?.radiusPx ?? 42), tg.y + Math.sin(aa) * (w.puddle?.radiusPx ?? 42), 1.5); }
      for (let d = tip + 8; d < Math.hypot(tg.x - this.px, tg.y - this.py) - 6; d += 12) g.fillStyle(col, 0.35).fillCircle(this.px + Math.cos(a) * d, this.py + Math.sin(a) * d, 1.4);
    }
    // quill combo pips under the player
    if (this.weaponId === 'quill' && this.comboStep >= 0 && this.sinceSwing < this.curSwing.cooldownMs + (this.tuning.weapons.quill.combo?.windowMs ?? 0)) {
      for (let i = 0; i < 3; i++) g.fillStyle(i <= this.comboStep ? 0xbfe8ff : 0x3a4a58, 1).fillRect(this.px - 10 + i * 8, this.py + 15, 5, 3);
    }

    if (this.attackSwing <= 0) return;
    const prog = 1 - this.attackSwing / this.attackSwingTotal; // 0 -> 1
    const sa = Math.atan2(this.attackDir.y, this.attackDir.x);
    const alpha = prog < 0.7 ? 1 : 1 - (prog - 0.7) / 0.3;
    if (this.weaponId === 'pen' || this.weaponId === 'staff' || this.weaponId === 'boomerang') {
      // muzzle splash at the nib / staff head / throwing hand
      const mx = this.px + Math.cos(sa) * 16, my = this.py + Math.sin(sa) * 16;
      const c1 = this.weaponId === 'pen' ? 0x9fe8ff : wcol, c2 = this.weaponId === 'pen' ? 0x5b3fa0 : 0xffffff;
      sg.fillStyle(c1, 0.7 * alpha).fillCircle(mx, my, 4 + 6 * prog);
      sg.lineStyle(2, c2, alpha).strokeCircle(mx, my, 6 + 8 * prog);
      return;
    }
    if (this.weaponId === 'whip') {
      // the lash cracks outward in a wave; the bright last stretch is the sweet spot (+50% damage)
      const w = this.tuning.weapons.whip, len = w.rangePx * this.stats.rangeMult, ext = Math.min(1, prog * 2.4), n = 16;
      const ux = Math.cos(sa), uy = Math.sin(sa);
      const pt = (i: number) => { const t = (i / n) * ext, wob = Math.sin(t * 9 - prog * 14) * 9 * t * (1 - 0.5 * ext); return { x: this.px + ux * len * t - uy * wob, y: this.py + uy * len * t + ux * wob, t }; };
      for (let pass = 0; pass < 2; pass++) {
        sg.lineStyle(pass ? 5 : 3, pass ? 0xfff0f4 : 0xe86a8a, alpha);
        sg.beginPath();
        let started = false;
        for (let i = 0; i <= n; i++) { const p = pt(i); if (pass && p.t < (w.tipFrac ?? 0.7)) continue; if (!started) { sg.moveTo(p.x, p.y); started = true; } else sg.lineTo(p.x, p.y); }
        sg.strokePath();
      }
      const tp = pt(n);
      sg.fillStyle(0xffffff, alpha).fillCircle(tp.x, tp.y, 4);
      return;
    }
    const sw = this.curSwing;
    const half = Phaser.Math.DegToRad(sw.arcDeg / 2);
    const lead = sa - half + 2 * half * Math.min(1, prog * 1.3);
    const trail = this.weaponId === 'tome' ? 120 : 70;
    const tail = Math.max(sa - half, lead - Phaser.Math.DegToRad(trail));
    const outer = sw.rangePx * this.stats.rangeMult;
    const finisher = this.weaponId === 'quill' && this.comboStep === 2;
    let inner = this.tuning.player.size / 2 + 4, fill = 0xfff6d8, edge = 0xffffff, lw = 3;
    if (this.weaponId === 'scissors') { inner = outer - 12; fill = 0xe8f2ff; edge = 0xffffff; lw = 2; }
    if (this.weaponId === 'quill') { inner = outer - (finisher ? 22 : 12); fill = finisher ? 0xffe9a8 : 0xbfe8ff; edge = finisher ? 0xfff2c0 : 0xe8f8ff; lw = finisher ? 4 : 2; }
    if (this.weaponId === 'tome') { fill = 0xd9a441; edge = 0x6b3d12; lw = 6; }
    sg.fillStyle(fill, (this.weaponId === 'tome' ? 0.6 : 0.75) * alpha);
    sg.beginPath();
    sg.arc(this.px, this.py, outer, tail, lead, false);
    sg.arc(this.px, this.py, inner, lead, tail, true);
    sg.closePath();
    sg.fillPath();
    sg.lineStyle(lw, edge, alpha);
    sg.beginPath();
    sg.arc(this.px, this.py, outer, tail, lead, false);
    sg.strokePath();
    if (finisher) {
      sg.lineStyle(2, 0xffffff, alpha);
      sg.beginPath();
      sg.arc(this.px, this.py, outer + 6, tail, lead, false);
      sg.strokePath();
    }
    if (this.weaponId === 'tome') {
      // the book itself at the leading edge
      const bx = this.px + Math.cos(lead) * (outer - 12), by = this.py + Math.sin(lead) * (outer - 12);
      sg.fillStyle(0x7a3e1a, alpha).fillRect(bx - 9, by - 11, 18, 22);
      sg.lineStyle(2, 0xf0c060, alpha).strokeRect(bx - 9, by - 11, 18, 22);
    }
  }

  private weaponColor(): number {
    const id = this.weaponId;
    if (id === 'tome') return 0xf0c060;
    if (id === 'pen') return 0xb89cff;
    if (id === 'quill' || id === 'practice') return 0x7fffd4;
    return cssToInt(this.tuning.weapons[id].color);
  }

  /** A little spinning book (boomerang / page whirl). */
  private drawBook(g: Phaser.GameObjects.Graphics, x: number, y: number, ang: number): void {
    const c = Math.cos(ang), s = Math.sin(ang);
    const pts = (hw: number, hh: number) => [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([px, py]) => ({ x: x + px * c - py * s, y: y + px * s + py * c })) as Phaser.Math.Vector2[];
    g.fillStyle(0xb8782a, 1).fillPoints(pts(7, 9), true);
    g.lineStyle(2, 0xffe08a, 1).strokePoints(pts(7, 9), true);
    g.fillStyle(0xf4ecd0, 1).fillPoints(pts(2, 7).map((p) => ({ x: p.x + c * 3, y: p.y + s * 3 })) as Phaser.Math.Vector2[], true);
  }

  /** Small weapon glyphs for pedestals / ground drops. */
  private drawWeaponGlyph(g: Phaser.GameObjects.Graphics, id: WeaponId, x: number, y: number): void {
    if (id === 'quill') {
      g.lineStyle(3, 0xe8f4ff, 1).lineBetween(x - 9, y + 9, x + 8, y - 8);
      g.fillStyle(0xbfe8ff, 1).fillTriangle(x + 9, y - 10, x + 1, y - 4, x + 5, y - 1);
    } else if (id === 'tome') {
      g.fillStyle(0x7a3e1a, 1).fillRect(x - 10, y - 12, 20, 24);
      g.lineStyle(2, 0xf0c060, 1).strokeRect(x - 10, y - 12, 20, 24);
      g.fillStyle(0xf4ecd0, 1).fillRect(x + 6, y - 10, 3, 20);
    } else if (id === 'whip') {
      g.fillStyle(0x6a3a1a, 1).fillRect(x - 12, y + 4, 6, 7);
      g.lineStyle(3, 0xe86a8a, 1).lineBetween(x - 9, y + 5, x - 3, y + 1).lineBetween(x - 3, y + 1, x + 3, y - 4).lineBetween(x + 3, y - 4, x + 9, y - 10);
      g.fillStyle(0xffffff, 1).fillCircle(x + 9, y - 10, 2.5);
    } else if (id === 'scissors') {
      g.lineStyle(3, 0xe8f2ff, 1).lineBetween(x - 7, y - 11, x + 5, y + 3).lineBetween(x + 7, y - 11, x - 5, y + 3);
      g.lineStyle(2, 0xc8d4e0, 1).strokeCircle(x - 6, y + 8, 3.5).strokeCircle(x + 6, y + 8, 3.5);
    } else if (id === 'staff') {
      g.lineStyle(3, 0x8a5a2a, 1).lineBetween(x - 7, y + 12, x + 4, y - 7);
      g.fillStyle(0xf4ecd0, 1).fillRect(x - 1, y - 14, 14, 8);
      g.fillStyle(0x58c4a8, 1).fillCircle(x - 1, y - 10, 3).fillCircle(x + 13, y - 10, 3);
    } else if (id === 'boomerang') {
      g.fillStyle(0xb8782a, 1).fillRect(x - 9, y - 10, 18, 20);
      g.lineStyle(2, 0xe8b04a, 1).strokeRect(x - 9, y - 10, 18, 20);
      g.fillStyle(0xf4ecd0, 1).fillRect(x + 5, y - 8, 3, 16);
      g.lineStyle(2, 0xffffff, 0.9).beginPath().arc(x, y, 14, -0.4, 1.6, false).strokePath();
    } else {
      g.fillStyle(0x2b1b55, 1).fillRect(x - 3, y - 11, 6, 18);
      g.fillStyle(0x9fe8ff, 1).fillTriangle(x - 3, y + 7, x + 3, y + 7, x, y + 13);
      g.fillStyle(0xb89cff, 1).fillRect(x - 3, y - 11, 6, 3);
    }
  }

  /** Per-frame world FX: ink traps, enemy statuses, player-bolt trails, shield ring, pickups. */
  private drawFx(): void {
    const g = this.fxGfx.clear();
    const ignite = this.stats.synergies.includes('ignite_trap');
    for (const tr of this.traps) {
      const k = Math.max(0, tr.left / tr.total);
      g.fillStyle(0x1a0f2e, 0.55 + 0.25 * k).fillEllipse(tr.x, tr.y, tr.r * 2, tr.r * 1.5);
      g.lineStyle(2, ignite ? 0xff8a00 : 0x6b4ad8, 0.5 + 0.5 * k).strokeEllipse(tr.x, tr.y, tr.r * 2, tr.r * 1.5);
    }
    const now = this.time.now;
    // scroll-staff puddles (under everything), landing markers and the ink ball in flight
    for (const p of this.puddles) {
      const k = Math.max(0, p.left / p.total), poison = p.def.status === 'poison';
      g.fillStyle(poison ? 0x1f5a1c : 0x1a5a50, 0.4 + 0.25 * k).fillEllipse(p.x, p.y, p.r * 2, p.r * 1.6);
      g.lineStyle(2, poison ? 0x7ad33a : 0x58c4a8, 0.4 + 0.6 * k).strokeEllipse(p.x, p.y, p.r * 2, p.r * 1.6);
      for (let i = 0; i < 4; i++) { const ph = (now / 800 + i * 0.25) % 1; g.fillStyle(poison ? 0xc8ff9a : 0xbfffe8, 0.55 * (1 - ph)).fillCircle(p.x + Math.cos(i * 1.9) * p.r * 0.55, p.y + Math.sin(i * 2.3) * p.r * 0.35 - ph * 9, 2); }
    }
    for (const l of this.lobs) {
      const k = Math.min(1, l.t / l.total), col = l.big ? 0x7ad33a : 0x58c4a8;
      g.lineStyle(2, col, 0.8).strokeCircle(l.x1, l.y1, l.rad);
      g.fillStyle(col, 0.1 + 0.22 * k).fillCircle(l.x1, l.y1, l.rad * (0.35 + 0.65 * k));
      const bx = l.x0 + (l.x1 - l.x0) * k, by = l.y0 + (l.y1 - l.y0) * k, hgt = Math.sin(k * Math.PI) * 54;
      g.fillStyle(0x000000, 0.3).fillEllipse(bx, by, 10, 5);
      g.fillStyle(l.big ? 0x2a5a20 : 0x1a4a40, 1).fillCircle(bx, by - hgt, l.big ? 8 : 6).lineStyle(2, col, 1).strokeCircle(bx, by - hgt, l.big ? 8 : 6);
    }
    for (const b of this.booms) { g.lineStyle(2, 0xe8b04a, 0.35).strokeCircle(b.x, b.y, 12); this.drawBook(g, b.x, b.y, b.spin); }
    for (const bk of this.whirlBooks()) this.drawBook(g, bk.x, bk.y, this.time.now / 60);
    if (this.whirl) g.lineStyle(1, 0xe8b04a, 0.25).strokeCircle(this.px, this.py, this.whirl.orbit);
    this.slashFx = this.slashFx.filter((s) => now - s.born < s.ms);
    for (const s of this.slashFx) {
      const k = (now - s.born) / s.ms, al = 1 - k;
      if (s.arc > 0) {
        g.fillStyle(s.color, 0.3 * al).beginPath().arc(this.px, this.py, s.r1, s.a - s.arc / 2, s.a + s.arc / 2, false).arc(this.px, this.py, s.r0, s.a + s.arc / 2, s.a - s.arc / 2, true).closePath().fillPath();
        g.lineStyle(s.w, s.color, al).beginPath().arc(this.px, this.py, s.r1, s.a - s.arc / 2, s.a + s.arc / 2, false).strokePath();
      } else {
        const ux = Math.cos(s.a), uy = Math.sin(s.a), len = s.r1 * Math.min(1, k * 3);
        g.lineStyle(s.w, s.color, al).lineBetween(this.px + ux * s.r0, this.py + uy * s.r0, this.px + ux * len, this.py + uy * len);
        g.fillStyle(0xffffff, al).fillCircle(this.px + ux * len, this.py + uy * len, s.w);
      }
    }
    for (const b of this.playerBolts) {
      const sp = Math.hypot(b.vx, b.vy) || 1;
      g.lineStyle(3, 0x6b4ad8, 0.55).lineBetween(b.x, b.y, b.x - (b.vx / sp) * 16, b.y - (b.vy / sp) * 16);
    }
    if (this.shield > 0 && !this.dead) {
      g.lineStyle(2, 0x7fe8ff, 0.5 + 0.3 * Math.sin(now / 160)).strokeCircle(this.px, this.py, 17);
    }
    // enemy telegraphs: red, fill grows until the attack lands
    for (const e of this.enemies) {
      const t = e.tele;
      if (!t) continue;
      const k = Math.min(1, t.k);
      const flash = this.teleFlash(t), blink = flash && Math.floor(now / 45) % 2 === 0;
      if (t.kind === 'circle') {
        g.fillStyle(0xff3a2a, 0.12 + 0.28 * k).fillCircle(t.x, t.y, t.r * (0.35 + 0.65 * k));
        g.lineStyle(3, 0xff4a3d, 0.6 + 0.4 * k).strokeCircle(t.x, t.y, t.r);
        if (flash) { g.fillStyle(0xffffff, blink ? 0.45 : 0.2).fillCircle(t.x, t.y, t.r); g.lineStyle(3, 0xffffff, 0.95).strokeCircle(t.x, t.y, t.r); }
      } else {
        for (const a of t.angles) {
          const ux = Math.cos(a), uy = Math.sin(a), x0 = e.x, y0 = e.y;
          g.lineStyle(Math.max(2, t.w), 0xff4a3d, 0.28).lineBetween(x0, y0, x0 + ux * t.len, y0 + uy * t.len);
          g.lineStyle(Math.max(2, t.w), 0xff4a3d, 0.5 + 0.5 * k).lineBetween(x0, y0, x0 + ux * t.len * k, y0 + uy * t.len * k);
          if (flash) g.lineStyle(Math.max(2, t.w), 0xffffff, blink ? 0.95 : 0.55).lineBetween(x0, y0, x0 + ux * t.len, y0 + uy * t.len);
        }
      }
    }
    for (const e of this.enemies) {
      if (e.def.behavior !== 'guardian' || e.spawnLeft > 0 || this.tuning.feel.boss.bar) continue;
      const w = 64, f = Math.max(0, e.hp / e.maxHp);
      g.fillStyle(0x000000, 0.7).fillRect(e.x - w / 2 - 1, e.y - e.def.size / 2 - 12, w + 2, 7);
      g.fillStyle(e.phase2 ? 0xff3a5a : 0xd0463c, 1).fillRect(e.x - w / 2, e.y - e.def.size / 2 - 11, w * f, 5);
    }
    // expanding rings (slam shockwaves, blasts)
    this.rings = this.rings.filter((r) => now - r.born < r.ms);
    for (const r of this.rings) {
      const k = (now - r.born) / r.ms, rad = r.r0 + (r.r1 - r.r0) * k;
      g.lineStyle(4, r.color, 1 - k).strokeCircle(r.x, r.y, rad);
      g.fillStyle(r.color, 0.18 * (1 - k)).fillCircle(r.x, r.y, rad);
    }
    // player secondary FX
    if (this.sec.state === 'charge' && !this.dead) {
      const sd = this.secDef(), f = Math.min(1, this.sec.t / (sd.chargeMs ?? 700));
      const rad = Phaser.Math.Linear(sd.minRadiusPx ?? 56, sd.radiusPx ?? 104, Math.max(sd.minPower ?? 0.35, f));
      const full = f >= 1;
      g.lineStyle(full ? 4 : 2, full ? 0xffe28a : 0xd9a441, 0.9).strokeCircle(this.px, this.py, rad);
      g.fillStyle(0xd9a441, 0.1 + 0.2 * f).fillCircle(this.px, this.py, rad * f);
    }
    if (this.sec.state === 'thrust') {
      const ux = this.sec.dx, uy = this.sec.dy;
      g.lineStyle(7, 0xe8f8ff, 0.85).lineBetween(this.sec.sx, this.sec.sy, this.px + ux * 16, this.py + uy * 16);
      g.fillStyle(0xffffff, 1).fillTriangle(this.px + ux * 26, this.py + uy * 26, this.px + ux * 8 - uy * 7, this.py + uy * 8 + ux * 7, this.px + ux * 8 + uy * 7, this.py + uy * 8 - ux * 7);
    }
    if (this.fanFx) {
      const k = (now - this.fanFx.born) / 160;
      if (k >= 1) this.fanFx = null;
      else {
        const f = this.fanFx;
        g.fillStyle(0x9fe8ff, 0.35 * (1 - k)).beginPath().moveTo(this.px, this.py).arc(this.px, this.py, f.len * (0.35 + 0.4 * k), f.a - f.spread / 2, f.a + f.spread / 2, false).closePath().fillPath();
      }
    }
    const p = this.pickupGfx.clear();
    const bob = Math.sin(now / 220) * 3;
    for (const d of this.drops) {
      if (d.roomId !== this.roomId || this.mode !== 'dungeon') continue;
      const c = cardById(d.cardId);
      const col = c ? RARITY_COLOR[c.rarity] : 0xffffff;
      p.fillStyle(col, 0.18).fillCircle(d.x, d.y + bob, 16);
      p.fillStyle(0xf4ecd0, 1).fillRect(d.x - 7, d.y - 9 + bob, 14, 18);
      p.lineStyle(2, col, 1).strokeRect(d.x - 7, d.y - 9 + bob, 14, 18);
    }
    for (const d of this.itemDrops) {
      if (d.roomId === this.roomId && this.mode === 'dungeon') this.drawItemGlyph(p, d.itemId, d.x, d.y, bob);
    }
    for (const w of this.groundWeapons) {
      if (w.roomId !== this.roomId) continue;
      p.fillStyle(0xf4d35e, 0.16 + 0.08 * Math.sin(now / 200)).fillCircle(w.x, w.y, 18);
      this.drawWeaponGlyph(p, w.weapon, w.x, w.y + bob);
    }
    for (const ped of this.pedestalsHere()) {
      const on = ped.weapon === this.weaponId;
      p.fillStyle(0x6f6b7e, 1).fillRect(ped.x - 14, ped.y + 4, 28, 10);
      p.fillStyle(on ? 0x2ef2c0 : 0xf4d35e, on ? 0.3 : 0.14).fillCircle(ped.x, ped.y - 4, 16);
      this.drawWeaponGlyph(p, ped.weapon, ped.x, ped.y - 4 + (on ? 0 : bob));
    }
  }

  private reloadTuning(): void {
    loadTuning()
      .then((nt) => {
        this.tuning = nt;
        this.enemyChase = nt.enemy.chase;
        this.curSwing = this.weaponStats(this.weaponId);
        this.rebuildHearts();
        this.syncBag();
        this.playerRect.setSize(nt.player.size, nt.player.size);
        for (const e of this.enemies) { e.def = nt.enemyTypes[e.type] ?? e.def; e.rect.setSize(e.def.size, e.def.size); }
      })
      .catch((e) => console.error(e));
  }

  private applyFriction(amount: number): void {
    const sp = Math.hypot(this.vx, this.vy);
    if (sp <= amount) { this.vx = this.vy = 0; return; }
    this.vx -= (this.vx / sp) * amount; this.vy -= (this.vy / sp) * amount;
  }

  private rebuildHearts(): void {
    this.hearts.forEach((h) => h.destroy());
    this.hearts = [];
    for (let i = 0; i < this.maxHp(); i++) {
      this.hearts.push(this.add.rectangle(46 + i * 20, 12, 14, 14, 0xd0463c).setStrokeStyle(2, 0x2a0d0a).setDepth(20));
    }
    this.hudText?.setX(Math.max(150, 46 + this.maxHp() * 20 + 4));
  }

  // ------------------------------------------------------------------ drawing

  private drawRoom(): void {
    const g = this.roomGfx.clear();
    const bookColors = [0xb5483a, 0x3f7cac, 0x5b8c5a, 0xc9a227, 0x7a4e9c];
    const tint = this.mode === 'dungeon' ? (this.floor - 1) % 3 : 0;
    const floorA = [0x2a2238, 0x22283a, 0x2e2230][tint], floorB = [0x2f2640, 0x272d40, 0x342636][tint];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const x = c * TILE, y = r * TILE;
        const v = this.grid[r][c];
        if (v === WALL) {
          g.fillStyle(0x5a3d22, 1).fillRect(x, y, TILE, TILE);
          for (let i = 0; i < 4; i++) {
            g.fillStyle(bookColors[(c * 3 + r * 5 + i) % bookColors.length], 1).fillRect(x + 2 + i * 7, y + 3 + ((i + c) % 2) * 3, 5, TILE - 8);
            g.fillStyle(0xf4ecd0, 0.35).fillRect(x + 2 + i * 7, y + 3 + ((i + c) % 2) * 3, 5, 2); // page edges catch the light
          }
          g.fillStyle(0x2a1a0c, 1).fillRect(x, y + TILE - 3, TILE, 3);
        } else {
          g.fillStyle((r + c) % 2 === 0 ? floorA : floorB, 1).fillRect(x, y, TILE, TILE);
          if (v === DOOR) g.fillStyle(0x4a3a2a, 1).fillRect(x + 2, y + 2, TILE - 4, TILE - 4);
        }
      }
    }
    // bright stone rim on every wall edge that faces the floor, so walls read clearly against the floor
    const rim = this.roomGfx;
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      if (this.grid[r][c] !== WALL) continue;
      const x = c * TILE, y = r * TILE;
      const open = (cc: number, rr: number) => cc >= 0 && rr >= 0 && cc < COLS && rr < ROWS && this.grid[rr][cc] !== WALL;
      rim.fillStyle(0xe2c98f, 1);
      if (open(c, r - 1)) rim.fillRect(x, y, TILE, 3);
      if (open(c, r + 1)) rim.fillRect(x, y + TILE - 4, TILE, 4);
      if (open(c - 1, r)) rim.fillRect(x, y, 3, TILE);
      if (open(c + 1, r)) rim.fillRect(x + TILE - 3, y, 3, TILE);
    }
    for (const t of this.signLabels) t.destroy();
    this.signLabels = [];
    const p = this.propGfx.clear();
    const sign = markers(this.template).filter((m) => m.ch === 'P');
    if (sign.length) {
      const cx = (sign.reduce((a, m) => a + m.c, 0) / sign.length + 0.5) * TILE;
      const cy = (sign.reduce((a, m) => a + m.r, 0) / sign.length + 0.5) * TILE;
      const p2 = this.propGfx;
      p2.fillStyle(0x000000, 0.35).fillRect(cx - 20, cy - 28, 44, 70);            // shadow
      p2.fillStyle(0x8d8a99, 1).fillRect(cx - 22, cy - 34, 44, 68);               // stone slab
      p2.fillStyle(0xb4b1c2, 1).fillRect(cx - 22, cy - 34, 44, 5);
      p2.lineStyle(2, 0x3a3648, 1).strokeRect(cx - 22, cy - 34, 44, 68);
      p2.fillStyle(0x6f6b7e, 1).fillRect(cx - 28, cy + 34, 56, 8);                // base
      p2.lineStyle(2, 0xc9a24a, 1);
      p2.lineBetween(cx - 14, cy - 24, cx + 14, cy - 24);
      this.signLabels.push(this.add.text(cx, cy + 2, '萬\n卷\n迷\n城', { fontFamily: FONT, fontSize: '12px', color: '#2a2438', align: 'center', lineSpacing: -1 }).setOrigin(0.5).setDepth(1));
    }
    for (const ped of this.pedestalsHere()) {
      const stag = Math.round(ped.x / TILE - 0.5) % 4 === 0 ? 0 : 10;   // neighbouring labels sit at different heights so the longer names never touch
      this.signLabels.push(this.add.text(ped.x, ped.y + 24 + stag, this.weaponName(ped.weapon), { fontFamily: FONT, fontSize: '11px', color: '#f4ecd0', backgroundColor: '#120c1ccc' }).setOrigin(0.5).setPadding(2, 0, 2, 0).setDepth(3));
    }
    // props: treasure page + exit stairs
    if (this.mode === 'dungeon') {
      const node = this.layout.rooms[this.roomId];
      const tp = this.findMarker('T');
      if (tp && node.type === 'treasure' && !this.collected.has(this.roomId)) {
        p.fillStyle(0xf4ecd0, 1).fillRect(tp.x - 9, tp.y - 12, 18, 24);
        p.lineStyle(1, 0x8a7a5a, 1);
        for (let i = 0; i < 4; i++) p.lineBetween(tp.x - 6, tp.y - 7 + i * 5, tp.x + 6, tp.y - 7 + i * 5);
        p.lineStyle(2, 0xf4d35e, 1).strokeRect(tp.x - 12, tp.y - 15, 24, 30);
      }
      const xp = this.findMarker('X');
      if (xp && node.type === 'exit') {
        const open = this.cleared.has(this.roomId);
        p.fillStyle(open ? 0x0c0814 : 0x2a2238, 1).fillRect(xp.x - 16, xp.y - 16, 32, 32);
        for (let i = 0; i < 4; i++) p.fillStyle(open ? 0x6b5a3a : 0x3a3248, 1).fillRect(xp.x - 14 + i * 2, xp.y - 12 + i * 7, 28 - i * 4, 4);
        p.lineStyle(2, open ? 0xf4d35e : 0x5a5070, 1).strokeRect(xp.x - 16, xp.y - 16, 32, 32);
      }
    }
    this.drawDoors();
  }

  /** Doors present in the current room (dungeon only). */
  private roomDoors(): Dir[] {
    if (this.mode !== 'dungeon' || !this.layout) return [];
    const node = this.layout.rooms[this.roomId];
    return DIRS.filter((d) => node.doors[d] >= 0);
  }

  /** Pixel rect of a door slot on the border. */
  private doorRect(d: Dir): { x: number; y: number; w: number; h: number; cx: number; cy: number } {
    const cells = doorCells(d);
    const xs = cells.map((c) => c.c), ys = cells.map((c) => c.r);
    const x = Math.min(...xs) * TILE, y = Math.min(...ys) * TILE;
    const w = (Math.max(...xs) - Math.min(...xs) + 1) * TILE, h = (Math.max(...ys) - Math.min(...ys) + 1) * TILE;
    return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 };
  }

  private drawArrow(g: Phaser.GameObjects.Graphics, cx: number, cy: number, d: Dir, size: number, color: number, alpha: number): void {
    const v = DIR_VEC[d];
    const tipX = cx + v.x * size, tipY = cy + v.y * size;
    const bx = cx - v.x * size * 0.6, by = cy - v.y * size * 0.6;
    const px = -v.y, py = v.x; // perpendicular
    g.fillStyle(color, alpha);
    g.fillTriangle(tipX, tipY, bx + px * size * 0.8, by + py * size * 0.8, bx - px * size * 0.8, by - py * size * 0.8);
  }

  /**
   * Doors are drawn every frame so they can pulse:
   * open = bright teal glowing archway in the wall gap + arrows pointing out; locked = red seal.
   * In the start room an arrow near the player points to the nearest door until the player leaves once.
   */
  private drawDoors(redraw = true): void {
    const g = this.doorGfx;
    if (redraw) g.clear();
    const pulse = 0.5 + 0.5 * Math.sin(this.doorPulse / 380);
    this.doorHintArrow = false;
    for (const d of this.roomDoors()) {
      const r = this.doorRect(d);
      if (this.doorsLocked) {
        g.fillStyle(0x5a1018, 1).fillRect(r.x, r.y, r.w, r.h);
        g.lineStyle(3, 0xff4a3d, 1).strokeRect(r.x + 3, r.y + 3, r.w - 6, r.h - 6);
        g.lineStyle(3, 0xff4a3d, 1).lineBetween(r.x + 6, r.y + 6, r.x + r.w - 6, r.y + r.h - 6);
        g.lineBetween(r.x + r.w - 6, r.y + 6, r.x + 6, r.y + r.h - 6);
        continue;
      }
      // glow layers
      g.fillStyle(0x2ef2c0, 0.10 + 0.10 * pulse).fillRect(r.x - 10, r.y - 10, r.w + 20, r.h + 20);
      g.fillStyle(0x0b2a26, 1).fillRect(r.x, r.y, r.w, r.h);
      g.fillStyle(0x2ef2c0, 0.35 + 0.3 * pulse).fillRect(r.x + 3, r.y + 3, r.w - 6, r.h - 6);
      g.lineStyle(3, 0xb8fff0, 0.8 + 0.2 * pulse).strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
      // arrows inside the room, just in front of the door, pointing out through it
      const v = DIR_VEC[d];
      const inX = r.cx - v.x * (d === 'n' || d === 's' ? r.h : r.w) * 0.9;
      const inY = r.cy - v.y * (d === 'n' || d === 's' ? r.h : r.w) * 0.9;
      const off = 4 * pulse;
      this.drawArrow(g, r.cx - v.x * TILE * 0.5 + v.x * off * 0, r.cy - v.y * TILE * 0.5, d, 9, 0xeafff8, 0.95);
      this.drawArrow(g, inX - v.x * (14 + off), inY - v.y * (14 + off), d, 11, 0x7fffd4, 0.55 + 0.4 * pulse);
    }
    // start-room hint arrow: from the player toward the nearest door
    if (this.mode === 'dungeon' && !this.leftStartOnce && this.roomId === this.layout.startId && !this.dead && !this.doorsLocked) {
      const doors = this.roomDoors();
      if (doors.length) {
        let best = doors[0], bd = Infinity;
        for (const d of doors) { const r = this.doorRect(d); const dist = Math.hypot(r.cx - this.px, r.cy - this.py); if (dist < bd) { bd = dist; best = d; } }
        const v = DIR_VEC[best];
        const bob = 5 * pulse;
        for (let i = 0; i < 2; i++) {
          const dist = 46 + i * 22 + bob;
          this.drawArrow(g, this.px + v.x * dist, this.py + v.y * dist, best, 10, 0x7fffd4, (i === 0 ? 0.9 : 0.5) * (0.6 + 0.4 * pulse));
        }
        this.doorHintArrow = true;
      }
    }
  }

  private startHintVisible(): boolean {
    return this.mode === 'dungeon' && !this.leftStartOnce && !!this.layout && this.roomId === this.layout.startId && !this.dead;
  }

  private drawMinimap(): void {
    const g = this.minimap.clear();
    this.minimapRooms = 0;
    if (this.mode !== 'dungeon') return;
    const cw = 18, ch = 12, gap = 4;
    const rooms = this.layout.rooms;
    const known = new Set<number>(this.visited);
    for (const id of this.visited) for (const d of DIRS) if (rooms[id].doors[d] >= 0) known.add(rooms[id].doors[d]);
    const maxGx = Math.max(...rooms.map((r) => r.gx)), maxGy = Math.max(...rooms.map((r) => r.gy));
    const w = (maxGx + 1) * (cw + gap) + gap, h = (maxGy + 1) * (ch + gap) + gap;
    const ox = 800 - w - 6, oy = 4;
    g.fillStyle(0x0a0610, 0.78).fillRect(ox, oy, w, h);
    g.lineStyle(1, 0x6b5a3a, 1).strokeRect(ox, oy, w, h);
    const pos = (r: RoomNode) => ({ x: ox + gap + r.gx * (cw + gap), y: oy + gap + r.gy * (ch + gap) });
    // corridors
    for (const id of known) {
      const r = rooms[id];
      const p = pos(r);
      if (rooms[id].doors.e >= 0 && known.has(r.doors.e)) g.fillStyle(0x6b5a3a, 1).fillRect(p.x + cw, p.y + ch / 2 - 1, gap, 2);
      if (rooms[id].doors.s >= 0 && known.has(r.doors.s)) g.fillStyle(0x6b5a3a, 1).fillRect(p.x + cw / 2 - 1, p.y + ch, 2, gap);
    }
    for (const id of known) {
      const r = rooms[id];
      const p = pos(r);
      const visited = this.visited.has(id);
      const fill = id === this.roomId ? 0xf4ecd0 : visited ? 0x8a7a9a : 0x2f2640;
      g.fillStyle(fill, 1).fillRect(p.x, p.y, cw, ch);
      if (!visited) g.lineStyle(1, 0x8a7a9a, 1).strokeRect(p.x, p.y, cw, ch);
      const icon = r.type === 'exit' ? 0xf4d35e : r.type === 'treasure' && !this.collected.has(id) ? 0x6ec1e4 : r.type === 'start' ? 0x5b8c5a : -1;
      if (icon >= 0) g.fillStyle(icon, 1).fillRect(p.x + cw / 2 - 2, p.y + ch / 2 - 2, 4, 4);
      if (visited && r.type === 'combat' && !this.cleared.has(id)) g.fillStyle(0xd0463c, 1).fillRect(p.x + 1, p.y + 1, 3, 3);
      this.minimapRooms++;
    }
  }

  private render(): void {
    if (this.quiet) return;
    this.doorPulse = this.time.now;
    this.drawDoors();
    this.hintBox.setVisible(this.startHintVisible());
    this.playerRect.setPosition(this.px, this.py);
    const heroOn = !!this.hero && (this.heroOverride ?? this.tuning.hero.sprite);
    const flicker = this.hitInvulnLeft > 0 && Math.floor(this.hitInvulnLeft / 70) % 2 === 0;
    this.playerRect.setAlpha(this.dead ? 0.8 : this.inIFrameWindow() ? 0.45 : flicker ? 0.3 : 1);
    this.playerRect.setFillStyle(this.dead ? 0x1a1224 : this.state === 'dodge' ? 0x6ec1e4 : this.state === 'hurt' ? 0xff8a7a : this.exhausted ? 0xb5a58a : 0xe8d9a8);
    if (!this.dead && this.state !== 'dodge') {
      if (this.pst.has('stun')) this.playerRect.setFillStyle(0xfff09a);
      else if (this.dotFlash > 0) this.playerRect.setFillStyle(this.pst.has('burn') ? 0xff9a4a : this.pst.has('poison') ? 0x9adf6a : 0xe05a6a);
    }
    const pcol = this.dead ? 0x2a0d0a : this.pst.has('stun') ? 0xffe04a : this.pst.has('burn') ? 0xff7a1a : this.pst.has('poison') ? 0x7ad33a : this.pst.has('bleed') ? 0xd0243c : this.pst.has('slow') ? 0x3a8cff : this.pst.has('weaken') ? 0xa48ad0 : this.pst.has('fatigue') ? 0x4fd8c0 : 0x2a0d0a;
    this.playerRect.setStrokeStyle(this.pst.list.length ? 3 : 2, pcol);
    const q = this.tuning.feel.squash, now = this.time.now;
    const psy = this.dead ? 1 : this.psq.sy(q, now, 0, this.state === 'move' || this.state === 'dodge');
    const half = this.tuning.player.size / 2;
    this.playerRect.setScale(1 / psy, psy).setPosition(this.px, this.py + half * (1 - psy));
    const lean = q.enabled && !this.dead ? Phaser.Math.Clamp(this.vx / this.tuning.player.maxSpeed, -1, 1) * q.leanDeg : 0;
    this.playerRect.setAngle(this.dead ? 45 : lean);
    this.renderHero(heroOn, psy, lean);
    this.deathOverlay.setVisible(this.dead);
    this.victoryUi.setVisible(this.won);
    this.debugText.setVisible(this.debugOn && !this.dead);

    this.drawTraps();
    this.drawAimAndSlash();
    this.drawFx();
    this.drawStatusOverlays();
    this.renderStatusHud();

    for (const e of this.enemies) {
      const esy = e.sq.sy(q, now, e.id * 1.7, e.st === 'act');
      e.rect.setScale(1 / esy, esy).setPosition(e.x, e.y + (e.def.size / 2) * (1 - esy));
      e.rect.setAlpha(e.spawnLeft > 0 ? 0.35 : 1);
      const base = Phaser.Display.Color.HexStringToColor(e.def.color).color;
      const winding = e.windupLeft > 0 || (e.st === 'wind' && Math.floor(e.stT / 90) % 2 === 0);
      e.rect.setFillStyle(e.flashLeft > 0 ? 0xffffff : winding ? 0xffd0a0 : e.st === 'rec' && e.def.behavior === 'charger' ? 0x806040 : base);
      const boss = e.def.behavior === 'guardian';
      const sc = this.enemyStatusColor(e);
      e.rect.setStrokeStyle(e.fx.list.length ? 3 : boss ? 4 : 2, sc >= 0 ? sc : e.phase2 ? 0xff3a5a : boss ? 0xf4d35e : 0x2a0d0a);
    }
    for (const b of this.bolts) b.obj.setPosition(b.x, b.y);
    for (const b of this.playerBolts) b.obj.setPosition(b.x, b.y);
    this.drawIntents();
    this.drawBossBar();
    this.renderPops();

    this.hearts.forEach((h, i) => h.setFillStyle(i < this.hp ? 0xd0463c : 0x3a2a2a));
    this.renderStaminaHud();
    const cdFrac = this.cooldownLeft > 0 ? this.cooldownLeft / this.tuning.dodge.cooldownMs : 0;
    this.cdBar.setPosition(this.px, this.py - this.tuning.player.size / 2 - 8).setSize(24 * cdFrac, 3).setVisible(cdFrac > 0);

    this.hudText.setText(this.mode === 'dungeon'
      ? `第 ${this.floor} / ${this.runFloors} 層   書頁 ${this.pages}   墨錠 ${this.gold}   ${this.weaponName(this.weaponId)}`
      : `FEEL TEST ROOM   ${this.weaponName(this.weaponId)}`);
    const sd = this.secDef();
    this.secHud.setText(`右鍵／K：${sd.name} ${this.secCd > 0 ? (this.secCd / 1000).toFixed(1) + 's' : '就緒'}`).setColor(this.secCd > 0 ? '#8a7a9a' : '#7fffd4');
    this.banner.setVisible(this.bannerLeft > 0 && !this.dead && !(this.leftStartOnce === false && this.mode === 'dungeon'));

    if (this.debugOn) {
      const t = this.tuning;
      const room = this.mode === 'dungeon' ? this.layout.rooms[this.roomId] : null;
      this.debugText.setText([
        `FPS ${this.game.loop.actualFps.toFixed(0)}  state ${this.state}  inv ${this.isInvulnerable() ? 'Y' : 'N'}`,
        this.mode === 'dungeon'
          ? `seed ${this.seed}  floor ${this.floor}  room #${this.roomId} ${room!.type} (${this.template.id})`
          : `mode feel  room ${this.template.id}`,
        `enemies ${this.enemies.length}  doors ${this.doorsLocked ? 'LOCKED' : 'open'}  cleared ${this.cleared.size}/${this.mode === 'dungeon' ? this.layout.rooms.length : 0}`,
        `pos ${this.px.toFixed(0)},${this.py.toFixed(0)}  vel ${this.vx.toFixed(0)},${this.vy.toFixed(0)}  hp ${this.hp}/${this.maxHp()}`,
        `dodge t=${this.dodgeT.toFixed(0)}ms cd=${this.cooldownLeft.toFixed(0)}ms  atk cd=${this.attackCd.toFixed(0)}ms`,
        `[player] speed ${t.player.maxSpeed} accel ${t.player.accel} fric ${t.player.friction}`,
        `[dodge] dist ${t.dodge.distance} dur ${t.dodge.durationMs} iframe ${t.dodge.iFrameStartMs}-${t.dodge.iFrameEndMs} cd ${t.dodge.cooldownMs} buf ${t.dodge.inputBufferMs}`,
        `[hit] inv ${t.hit.invulnMs} kb ${t.hit.knockbackSpeed} stun ${t.hit.stunMs}`,
        `[weapon] ${this.weaponId} dmg ${this.curSwing.damage} range ${this.curSwing.rangePx} arc ${this.curSwing.arcDeg} cd ${this.curSwing.cooldownMs} hitstop ${this.curSwing.hitStopMs} combo ${this.comboStep} aim ${Math.round(Phaser.Math.RadToDeg(Math.atan2(this.aim.y, this.aim.x)))}°`,
        `[cards] ${[...this.owned].map(([id, n]) => `${id}x${n}`).join(' ') || '-'}  syn ${this.stats.synergies.join(',') || '-'}`,
        `[enemy] chase ${this.enemyChase} kb ${t.enemy.knockbackSpeed} backoff ${t.enemy.backoffMs} sep ${t.enemy.separationPx}`,
        `R = reload tuning.json  (dead: ENTER/SPACE restart)`,
      ]);
    }
  }

  /** Outline colour of an enemy: its active status first; otherwise the status it can inflict, so you know before it touches you. */
  private enemyStatusColor(e: Enemy): number {
    for (const id of ['stun', 'burn', 'poison', 'bleed', 'slow'] as StatusId[]) if (e.fx.has(id)) return statusDef(id).color;
    if (e.fx.list.length) return statusDef(e.fx.list[0].id).color;
    const inf = e.def.inflict;
    if (inf) for (const k of ['contact', 'bolt', 'blast', 'slam', 'ring'] as const) { const f = inf[k]; if (f && this.floor >= f.fromFloor) return statusDef(f.status).color; }
    return -1;
  }

  private drawBodyStatus(g: Phaser.GameObjects.Graphics, x: number, y: number, h: number, set: StatusSet, vx = 0): void {
    const now = this.time.now;
    if (set.has('slow')) for (let i = 0; i < 3; i++) { const dx = -h + 4 + i * (h - 2), drop = (now / 6 + i * 13) % 12; g.fillStyle(0x2a6cff, 0.85).fillRect(x + dx, y + h + drop * 0.4, 3, 4 + drop * 0.3); }
    if (set.has('burn')) for (let i = 0; i < 3; i++) { const fx = x - h + 4 + i * (h - 2), fl = 6 + 4 * Math.abs(Math.sin(now / 70 + i * 2)); g.fillStyle(i === 1 ? 0xffd34a : 0xff6a00, 0.95).fillTriangle(fx - 4, y - h, fx + 4, y - h, fx, y - h - fl); }
    if (set.has('poison')) for (let i = 0; i < 3; i++) { const ph = ((now / 9 + i * 37) % 60) / 60; g.fillStyle(0x7ad33a, 0.85 * (1 - ph)).fillCircle(x - h + 4 + i * (h - 2) + Math.sin(ph * 6) * 2, y + h - ph * h * 1.6, 2.4); }
    if (set.has('bleed')) for (let i = 0; i < 2; i++) { const ph = ((now / 7 + i * 45) % 50) / 50; g.fillStyle(0xd0243c, 0.9 * (1 - ph)).fillCircle(x + (i ? 6 : -6) - vx * 0.01, y + h * 0.3 + ph * 16, 2.2); }
    if (set.has('stun')) for (let i = 0; i < 3; i++) { const an = now / 170 + i * 2.1; g.fillStyle(0xffe04a, 1).fillCircle(x + Math.cos(an) * 11, y - h - 7 + Math.sin(an) * 3, 2.6); }
    if (set.has('weaken')) { g.lineStyle(2, 0xa48ad0, 0.8).lineBetween(x - 5, y - h - 6, x, y - h - 1).lineBetween(x, y - h - 1, x + 5, y - h - 6); }
    if (set.has('fatigue')) { const ph = (now / 500) % 1; g.fillStyle(0x4fd8c0, 0.8 * (1 - ph)).fillCircle(x + 10, y - h - 2 - ph * 8, 2); }
  }

  /** One status chip: coloured glyph box + a timer bar, centred on (cx, cy). */
  private drawChip(g: Phaser.GameObjects.Graphics, cx: number, cy: number, s: { id: StatusId; left: number; total: number; stacks: number }): void {
    const d = statusDef(s.id), k = Math.max(0, Math.min(1, s.left / s.total));
    const blink = s.left < 700 && Math.floor(this.time.now / 110) % 2 === 0;
    g.fillStyle(0x14101c, 0.9).fillRect(cx - 6, cy - 6, 12, 12);
    g.fillStyle(d.color, blink ? 0.4 : 0.85).fillRect(cx - 5, cy - 5, 10, 10);
    g.fillStyle(0x000000, 0.6).fillRect(cx - 6, cy + 7, 12, 2);
    g.fillStyle(d.color, 1).fillRect(cx - 6, cy + 7, 12 * k, 2);
    for (let i = 1; i < s.stacks; i++) g.fillStyle(0xffffff, 1).fillRect(cx - 6 + (i - 1) * 4, cy - 8, 3, 2);
  }

  /** Status visuals on the player and every enemy (body effects + chips with a timer bar). The HUD row repeats the player's with numbers. */
  // ------------------------------------------------------------------ M2.9 hero sprite (art only)

  /** Draw the hero puppet over the (unchanged) hitbox. The cream square stays as the hitbox marker: hidden when the sprite is on, shown in F3 debug. */
  private renderHero(on: boolean, psy: number, lean: number): void {
    const H = this.tuning.hero;
    this.heroActive = !!this.hero && on;
    if (!this.hero || !on) {
      this.hero?.setVisible(false);
      this.playerRect.setVisible(true);
      return;
    }
    // facing: the aim side (mouse or last move); while rolling, the roll direction
    const fx = this.state === 'dodge' ? this.dodgeDir.x : this.aim.x;
    if (Math.abs(fx) > 0.2) this.heroFlip = fx < 0 ? -1 : 1;
    // tint: same cues as the old square, but as sprite tints
    let tint: { color: number; mode: 'mul' | 'add' | 'fill' } | null = null;
    const pulse = Math.floor(this.time.now / 90) % 2 === 0;
    if (this.dead) tint = { color: 0x383048, mode: 'mul' };
    else if (this.hitInvulnLeft > this.tuning.hit.invulnMs - 160) tint = { color: 0xb04838, mode: 'add' };   // first 160 ms of a hit: the hero lights up red (details stay visible)
    else if (this.pst.has('stun')) tint = pulse ? { color: 0x9a9020, mode: 'add' } : { color: 0xffe9a0, mode: 'mul' };
    else if (this.dotFlash > 0) tint = { color: this.pst.has('burn') ? 0x9a4a10 : this.pst.has('poison') ? 0x3a7a20 : 0x902030, mode: 'add' };
    else if (this.state === 'dodge') tint = { color: 0x8fd4ff, mode: 'mul' };
    else if (this.exhausted) tint = { color: 0xb5a58a, mode: 'mul' };
    else {
      const sid = (['burn', 'poison', 'bleed', 'slow', 'weaken', 'fatigue'] as StatusId[]).find((id) => this.pst.has(id));
      if (sid) { const c = statusDef(sid).color; tint = { color: lerpColor(0xffffff, c, 0.4), mode: 'mul' }; }
    }
    const flicker = this.hitInvulnLeft > 0 && Math.floor(this.hitInvulnLeft / 70) % 2 === 0;
    const swing = this.attackSwing > 0 ? 1 - this.attackSwing / this.attackSwingTotal : -1;
    this.hero.setVisible(true);
    this.hero.update({
      x: this.px, y: this.py, half: this.tuning.player.size / 2, flip: this.heroFlip, nowMs: this.time.now,
      moving: (this.state === 'move' || this.state === 'dodge') && Math.hypot(this.vx, this.vy) > 8,
      speedFrac: Math.hypot(this.vx, this.vy) / this.tuning.player.maxSpeed, sy: psy, leanDeg: lean,
      dodging: this.state === 'dodge', dodgeDirX: this.dodgeDir.x, swing, aimY: this.aim.y, dead: this.dead,
      alpha: this.dead ? 0.85 : this.inIFrameWindow() ? 0.5 : flicker ? 0.3 : 1, tint,
      hurt: this.hitInvulnLeft > 0 ? Math.min(1, this.hitInvulnLeft / this.tuning.hit.invulnMs) : 0,
    });
    // the hitbox marker: invisible in play, a thin outline in F3 debug so you can see the real (unchanged) collision box
    this.playerRect.setVisible(this.debugOn && H.showHitboxInDebug).setFillStyle(0xe8d9a8, 0.18);
  }

  // ------------------------------------------------------------------ M2.8 game feel
  // Concepts adapted from Game DNA (MIT, github.com/lucemia/game-dna): card-battle intents (made real-time), boss telegraphs +
  // phase bar, bouncing damage numbers, squash & stretch. Our own implementation; see CREDITS.md.

  /** Squash springs (enemy wind-up crouch + release pop, hit squash) and the boss bar drain. Frozen during hit-stop. */
  private updateFeel(dtMs: number): void {
    const q = this.tuning.feel.squash;
    for (const e of this.enemies) {
      let c = 0;
      if (e.windupLeft > 0) c = 1 - e.windupLeft / Math.max(1, e.def.windupMs ?? 300);
      else if (e.st === 'wind' && e.tele) c = e.tele.k;
      if (c === 0 && e.sq.crouch > 0.4) e.sq.kick(q.releasePop); // the attack comes out: pop tall
      e.sq.crouch = Math.max(0, Math.min(1, c));
      e.sq.update(dtMs, q);
      if (e.def.behavior === 'guardian') {
        let b = this.bossDrain.get(e.id);
        if (!b) { b = new DrainBar(); this.bossDrain.set(e.id, b); }
        b.update(Math.max(0, e.hp), e.maxHp, dtMs, this.tuning.feel.boss);
      }
    }
    this.psq.update(dtMs, q);
  }

  /** True during the last feel.boss.impactFlashMs of a telegraph: the shape blinks white right before it hits. */
  private teleFlash(t: Tele): boolean {
    return t.k > 0 && t.total * (1 - Math.min(1, t.k)) <= this.tuning.feel.boss.impactFlashMs;
  }

  /** A damage number. Hits on the same target with the same style within mergeMs add into one number (scissors, whirl, DoTs). */
  private popDamage(eid: number, x: number, y: number, val: number, style: PopStyle, color: string, tag = ''): void {
    const D = this.tuning.feel.damageNumbers;
    if (this.quiet || !D.enabled || val < D.minShow) return;
    const now = this.time.now;
    const m = this.pops.find((p) => p.eid === eid && p.style === style && now - p.born < D.mergeMs);
    if (m) {
      m.val += val; m.born = now; m.t.setText(this.popText(m.val, style, m.tag || tag)); if (tag) m.tag = tag;
      this.popsMerged++;
      return;
    }
    if (this.pops.length >= D.max) { const old = this.pops.shift()!; old.t.setVisible(false); this.popPool.push(old.t); }
    const t = this.popPool.pop() ?? this.add.text(0, 0, '', { fontFamily: FONT, fontStyle: 'bold', stroke: '#000000', strokeThickness: 3 }).setOrigin(0.5).setDepth(40);
    const css = color || (style === 'big' ? '#ffd34a' : style === 'player' ? '#ff5a4a' : '#ffffff');
    t.setFontSize(style === 'big' ? 18 : style === 'dot' ? 11 : 14).setColor(css).setText(this.popText(val, style, tag)).setVisible(true).setAlpha(1);
    // slot avoidance: numbers still rising on the same target fan out left / right
    const busy = this.pops.filter((p) => p.eid === eid).length;
    const slot = [0, -14, 14, -26, 26][busy % 5];
    this.pops.push({ t, eid, style, val, born: now, x: x + slot, y, color: css, tag });
    this.popsCreated++;
  }

  private popText(v: number, style: PopStyle, tag: string): string {
    const n = style === 'player' ? `-${fmtDamage(v)}` : fmtDamage(v);
    return tag ? `${n} ${tag}` : n;
  }

  /** Bounce up, settle, drift, fade. */
  private renderPops(): void {
    const D = this.tuning.feel.damageNumbers, now = this.time.now;
    this.pops = this.pops.filter((p) => {
      const k = (now - p.born) / D.durationMs;
      if (k >= 1) { p.t.setVisible(false); this.popPool.push(p.t); return false; }
      const hop = Math.sin(Math.min(1, k * 3) * Math.PI) * 9;
      const s = k < 0.12 ? 1.35 - (k / 0.12) * 0.35 : 1;
      p.t.setPosition(p.x, p.y - hop - D.risePx * k).setScale(s).setAlpha(k > 0.65 ? 1 - (k - 0.65) / 0.35 : 1);
      return true;
    });
  }

  /** What an enemy is about to do (intent tag). Mirrors the AI's own timers, so the tag never lies. */
  private intentOf(e: Enemy): Intent | null {
    if (!this.tuning.feel.intents.enabled || e.spawnLeft > 0) return null;
    const d = e.def;
    const cd = (ms: number) => Math.max(0, Math.min(1, 1 - e.fireCd / Math.max(1, ms * e.cdm)));
    const alert = e.windupLeft > 0 || e.st === 'wind' || e.st === 'act';
    let kind: IntentKind = 'contact', n = 1, ready = 1;
    let inf: 'contact' | 'bolt' | 'blast' | 'slam' | 'ring' = 'contact';
    switch (d.behavior) {
      case 'ranged': kind = 'shoot'; inf = 'bolt'; ready = alert ? 1 : cd(d.fireCooldownMs ?? 1500); break;
      case 'spitter': kind = 'fan'; n = d.fan ?? 3; inf = 'bolt'; ready = alert ? 1 : cd(d.fireCooldownMs ?? 2300); break;
      case 'turret': {
        const ring = e.st === 'wind' ? (e.tele?.angles.length ?? 1) > 1 : (e.pat + 1) % 3 === 0;
        kind = ring ? 'ring' : 'shoot'; n = ring ? 8 : 1; inf = 'bolt'; ready = alert ? 1 : cd(d.fireCooldownMs ?? 2200); break;
      }
      case 'charger': kind = 'charge'; ready = alert ? 1 : e.st === 'rec' ? 0 : cd(d.fireCooldownMs ?? 1200); break;
      case 'bomber': {
        kind = 'bomb'; inf = 'blast';
        const dist = Math.hypot(this.px - e.x, this.py - e.y);
        ready = alert ? 1 : Math.max(0, Math.min(1, 1 - (dist - (d.triggerRangePx ?? 54)) / 180)); break;
      }
      case 'guardian': {
        const pats = this.guardPatterns(e);
        const p = pats[(e.st === 'wind' || e.st === 'act' ? e.pat - 1 + pats.length * 10 : e.pat) % pats.length]; // winding: this move; otherwise: the next one
        kind = p; inf = p === 'charge' ? 'contact' : p;
        n = p === 'ring' ? (d.ringCount ?? 10) + (e.phase2 ? (d.phase2RingExtra ?? 0) : 0) : 1;
        const mult = e.phase2 ? (d.phase2PauseMult ?? 0.6) : 1;
        ready = alert ? 1 : e.st === 'move' ? Math.max(0, Math.min(1, e.stT / Math.max(1, (d.pauseMs ?? 1400) * e.cdm * mult))) : 0;
        break;
      }
      default: if (!this.tuning.feel.intents.showContact) return null;
    }
    const fx = this.enemyFx(e, inf);
    return { kind, n, ready, alert: alert && kind !== 'contact', color: fx ? statusDef(fx.status).color : -1 };
  }

  /** Small tag at each enemy's top-right corner: glyph = next move, ring = how soon, red blink = winding up now. */
  private drawIntents(): void {
    const g = this.statusGfx; // drawn after drawStatusOverlays (same layer, not cleared again)
    const now = this.time.now;
    for (const e of this.enemies) {
      const it = this.intentOf(e);
      if (!it) continue;
      const h = e.def.size / 2;
      let cx = e.x + h + 9, cy = e.y - h + 1;
      if (cx > COLS * TILE - 12) cx = e.x - h - 9;
      cy = Math.max(12, cy);
      const blink = it.alert && Math.floor(now / 90) % 2 === 0;
      const bg = it.alert ? (blink ? 0xff3a2a : 0xa01e18) : 0x14101c;
      const edge = it.color >= 0 ? it.color : it.alert ? 0xffffff : 0x8a7f9c;
      g.fillStyle(bg, it.alert ? 1 : 0.85).fillRoundedRect(cx - 7, cy - 7, 14, 14, 3);
      g.lineStyle(it.color >= 0 ? 2 : 1, edge, 1).strokeRoundedRect(cx - 7, cy - 7, 14, 14, 3);
      if (it.kind !== 'contact') {
        const full = it.ready >= 1;
        g.lineStyle(2, it.alert ? 0xff4a3d : full ? 0xffd34a : 0xcfc3a0, it.alert ? 1 : 0.8);
        g.beginPath(); g.arc(cx, cy, 10, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.02, it.ready)); g.strokePath();
      }
      this.drawIntentGlyph(g, it, cx, cy, it.alert ? 0xffffff : it.color >= 0 ? it.color : 0xe8d9a8);
    }
  }

  private drawIntentGlyph(g: Phaser.GameObjects.Graphics, it: Intent, cx: number, cy: number, col: number): void {
    g.lineStyle(2, col, 1); g.fillStyle(col, 1);
    switch (it.kind) {
      case 'contact': g.lineBetween(cx - 4, cy + 3, cx - 1, cy - 4); g.lineBetween(cx - 1, cy + 3, cx + 2, cy - 4); g.lineBetween(cx + 2, cy + 3, cx + 5, cy - 4); break; // claw
      case 'shoot': g.lineBetween(cx - 4, cy, cx + 3, cy); g.fillTriangle(cx + 5, cy, cx + 1, cy - 3, cx + 1, cy + 3); break; // arrow
      case 'fan': for (const a of [-0.55, 0, 0.55]) g.lineBetween(cx - 4, cy + 3, cx - 4 + Math.cos(a - Math.PI / 4) * 9, cy + 3 + Math.sin(a - Math.PI / 4) * 9); break;
      case 'ring': g.strokeCircle(cx, cy, 2); for (let i = 0; i < 4; i++) { const a = (i * Math.PI) / 2 + Math.PI / 4; g.lineBetween(cx + Math.cos(a) * 3, cy + Math.sin(a) * 3, cx + Math.cos(a) * 5.5, cy + Math.sin(a) * 5.5); } break;
      case 'charge': g.lineBetween(cx - 5, cy - 4, cx - 1, cy); g.lineBetween(cx - 1, cy, cx - 5, cy + 4); g.lineBetween(cx, cy - 4, cx + 4, cy); g.lineBetween(cx + 4, cy, cx, cy + 4); break; // >>
      case 'bomb': g.fillCircle(cx - 1, cy + 1, 3.5); g.lineBetween(cx + 1, cy - 2, cx + 4, cy - 5); break;
      case 'slam': g.lineBetween(cx, cy - 5, cx, cy + 1); g.fillTriangle(cx, cy + 3, cx - 3, cy - 1, cx + 3, cy - 1); g.lineBetween(cx - 5, cy + 5, cx + 5, cy + 5); break; // down onto ground
    }
  }

  private bossTarget(): Enemy | undefined {
    return this.tuning.feel.boss.bar ? this.enemies.find((e) => e.def.behavior === 'guardian' && e.spawnLeft <= 0) : undefined;
  }

  private bossInfo(): { visible: boolean; type: string; name: string; label: string; hp: number; maxHp: number; loss: number; notches: number[]; phase: number } {
    const e = this.bossTarget();
    if (!e) return { visible: false, type: '', name: '', label: '', hp: 0, maxHp: 0, loss: 0, notches: [], phase: 0 };
    const name = e.type === 'boss' ? '館長' : '守門者';
    const notches = e.def.phase2Hp ? [e.def.phase2Hp] : [];
    const label = notches.length ? `${name}　${e.phase2 ? '第二階段' : '第一階段'}` : name;
    return { visible: this.bossShown, type: e.type, name, label, hp: Math.max(0, e.hp), maxHp: e.maxHp, loss: this.bossDrain.get(e.id)?.loss ?? e.hp, notches, phase: e.phase2 ? 2 : 1 };
  }

  /** Top-of-room boss bar: fill, pale loss segment that holds then drains, phase notch, name + phase label. */
  private drawBossBar(): void {
    const g = this.bossGfx.clear();
    const e = this.bossTarget();
    this.bossShown = !!e && !this.dead;
    this.bossLabel.setVisible(this.bossShown);
    if (!e || this.dead) return;
    const info = this.bossInfo(), dr = this.bossDrain.get(e.id);
    const x0 = 250, w = 300, y0 = 36, h = 12;
    const f = info.hp / info.maxHp, lf = Math.max(f, info.loss / info.maxHp);
    g.fillStyle(0x000000, 0.75).fillRect(x0 - 2, y0 - 2, w + 4, h + 4);
    g.fillStyle(0x3a1a1a, 1).fillRect(x0, y0, w, h);
    g.fillStyle(0xffe0b0, 0.85).fillRect(x0, y0, w * lf, h);                     // loss segment
    g.fillStyle(e.phase2 ? 0xff3a5a : 0xd0463c, 1).fillRect(x0, y0, w * f, h);
    if (dr && dr.flash > 0) g.fillStyle(0xffffff, 0.5 * (dr.flash / 120)).fillRect(x0, y0, w * f, h);
    for (const n of info.notches) {
      const nx = x0 + w * n;
      g.fillStyle(0xf4d35e, 1).fillRect(nx - 1, y0 - 4, 2, h + 8);
      g.fillTriangle(nx - 4, y0 - 5, nx + 4, y0 - 5, nx, y0 - 1);
    }
    g.lineStyle(1, e.phase2 ? 0xff3a5a : 0xf4d35e, 1).strokeRect(x0 - 2, y0 - 2, w + 4, h + 4);
    this.bossLabel.setText(info.label).setPosition(x0 + w / 2, y0 + h / 2);
  }

  private drawStatusOverlays(): void {
    const g = this.statusGfx.clear();
    for (const e of this.enemies) {
      if (!e.fx.list.length) continue;
      const h = e.def.size / 2;
      this.drawBodyStatus(g, e.x, e.y, h, e.fx, e.vx);
      const top = e.y - h - (e.def.behavior === 'guardian' ? 24 : 13);
      e.fx.list.forEach((s, i) => this.drawChip(g, e.x + (i - (e.fx.list.length - 1) / 2) * 14, top, s));
    }
    if (this.dead) return;
    this.drawBodyStatus(g, this.px, this.py, 10, this.pst, this.vx);
    if (this.ward > 0) {
      const k = Math.min(1, this.ward / 1200), pulse = 0.6 + 0.4 * Math.sin(this.time.now / 90);
      g.lineStyle(2, 0xbfe8ff, (0.35 + 0.5 * k) * pulse).strokeCircle(this.px, this.py, 17);
    }
    const top = this.py - 22;
    this.pst.list.forEach((s, i) => this.drawChip(g, this.px + (i - (this.pst.list.length - 1) / 2) * 14, top, s));
  }

  /** Top-left status row (below the hearts): glyph, stacks, seconds left. Pooled text objects. */
  private renderStatusHud(): void {
    const list: Array<{ id: StatusId; left: number; stacks: number; label?: string }> = this.dead ? [] : [...this.pst.list];
    const rows = list.length + (this.ward > 0 && !this.dead ? 1 : 0);
    while (this.statusTexts.length < rows) this.statusTexts.push(this.add.text(0, 0, '', { fontFamily: FONT, fontSize: '12px', color: '#14101c', fontStyle: 'bold' }).setPadding(3, 1, 3, 1).setDepth(20));
    this.statusTexts.forEach((t, i) => {
      if (i >= rows) { t.setVisible(false); return; }
      if (i < list.length) {
        const s = list[i], d = statusDef(s.id);
        t.setText(`${d.icon}${s.stacks > 1 ? '×' + s.stacks : ''} ${(s.left / 1000).toFixed(1)}`).setBackgroundColor(d.css);
      } else t.setText(`護 ${(this.ward / 1000).toFixed(1)}`).setBackgroundColor('#bfe8ff');
      t.setPosition(8 + i * 62, 36).setVisible(true);
    });
  }

  // ---- trap drawing (tiles are always visible; the warn phase is a clear red telegraph before damage)
  private drawTraps(): void {
    const g = this.trapGfx.clear(), T = this.tuning.traps, now = this.time.now;
    for (const tr of this.floorTraps) {
      const x0 = tr.x - 16, y0 = tr.y - 16;
      if (tr.kind === 'blade') {
        const k = tr.phase === 'warn' ? Math.min(1, tr.t / T.blade.warnMs) : 0, act = tr.phase === 'active';
        g.fillStyle(0x261c30, 1).fillRect(x0 + 2, y0 + 2, 28, 28);
        if (tr.phase === 'warn') g.fillStyle(0xff3a2a, (0.2 + 0.35 * k) * (Math.floor(tr.t / (130 - 70 * k)) % 2 ? 0.7 : 1)).fillRect(x0 + 2, y0 + 2, 28, 28);
        if (act) g.fillStyle(0xff3a2a, 0.3).fillRect(x0 + 2, y0 + 2, 28, 28);
        g.lineStyle(act || tr.phase === 'warn' ? 2 : 1, act || tr.phase === 'warn' ? 0xff5a4a : 0x6a5a7a, 1).strokeRect(x0 + 2, y0 + 2, 28, 28);
        const hh = act ? 11 : tr.phase === 'warn' ? 3 + 5 * k : 0;
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
          const cx = x0 + 6 + i * 10, cy = y0 + 6 + j * 10;
          if (hh <= 0) { g.fillStyle(0x0c0814, 1).fillRect(cx - 3, cy - 1, 6, 2); continue; }
          g.fillStyle(act ? 0xe8f2ff : 0xb8a8c8, 1).fillTriangle(cx - 4, cy + 4, cx + 4, cy + 4, cx, cy + 4 - hh);
        }
      } else if (tr.kind === 'pool') {
        const poison = tr.toxic, rip = (now / 900) % 1;
        g.fillStyle(poison ? 0x1c4a1a : 0x16286a, 0.9).fillEllipse(tr.x, tr.y, 30, 26);
        g.lineStyle(2, poison ? 0x7ad33a : 0x3a8cff, 0.85).strokeEllipse(tr.x, tr.y, 30, 26);
        g.lineStyle(1, poison ? 0xc8ff9a : 0x9fc8ff, 0.5 * (1 - rip)).strokeEllipse(tr.x, tr.y, 10 + 18 * rip, 8 + 15 * rip);
      } else if (tr.kind === 'vent') {
        const R = T.vent.radiusPx, k = tr.phase === 'warn' ? Math.min(1, tr.t / T.vent.warnMs) : 0, act = tr.phase === 'active';
        g.fillStyle(0x2a1a1a, 1).fillCircle(tr.x, tr.y, 12);
        g.lineStyle(2, 0x6a3a2a, 1).strokeCircle(tr.x, tr.y, 12);
        g.lineStyle(2, 0x1a0c0c, 1).lineBetween(tr.x - 8, tr.y, tr.x + 8, tr.y).lineBetween(tr.x, tr.y - 8, tr.x, tr.y + 8);
        if (tr.phase === 'warn') {
          g.fillStyle(0xff6a2a, 0.12 + 0.28 * k).fillCircle(tr.x, tr.y, R * k);
          for (let i = 0; i < 20; i++) { const a = (i / 20) * Math.PI * 2; g.fillStyle(0xff5a3a, 0.5 + 0.4 * k).fillCircle(tr.x + Math.cos(a) * R, tr.y + Math.sin(a) * R, 1.6); }
          g.fillStyle(0xffb04a, 0.5 + 0.5 * k).fillCircle(tr.x, tr.y, 5 + 4 * k);
        } else if (act) {
          g.fillStyle(0xff6a1a, 0.55).fillCircle(tr.x, tr.y, R);
          g.lineStyle(2, 0xffd34a, 0.9).strokeCircle(tr.x, tr.y, R);
          for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + now / 300, rr = R * 0.55, fl = 12 + 10 * Math.abs(Math.sin(now / 60 + i)); g.fillStyle(i % 2 ? 0xffd34a : 0xff8a1a, 0.95).fillTriangle(tr.x + Math.cos(a) * rr - 5, tr.y + Math.sin(a) * rr, tr.x + Math.cos(a) * rr + 5, tr.y + Math.sin(a) * rr, tr.x + Math.cos(a) * rr, tr.y + Math.sin(a) * rr - fl); }
        }
      } else if (tr.kind === 'plate') {
        const k = tr.phase === 'warn' ? Math.min(1, tr.t / T.plate.warnMs) : 0, lit = tr.phase === 'warn' || tr.phase === 'active';
        if (tr.lane) {
          const ln = tr.lane;
          g.fillStyle(0xff3a2a, lit ? (0.3 + 0.35 * k) * (tr.phase === 'warn' && Math.floor(tr.t / 90) % 2 ? 0.7 : 1) : 0.09).fillRect(Math.min(ln.x0, ln.x1), ln.y0 - 7, Math.abs(ln.x1 - ln.x0), 14);
          if (lit) g.lineStyle(1, 0xff7a5a, 0.9).lineBetween(Math.min(ln.x0, ln.x1), ln.y0 - 7, Math.max(ln.x0, ln.x1), ln.y0 - 7).lineBetween(Math.min(ln.x0, ln.x1), ln.y0 + 7, Math.max(ln.x0, ln.x1), ln.y0 + 7);
          g.fillStyle(lit ? 0xff5a3a : 0x6a3a3a, 1).fillRect(ln.dir > 0 ? ln.x0 - 4 : ln.x0 - 4, ln.y0 - 6, 8, 12);
          g.fillStyle(0x14101c, 1).fillCircle(ln.x0 + (ln.dir > 0 ? -1 : 3), ln.y0, 3);
        }
        g.fillStyle(tr.phase === 'rest' ? 0x3a3040 : lit ? 0xa8603a : 0x5a5060, 1).fillRect(x0 + 5, y0 + 5, 22, 22);
        g.lineStyle(2, lit ? 0xff5a4a : 0xb89a5a, 1).strokeRect(x0 + 5, y0 + 5, 22, 22);
        const dir = tr.lane?.dir ?? 1;
        g.fillStyle(lit ? 0xffd0a0 : 0xb89a5a, 0.9).fillTriangle(tr.x - dir * 6, tr.y - 6, tr.x - dir * 6, tr.y + 6, tr.x + dir * 6, tr.y);
      }
    }
    for (const a of this.arrows) {
      const dir = Math.sign(a.vx) || 1;
      g.lineStyle(3, 0xffd0a0, 1).lineBetween(a.x - dir * 22, a.y, a.x, a.y);
      g.fillStyle(0xffffff, 1).fillTriangle(a.x, a.y - 5, a.x, a.y + 5, a.x + dir * 9, a.y);
      g.fillStyle(0xff5a3a, 1).fillTriangle(a.x - dir * 22, a.y - 4, a.x - dir * 22, a.y + 4, a.x - dir * 17, a.y);
    }
  }

  private publish(ready: boolean): void {
    if (this.quiet) return;
    const e0 = this.enemies[0];
    const dungeon = this.mode === 'dungeon' && this.layout;
    window.__GAME_STATE__ = {
      ready: ready || (window.__GAME_STATE__?.ready ?? false),
      mode: this.mode,
      frame: this.frameCount,
      simSteps: this.simSteps,
      fps: this.game.loop.actualFps,
      time: performance.now(),
      player: {
        x: this.px, y: this.py, vx: this.vx, vy: this.vy, hp: this.hp, maxHp: this.maxHp(),
        state: this.state, invulnerable: this.isInvulnerable(), dead: this.dead, stunLeftMs: this.stunLeft, facing: { ...this.facing },
        status: this.pst.list.map((s) => ({ id: s.id, leftMs: s.left, stacks: s.stacks })), wardMs: this.ward, stunImmuneMs: this.stunImmune, speedMult: this.slowMult(),
      },
      dodge: { elapsedMs: this.dodgeT, cooldownLeftMs: this.cooldownLeft, inIFrameWindow: this.inIFrameWindow() },
      attack: { activeMs: this.attackActive, cooldownLeftMs: this.attackCd, swings: this.swings, hits: this.attackHits },
      aim: {
        angleRad: Math.atan2(this.aim.y, this.aim.x), angleDeg: Phaser.Math.RadToDeg(Math.atan2(this.aim.y, this.aim.x)),
        source: this.mouseSeen ? 'mouse' : 'movement', cursorWorld: this.cursorWorld ? { ...this.cursorWorld } : null,
        mouseDown: this.mouseDown, contextMenuPrevented: this.contextMenuPrevented,
      },
      dodgeDir: { ...this.dodgeDir },
      enemy: e0 ? { x: e0.x, y: e0.y, chase: this.enemyChase, backoffLeftMs: e0.backoffLeft } : { x: -1, y: -1, chase: this.enemyChase, backoffLeftMs: 0 },
      enemies: this.enemies.map((e) => ({
        id: e.id, type: e.type, behavior: e.def.behavior, x: e.x, y: e.y, hp: e.hp, maxHp: e.maxHp, active: e.spawnLeft <= 0,
        state: e.windupLeft > 0 ? 'wind' : e.st, tele: e.tele ? { kind: e.tele.kind, k: e.tele.k, total: e.tele.total, flash: this.teleFlash(e.tele) } : null, phase2: e.phase2,
        intent: this.intentOf(e), sy: e.sq.sy(this.tuning.feel.squash, this.time.now, e.id * 1.7, e.st === 'act'), spring: e.sq.s,
      })),
      hero: {
        loaded: !!this.hero, active: this.heroActive, configured: this.tuning.hero.sprite, override: this.heroOverride, flip: this.heroFlip,
        size: this.hero ? { w: this.hero.info.w, h: this.hero.info.h } : null, pose: this.hero ? { ...this.hero.info } : null,
        hitbox: { w: this.tuning.player.size, h: this.tuning.player.size }, hitboxMarkerVisible: this.playerRect.visible,
        textures: ['body', 'head', 'weapon'].map((k) => { const t = this.textures.exists(`hero-${k}`) ? this.textures.get(`hero-${k}`).getSourceImage() : null; return t ? { k, w: t.width, h: t.height } : { k, w: 0, h: 0 }; }),
      },
      feel: {
        pops: this.pops.map((p) => ({ eid: p.eid, style: p.style, text: p.t.text, val: p.val, color: p.color })), popsCreated: this.popsCreated, popsMerged: this.popsMerged,
        playerSy: this.psq.sy(this.tuning.feel.squash, this.time.now, 0, this.state === 'move' || this.state === 'dodge'), playerSpring: this.psq.s,
        boss: this.bossInfo(),
      },
      floorTraps: this.floorTraps.map((t) => ({ id: t.id, kind: t.kind, c: t.c, r: t.r, x: t.x, y: t.y, phase: t.phase, t: t.t, toxic: t.toxic, lane: t.lane ? { x0: t.lane.x0, y0: t.lane.y0, x1: t.lane.x1, y1: t.lane.y1 } : null })),
      arrows: this.arrows.map((a) => ({ x: a.x, y: a.y })),
      weaponFx: {
        puddles: this.puddles.map((p) => ({ x: p.x, y: p.y, r: p.r, leftMs: p.left, status: p.def.status })), lobs: this.lobs.map((l) => ({ x: l.x1, y: l.y1, k: l.t / l.total })),
        booms: this.booms.map((b) => ({ x: b.x, y: b.y, phase: b.phase })), whirl: { active: !!this.whirl, leftMs: this.whirl?.left ?? 0, books: this.whirlBooks().map((b) => ({ x: b.x, y: b.y })) },
      },
      bolts: this.bolts.length,
      room: { width: COLS * TILE, height: ROWS * TILE, tile: TILE },
      dungeon: {
        seed: this.seed, floor: this.floor, floorSeed: dungeon ? this.layout.floorSeed : 0, roomId: this.roomId,
        roomType: dungeon ? this.layout.rooms[this.roomId].type : 'test', templateId: this.template?.id ?? '',
        doorsLocked: this.doorsLocked, exitActive: !!dungeon && this.layout.rooms[this.roomId].type === 'exit' && this.cleared.has(this.roomId),
        clearedRooms: [...this.cleared].sort((a, b) => a - b), visitedRooms: [...this.visited].sort((a, b) => a - b), pages: this.pages,
        roomCount: dungeon ? this.layout.rooms.length : 0,
        rooms: dungeon ? this.layout.rooms.map((r) => ({ id: r.id, gx: r.gx, gy: r.gy, type: r.type, templateId: r.templateId, doors: { ...r.doors } })) : [],
        transitions: this.transitions,
      },
      ui: {
        heartsFilled: Math.max(0, this.hp), deathOverlayVisible: this.dead, victoryVisible: this.won, minimapRooms: this.minimapRooms,
        startHintVisible: this.startHintVisible(), statusChips: this.statusTexts.filter((t) => t.visible).map((t) => t.text),
        openDoors: this.doorsLocked ? [] : this.roomDoors(), lockedDoors: this.doorsLocked ? this.roomDoors() : [],
        doorHintArrow: this.doorHintArrow,
      },
      paused: this.isPaused(),
      run: { floors: this.runFloors, floor: this.floor, won: this.won, timeMs: this.runMs, kills: this.kills, damageTaken: this.damageTaken, hitsTaken: this.hitsTaken, trapHits: this.trapHits, statusDamage: this.statusDamage, statusApplied: this.statusApplied, enemyStatusApplied: this.enemyStatusApplied },
      stamina: { value: this.stamina, max: this.tuning.stamina.max, exhausted: this.exhausted, flashMs: this.staminaFlash, denied: this.denied, exhaustedMs: this.exhaustedMs, spent: this.staminaSpent, costMult: this.stats.staminaCostMult },
      items: {
        backpack: [...this.bag.counts].map(([id, count]) => ({ id, count })), stacks: this.bag.stacks(), slotsUsed: this.bag.slotsUsed(), slots: this.bag.slots, stackCap: this.bag.cap,
        hotbar: this.hotbar.map((id) => ({ id, count: id ? this.bag.count(id) : 0 })), useCooldownMs: this.useCd, uses: this.itemUses, refused: this.itemRefused,
        panelOpen: this.bagOpen, selected: this.bagSel, ground: this.itemDrops.filter((d) => d.roomId === this.roomId).map((d) => ({ x: d.x, y: d.y, itemId: d.itemId })),
        hud: { slotsVisible: this.hotBg.filter((b) => b.visible).length, staminaBarVisible: this.stBg.visible, staminaFrac: this.stFill.width / 120 },
      },
      secondary: {
        name: this.secDef().name, kind: this.secKind(), state: this.sec.state, cooldownLeftMs: this.secCd,
        chargeFrac: this.sec.state === 'charge' ? Math.min(1, this.sec.t / (this.secDef().chargeMs ?? 700)) : 0, uses: this.secUses,
      },
      weapon: {
        id: this.weaponId, name: this.weaponName(this.weaponId), kind: this.weaponId === 'practice' ? 'melee' : this.tuning.weapons[this.weaponId].kind, comboStep: this.comboStep,
        swing: { ...this.curSwing }, playerBolts: this.playerBolts.map((b) => ({ x: b.x, y: b.y, dist: b.dist })),
      },
      cards: {
        owned: [...this.owned].map(([id, count]) => ({ id, count })), synergies: [...this.stats.synergies], stats: { ...this.stats, synergies: [...this.stats.synergies] },
        choice: { open: this.choice.open, source: this.choice.source, offers: [...this.choice.offers], history: this.choiceHistory.map((h) => ({ ...h, offers: [...h.offers] })) },
        drops: this.drops.filter((d) => d.roomId === this.roomId).map((d) => ({ x: d.x, y: d.y, cardId: d.cardId })),
        groundWeapons: this.groundWeapons.filter((w) => w.roomId === this.roomId).map((w) => ({ x: w.x, y: w.y, weapon: w.weapon })),
        pedestals: this.pedestalsHere(),
        tabOpen: this.tabOpen, codexOpen: this.codexOpen,
        codex: { collected: CARDS.filter((c) => this.codex.has(c.id)).map((c) => c.id), total: CARDS.length, shown: this.codexOpen ? CARDS.map((c) => (this.codex.has(c.id) ? c.name : '？？？')) : [], page: this.codexPage, weapons: { collected: WEAPON_IDS.filter((w) => this.weaponsSeen.has(w)), total: WEAPON_IDS.length } },
        gold: this.gold, kills: this.kills, shield: this.shield, dodgeCharges: this.dodgeCharges, maxDodgeCharges: this.stats.dodgeCharges,
        traps: this.traps.map((t) => ({ x: t.x, y: t.y, r: t.r, leftMs: t.left })),
      },
      status: this.enemies.map((e) => ({ id: e.id, burnMs: e.fx.left('burn'), soakMs: e.fx.left('slow'), list: e.fx.list.map((s) => ({ id: s.id, leftMs: s.left, stacks: s.stacks })) })),
      tuning: this.tuning,
    };
  }
}
