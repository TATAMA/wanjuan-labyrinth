/**
 * M2.10 simulation layer: ALL game rules (movement, collision, AI, combat, statuses, items, cards, dungeon flow) in world units.
 * No Phaser import and no display calls: anything the player should see or hear is emitted on `bus` (see events.ts) and drawn by
 * whatever renderer is listening (2D Phaser today, null in tests, billboard / 3D later). See docs/ARCHITECTURE.md.
 */
import { EXTRA_WEAPONS, loadTuning, WEAPON_IDS, type EnemyType, type SecondaryDef, type PuddleDef, type StatusId, type SwingStats, type TrapKind, type Tuning, type WeaponId } from '../tuning';
import { STATUS_DEFS, StatusSet, statusDef } from '../status';
import { DrainBar, Squash, fmtDamage } from '../feel';
import { floorCfg, planTraps, trapSkin, validateTraps, type TrapSpec } from '../dungeon/traps';
import weaponDoc from '../data/weapons.json';
import {
  CARDS, RARITY_COLOR, RARITY_CSS, RARITY_LABEL, SYNERGIES, cardById, computeStats, loadCodex, rewardRng, rollDrop, rollOffer, saveCodex,
  carriedCards, isDesignated, rollClearOffer, savePocket, RUN_CARDS, type Pocket,
  type CardStats,
} from '../cards';
import { parseSeed } from '../dungeon/rng';
import { checkLayout, generateFloor, type FloorLayout, type RoomNode } from '../dungeon/generate';
import {
  COLS, DIRS, DIR_VEC, OPPOSITE, ROWS, TEMPLATES, TILE, doorCells, entryTile, markers, templateById, validateTemplate,
  type Dir, type RoomType, type Template,
} from '../dungeon/templates';
import { FlowField, UNREACHABLE } from '../dungeon/pathfind';

/** M2.13: the two potions on the fixed Q (HP) and E (stamina) keys. */
export const POTION_IDS = ['hp', 'stamina'];
import { Backpack, HOTBAR_SLOTS, ITEMS, cssToInt, itemById, itemEffectText, rollItemId } from '../items';

import {
  FONT, PState, Mode, FLOOR, WALL, DOOR, Enemy, IntentKind, Intent, PopStyle, Tele, Ring, Bolt, PBolt, Trap, CardDrop, GroundWeapon, WeaponSlot, SecKind, SEC_KIND, FloorTrap, Arrow, Puddle, Lob, Boom, Whirl, SlashFx, GuardPat, WEAPON_INFO, WEAPONS_KEY, TRAP_INFO, ChoiceSource, ItemDrop, START_PEDESTAL_COLS, START_PEDESTAL_ROW, CARD_PICKUP_R, lerpColor, GameState,
} from './defs';
import { EventBus } from './events';
import { clamp, degToRad, wrapAngle, linear, radToDeg, hexColor } from './math';
import {
  clampEdicts, emptyEdicts, emptyMeta, inkOf, activeEdictNames, unlocksFor, metaRng, recordClear, saveMeta, ROSTER_B, EVENT_NAME,
  type EdictLevels, type Meta, type RoomEvent, type EventKind, type EliteAffix,
} from './expansion';
import { forbiddenTiles, stillConnected, TRAP_TILES } from '../dungeon/traps';

/** Rare-or-better normal card (書蟲巢 reward), seeded. */
function weightedRare(rng: () => number): string {
  const pool = RUN_CARDS.filter((c) => c.rarity !== 'common');
  return pool[Math.floor(rng() * pool.length)].id;
}

export type StepResult = 'won' | 'paused' | 'hitstop' | 'dead' | 'ok';

export class GameSim {
  readonly bus = new EventBus();
  /** Host input: normalised key direction (the bot overrides it). */
  keyDir = { x: 0, y: 0 };
  /** Mobile touch mode only: keyDir may carry an analog joystick vector (length < 1). */
  analogInput = false;

  constructor(tuning: Tuning) { this.tuning = tuning; applyCombatTuning(tuning); }

  /**
   * M2.10 combat RNG (crit + status-proc rolls). Before M2.10 these used Math.random, which Phaser ALSO consumes (a UUID per Text
   * object), so merely showing a damage number could change the next crit. 'seeded' (default) = mulberry32 reseeded from the run
   * seed + floor, independent of any renderer. 'legacy' = Math.random, kept only so tests can prove the refactor is otherwise exact.
   */
  rngMode: 'seeded' | 'legacy' = 'seeded';
  rngState = 1;
  reseedRng(seed: number): void { this.rngState = (Math.imul(seed >>> 0, 2654435761) ^ 0x5bd1e995) >>> 0; }
  rand(): number {
    if (this.rngMode === 'legacy') return Math.random();
    this.rngState = (this.rngState + 0x6d2b79f5) >>> 0;
    let t = this.rngState;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  tuning!: Tuning;

  mode: Mode = 'dungeon';

  feelTemplateId = 'm0_feel';

  urlSeed: number | null = null;

  // player sim state (M0)
  px = 0; py = 0; vx = 0; vy = 0;
  /** M2.10: player height above the floor (0; reserved for jumps / a 2.5D-3D view). */
  pz = 0;

  hp = 0;

  state: PState = 'idle';

  facing = { x: 1, y: 0 };

  dodgeT = -1;

  dodgeDir = { x: 1, y: 0 };

  cooldownLeft = 0;

  hitInvulnLeft = 0;

  stunLeft = 0;

  dodgeBuffer = 0;

  dead = false;

  // attack (M1)
  attackBuffer = 0;

  attackActive = 0;

  attackCd = 0;

  attackHit = new Set<number>();

  attackDir = { x: 1, y: 0 };

  swings = 0;

  attackHits = 0;

  attackSwing = 0;       // ms left of the visible swing effect

  attackSwingTotal = 1;

  // mouse aiming
  mouseSeen = false;

  cursorWorld: { x: number; y: number } | null = null;

  mouseDown = false;

  aim = { x: 1, y: 0 };

  hitStopLeft = 0;

  simSteps = 0;

  // weapons (M2)
  weaponId: WeaponSlot = 'quill';

  urlWeapon: WeaponId | null = null;

  curSwing!: SwingStats;

  comboStep = -1;

  sinceSwing = 1e9;

  swingCrit = false;

  playerBolts: PBolt[] = [];

  // page cards (M2)
  owned = new Map<string, number>();

  stats: CardStats = computeStats(new Map());

  choice: { open: boolean; source: ChoiceSource | null; offers: string[]; roomId: number } = { open: false, source: null, offers: [], roomId: -1 };

  choiceHistory: Array<{ source: ChoiceSource; floor: number; roomId: number; offers: string[]; picked: string }> = [];

  tabOpen = false;

  codexOpen = false;

  codex = new Set<string>();
  /** M3 指定口袋 (permanent; loaded by the host from localStorage before restart()). */
  pocket: Pocket = { owned: [], carry: null };
  pocketOpen = false;
  /** M3 hotkey cards (R / F / V): card id per slot, and uses left per active card id this run. */
  cardHot: Array<string | null> = [null, null, null];
  cardUses = new Map<string, number>();
  cardCd = 0;
  cardHotFlash: Array<{ ms: number; color: number }> = [{ ms: 0, color: 0 }, { ms: 0, color: 0 }, { ms: 0, color: 0 }];
  cardsUsed = 0;
  binderRefused = 0;
  carriedThisRun: string[] = [];
  clearsThisSession = 0;

  // ---- M3 4.5 expansion: 禁書令 + per-run variety
  meta: Meta = emptyMeta();
  /** Debug / query override of the clear count (?clears=N); null = use meta. */
  clearsOverride: number | null = null;
  /** Clauses chosen for the next run (edited in the 借閱櫃台 panel). */
  edictSel: EdictLevels = emptyEdicts();
  /** Clauses active in the current run. */
  edicts: EdictLevels = emptyEdicts();
  edictOpen = false;
  eventOpen: RoomEvent | null = null;
  events: RoomEvent[] = [];
  inkPools: Array<{ x: number; y: number; r: number; warn: number; left: number; tick: number; src: string }> = [];
  floorMs = 0;
  tide = { phase: 'off' as 'off' | 'warn' | 'on', t: 0, depth: 0, tick: 0 };
  elitesPlaced = new Set<number>();
  challenge: { ev: RoomEvent; left: number } | null = null;
  lastClearBadges: string[] = [];

  gold = 0;

  kills = 0;

  killsTowardHeal = 0;

  shield = 0;

  dodgeCharges = 1;

  critReady = false;

  lastHitBlocked = false;

  traps: Trap[] = [];

  drops: CardDrop[] = [];

  groundWeapons: GroundWeapon[] = [];

  lastKill = { x: 400, y: 240 };

  // run structure (M2.5)
  runFloors = 5;

  won = false;

  runMs = 0;

  damageTaken = 0;

  hitsTaken = 0;

  godMode = false;

  botOn = false;

  botDir = { x: 0, y: 0 };

  botReact = 0;

  tonicForce: boolean | null = null;

  // stamina (體力) + consumables (M2.6)
  stamina = 100;

  staminaIdle = 0;

  exhausted = false;

  staminaFlash = 0;

  denyCd = 0;

  denied = 0;

  exhaustedMs = 0;

  staminaSpent = 0;

  secPaid = 0;

  bag = new Backpack(12, 6);

  hotbar: Array<string | null> = [null, null, null, null];

  useCd = 0;

  itemUses = 0;

  itemRefused = 0;

  fullMsgCd = 0;

  itemDrops: ItemDrop[] = [];

  lying = new Set<number>();

  roomKills = 0;

  bagOpen = false;

  bagSel: string | null = null;

  hotFlash: Array<{ ms: number; color: number }> = [{ ms: 0, color: 0 }, { ms: 0, color: 0 }, { ms: 0, color: 0 }, { ms: 0, color: 0 }];
  quickFlash: Record<'hp' | 'stamina', { ms: number; color: number }> = { hp: { ms: 0, color: 0 }, stamina: { ms: 0, color: 0 } };

  // statuses (M2.7)
  pst = new StatusSet();

  ward = 0;

  stunImmune = 0;

  dotFlash = 0;

  wardMsgCd = 0;

  bleedLast = { x: 0, y: 0 };

  statusDamage = 0;

  statusApplied = 0;

  enemyStatusApplied = 0;

  botBlind = false;

  trapHits = 0;

  // floor traps + new weapons (M2.7)
  floorTraps: FloorTrap[] = [];

  arrows: Arrow[] = [];

  nextTrapId = 1;

  puddles: Puddle[] = [];

  lobs: Lob[] = [];

  booms: Boom[] = [];

  whirl: Whirl | null = null;

  delayed: Array<{ t: number; fn: () => void }> = [];

  extraPed: WeaponId[] = [];

  weaponsSeen = new Set<string>();

  // secondary attack (right click / K)
  rightDown = false;

  keyK = false;

  secBuffer = 0;

  secCd = 0;

  secUses = 0;

  sec = { state: 'none' as 'none' | 'charge' | 'thrust', t: 0, dx: 1, dy: 0, sx: 0, sy: 0, power: 1, hit: new Set<number>() };

  quiet = false;

  popNext: PopStyle | null = null;

  popColor = '';

  popTag = '';   // word shown next to a big number (暴擊 / 鞭梢)

  // enemies
  enemies: Enemy[] = [];

  bolts: Bolt[] = [];

  enemyChase = true;

  nextEnemyId = 1;

  flow = new FlowField(COLS, ROWS);

  flowTile = { c: -1, r: -1 };
  // 2026-12-25: exit-room adds (2 小怪, respawn while the guardian / 館長 lives) and boss navigation
  bossFight = false;
  bossAddType = 'inkblot';
  bossAddPending: Array<{ x: number; y: number; left: number; total: number; type: string }> = [];
  bossAddTimers: number[] = [];
  bossAddSeq = 0;
  bossNav = new Map<number, { ax: number; ay: number; t: number; dx: number; dy: number; hold: number; side: number }>();

  flowAge = 0;

  // dungeon
  seed = 0;

  floor = 1;

  layout!: FloorLayout;

  roomId = 0;

  grid: number[][] = [];

  template!: Template;

  doorsLocked = false;

  cleared = new Set<number>();

  visited = new Set<number>();

  collected = new Set<number>(); // treasure rooms whose page was taken

  pages = 0;

  transitions = 0;

  leftStartOnce = false;          // start-room hint hidden after leaving the start room the first time

  /** Fresh run. Feel mode: reload the M0 test room. Dungeon: floor 1 (same seed if ?seed= was given). */
  restart(): void {
    const t = this.tuning;
    this.closeChoiceUi();
    this.closePanels();
    this.won = false; this.runMs = 0; this.damageTaken = 0; this.hitsTaken = 0;
    this.secCd = 0; this.secBuffer = 0; this.secUses = 0; this.sec.state = 'none'; this.rightDown = false; this.keyK = false;
    this.bus.emit({ type: 'runReset' });
    this.owned.clear();
    this.cardHot = Array.from({ length: t.cards.hotkeys ?? 3 }, () => null); this.cardUses.clear(); this.cardCd = 0; this.cardsUsed = 0; this.binderRefused = 0;
    this.cardHotFlash = this.cardHot.map(() => ({ ms: 0, color: 0 }));
    this.stats = computeStats(this.owned);
    this.gold = 0; this.kills = 0; this.killsTowardHeal = 0; this.critReady = false;
    this.drops = []; this.groundWeapons = []; this.choiceHistory = []; this.pickupOffer = null; this.ignoredDrops.clear();
    this.pst.clear(); this.ward = 0; this.stunImmune = 0; this.dotFlash = 0; this.statusDamage = 0; this.statusApplied = 0; this.enemyStatusApplied = 0; this.trapHits = 0;
    this.floorTraps = []; this.arrows = []; this.puddles = []; this.lobs = []; this.booms = []; this.whirl = null; this.delayed = [];
    this.extraPed = [];
    this.itemDrops = []; this.lying.clear(); this.bag.clear(); this.hotbar = [null, null, null, null]; this.useCd = 0; this.itemUses = 0; this.itemRefused = 0;
    this.bagSel = null; this.stamina = t.stamina.max; this.exhausted = false; this.staminaIdle = 0; this.staminaFlash = 0; this.denyCd = 0;
    this.denied = 0; this.exhaustedMs = 0; this.staminaSpent = 0; this.secPaid = 0; this.syncBag();
    this.setWeapon(this.mode === 'feel' ? (this.urlWeapon ?? 'practice') : (this.urlWeapon ?? t.weapons.startWeapon), false);
    // M3: 指定卡 chosen in the 指定口袋 start in hand (they take binder slots); a carried weapon card sets the starting weapon.
    this.edicts = this.mode === 'dungeon' && this.edictsUnlocked() ? clampEdicts(this.edictSel) : emptyEdicts();
    this.planEvents();
    this.inkPools = []; this.challenge = null; this.eventOpen = null; this.pickupOffer = null;
    this.carriedThisRun = this.mode === 'dungeon' ? carriedCards(this.pocket, this.carryMax()) : [];
    for (const id of this.carriedThisRun) {
      const w = cardById(id)?.effect.weapon;
      if (w && !this.urlWeapon && (WEAPON_IDS as string[]).includes(w)) this.setWeapon(w as WeaponSlot, false);
      this.giveCard(id, false);
    }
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
      this.reseedRng(this.urlSeed ?? 1);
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

  resetPlayerTimers(): void {
    this.dodgeT = -1; this.cooldownLeft = 0; this.hitInvulnLeft = 0; this.stunLeft = 0; this.dodgeBuffer = 0;
    this.attackBuffer = 0; this.attackActive = 0; this.attackCd = 0; this.attackHit.clear();
    this.sec.state = 'none'; this.secBuffer = 0;
    this.dodgeCharges = this.stats.dodgeCharges; this.comboStep = -1; this.sinceSwing = 1e9; this.hitStopLeft = 0;
  }

  setupFeelRoom(): void {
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

  startFloor(floor: number): void {
    this.floor = floor;
    this.floorMs = 0; this.tide = { phase: 'off', t: 0, depth: 0, tick: 0 }; this.elitesPlaced = new Set();
    this.reseedRng(this.seed * 31 + floor);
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

  nextFloor(): void {
    this.resetPlayerTimers();
    this.vx = this.vy = 0;
    this.startFloor(this.floor + 1);
  }

  anyDoorDir(id: number): Dir {
    const r = this.layout.rooms[id];
    return DIRS.find((d) => r.doors[d] >= 0) ?? 'w';
  }

  /** Enter a room. fromDir = the side of the NEW room the player comes in through (null = spawn in centre). */
  enterRoom(id: number, fromDir: Dir | null): void {
    const node = this.layout.rooms[id];
    if (this.mode === 'dungeon' && this.transitions > 0 && this.roomId === this.layout.startId && id !== this.roomId) this.leftStartOnce = true;
    this.roomId = id;
    this.template = templateById(node.templateId)!;
    this.grid = this.buildGrid(this.template, node.doors);
    const firstVisit = !this.visited.has(id);
    this.visited.add(id);
    this.clearEnemies();
    this.inkPools = []; this.challenge = null; this.eventOpen = null;
    this.bossAddPending = []; this.bossAddTimers = []; this.bossFight = false;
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

  markerType(ch: string): string {
    return ch === 'r' ? 'scribe' : ch === 'h' ? 'tome' : 'inkblot';
  }

  /** Per-floor multipliers (all in tuning.scaling). Windups are never scaled, so telegraphs stay equally readable. */
  floorMult(): { hp: number; dmg: number; spd: number; cd: number } {
    const s = this.tuning.scaling, f = Math.max(0, this.floor - 1);
    return { hp: 1 + s.hpPerFloor * f, dmg: 1 + s.damagePerFloor * f, spd: 1 + s.speedPerFloor * f, cd: Math.max(s.minCooldownMult, 1 - s.cooldownPerFloor * f) };
  }

  dmgOf(base: number): number {
    return base <= 0 ? 0 : Math.max(1, Math.min(base + 1, Math.round(base * this.floorMult().dmg)));
  }

  pickSpawn(ch: 'c' | 'r' | 'h' | 'extra', rng: () => number): string {
    const rows = this.tuning.dungeon.spawnTable[ch].filter((r) => r.from <= this.floor && (r.to === undefined || this.floor <= r.to));
    const total = rows.reduce((a, r) => a + r.weight, 0);
    let x = rng() * total;
    for (const r of rows) { x -= r.weight; if (x < 0) return r.type; }
    return rows[rows.length - 1].type;
  }

  /** Spawn a room's enemies from its markers (type picked by floor + seed), plus floor-scaled extras in combat rooms. Returns the count. */
  spawnRoomEnemies(id: number): number {
    const node = this.layout.rooms[id];
    const delay = this.tuning.dungeon.enemySpawnDelayMs;
    const rng = rewardRng(this.seed, this.floor, id, 'spawns');
    const isBoss = node.type === 'exit' && this.floor >= this.runFloors;
    let n = 0;
    if (node.type === 'exit') this.bossAddType = this.rosterType(this.pickSpawn('extra', rng));
    for (const m of markers(this.template).filter((k) => 'crh'.includes(k.ch))) {
      const type = m.ch === 'h' && node.type === 'exit' ? (isBoss ? 'boss' : 'guardian') : this.rosterType(this.pickSpawn(m.ch as 'c' | 'r' | 'h', rng));
      if (node.type === 'exit' && m.ch !== 'h') { this.bossAddType = type; continue; } // 2026-12-25: exit rooms use exactly 2 adds (below)
      this.spawnEnemy(type, (m.c + 0.5) * TILE, (m.r + 0.5) * TILE, delay);
      n++;
    }
    if (node.type === 'exit') n += this.spawnBossAdds(id, delay);
    if (node.type === 'combat') {
      const sc = this.tuning.scaling;
      let extra = Math.floor(sc.extraEnemiesPerFloor * (this.floor - 1) + rng());
      extra = Math.min(extra, Math.max(0, sc.maxEnemies - n));
      for (let tries = 0; extra > 0 && tries < 60; tries++) {
        const c = 1 + Math.floor(rng() * (COLS - 2)), r = 1 + Math.floor(rng() * (ROWS - 2));
        if (this.grid[r][c] !== FLOOR || this.floorTraps.some((tr) => c >= tr.c && c < tr.c + tr.size && r >= tr.r && r < tr.r + tr.size)) continue;
        const x = (c + 0.5) * TILE, y = (r + 0.5) * TILE;
        if (Math.hypot(x - this.px, y - this.py) < sc.minExtraDistancePx) continue;
        if (this.enemies.some((e) => Math.hypot(e.x - x, e.y - y) < 44)) continue;
        this.spawnEnemy(this.rosterType(this.pickSpawn('extra', rng)), x, y, delay);
        extra--; n++;
      }
    }
    if (node.type === 'combat' && this.ev(3) > 0) this.spawnExtraEnemies(this.ev(3), delay);
    if (node.type === 'combat') this.placeElites(id, delay);
    return n;
  }

  buildGrid(t: Template, doors: Record<Dir, number>): number[][] {
    const g: number[][] = t.rows.map((row) => [...row].map((ch): number => (ch === "#" ? WALL : FLOOR)));
    for (const d of DIRS) if (doors[d] >= 0) for (const c of doorCells(d)) g[c.r][c.c] = DOOR;
    return g;
  }

  findMarker(ch: string): { x: number; y: number } | null {
    const m = markers(this.template).find((k) => k.ch === ch);
    return m ? { x: (m.c + 0.5) * TILE, y: (m.r + 0.5) * TILE } : null;
  }

  spawnEnemy(type: string, x: number, y: number, delay: number): void {
    const def = this.tuning.enemyTypes[type] ?? this.tuning.enemyTypes.inkblot;
    const color = hexColor(def.color);
    const m = this.floorMult();
    const hp = Math.max(1, Math.round(def.hp * m.hp * this.enemyHpMult(type)));
    this.enemies.push({
      id: this.nextEnemyId++, type, def, x, y, vx: 0, vy: 0, hp,
      backoffLeft: 0, stunLeft: 0, flashLeft: 0, spawnLeft: delay, fireCd: (def.fireCooldownMs ?? 0) * 0.6, windupLeft: 0, color, z: 0,
      fx: new StatusSet(), lx: x, ly: y,
      st: 'move', stT: 0, dx: 1, dy: 0, tx: x, ty: y, pat: 0, combo: 0, phase2: false,
      maxHp: hp, dmg: this.enemyDmg(type, this.dmgOf(def.contactDamage)), spd: m.spd * (1 + 0.08 * this.ev(4)), cdm: m.cd, tele: null,
    });
    // 2027-01-03: ~25% of regular enemies (not guardians / bosses) spawn shielded; seeded per enemy id like the rest of the sim
    const sh = this.enemies[this.enemies.length - 1];
    const cb = (this.tuning as unknown as { combat?: Partial<{ shieldChance: number; shieldHits: number }> }).combat ?? {};
    if (def.behavior !== 'guardian' && metaRng(this.seed, this.floor, this.roomId, 'shield:' + sh.id)() < (cb.shieldChance ?? 0.25)) {
      sh.shieldHits = sh.shieldMax = Math.max(1, Math.round(cb.shieldHits ?? 3));
    }
  }

  /** Shielded regular enemy whose paper shield is still up: hits damage it but cannot interrupt its wind-up / attack. */
  shielded(e: Enemy): boolean { return (e.shieldHits ?? 0) > 0; }

  clearEnemies(): void {
    this.enemies = [];
    this.bus.emit({ type: 'entitiesCleared' });
    this.bolts = [];
    this.playerBolts = [];
    this.traps = [];
    this.puddles = []; this.lobs = []; this.booms = []; this.whirl = null; this.delayed = []; this.arrows = [];
  }

  /** Raw damage + knockback + stun. kb/stun default to the current swing. Handles kills. */
  damageEnemy(e: Enemy, dmg: number, nx: number, ny: number, kb?: number, stun?: number): void {
    const style = this.popNext ?? 'hit', tag = this.popTag;
    this.popNext = null; this.popTag = '';
    if (!this.enemies.includes(e)) return;
    const sw = this.curSwing;
    if (e.paperArmor && e.paperArmor > 0 && dmg < 999) { e.paperArmor -= dmg; dmg *= 0.5; if (e.paperArmor <= 0) { e.paperArmor = 0; this.floatText(e.x, e.y - e.def.size, '紙甲破裂', '#f4ecd0'); } }
    e.hp -= dmg;
    e.flashLeft = 90;
    if (dmg < 999) {
      this.bus.emit({ type: 'hit', id: e.id, x: e.x, y: e.y - e.def.size / 2 - 6, z: 0, amount: dmg, style, color: style === 'dot' ? this.popColor : '', tag,
        squash: -this.tuning.feel.squash.hitSquash * (style === 'dot' ? 0.25 : Math.min(1.4, 0.55 + dmg * 0.25)) });
    }
    let st = stun ?? sw.enemyStunMs;
    let k = kb ?? sw.knockbackSpeed;
    if (e.def.armor) { st = 0; k *= 0.2; }          // guardians don't flinch
    const wasShielded = this.shielded(e) && dmg < 999;
    if (wasShielded) {
      st = 0; k *= 0.2;                             // shield up: super armour, the wind-up / attack is not interrupted
      if (style !== 'dot') {                        // damage-over-time ticks don't wear the shield down
        e.shieldHits = (e.shieldHits ?? 0) - 1;
        if ((e.shieldHits ?? 0) <= 0) { e.shieldHits = 0; this.floatText(e.x, e.y - e.def.size, '護盾破裂', '#e8d08c'); }
      }
    }
    if (e.def.behavior === 'turret') k = 0;
    if (st > 0) { e.stunLeft = Math.max(e.stunLeft, st); e.windupLeft = 0; if (e.st !== 'move') this.setSt(e, 'move'); e.tele = null; } // a hit interrupts a wind-up
    if (k > 0) { e.vx = nx * k; e.vy = ny * k; }
    if (e.hp <= 1e-6) {
      this.enemies = this.enemies.filter((q) => q !== e);
      this.bus.emit({ type: 'death', id: e.id, x: e.x, y: e.y, kind: e.type });
      this.onEnemyKilled(e);
      if (this.mode === 'dungeon' && e.def.behavior === 'guardian') this.onBossDefeated();
      if (this.enemies.length === 0 && this.mode === 'dungeon') this.onRoomCleared();
    }
  }

  /** A weapon hit (melee swing or ink bolt): card multipliers, crit, statuses, then damage. */
  hitEnemy(e: Enemy, base: number, nx: number, ny: number, sw: SwingStats): void {
    const s = this.stats;
    let dmg = base * s.dmgMult * this.weakMult();
    const crit = this.swingCrit || (s.crit > 0 && this.rand() < s.crit);
    if (crit) dmg *= s.critMult;
    if (e.fx.has('slow')) dmg *= s.soakDmgMult;
    if (s.burnDps > 0) this.applyBurn(e, s.burnDps, s.burnMs);
    if (s.soakSlow > 0) this.applyEnemyStatus(e, 'slow', s.soakMs, s.soakSlow);
    if (s.venomStacks > 0) this.applyEnemyStatus(e, 'poison', undefined, undefined, s.venomStacks);
    if (sw.fx && (sw.fx.chance ?? 1) >= this.rand()) this.applyEnemyStatus(e, sw.fx.status, sw.fx.ms, sw.fx.power);
    const ex = e.x, ey = e.y;
    this.popNext = crit || this.popNext === 'big' ? 'big' : 'hit';
    if (crit) this.popTag = '暴擊';
    this.damageEnemy(e, dmg, nx, ny, sw.knockbackSpeed, sw.enemyStunMs);
    if (crit && !this.tuning.feel.damageNumbers.enabled) this.floatText(ex, ey - 22, '暴擊', '#ffd34a');
  }

  applyBurn(e: Enemy, dps: number, ms: number): void {
    this.applyEnemyStatus(e, 'burn', ms, dps);
  }

  /** Put a status on an enemy (cards, weapons, traps). Armoured enemies (guardians, boss) shrug off stun. */
  applyEnemyStatus(e: Enemy, id: StatusId, ms?: number, power?: number, stacks = 1): void {
    if (!this.enemies.includes(e)) return;
    const T = this.tuning.status.enemy;
    const fresh = !e.fx.has(id);
    if (id === 'burn') e.fx.apply('burn', ms ?? 2500, { power: power ?? 1, tickMs: this.tuning.cards.burnTickMs });
    else if (id === 'poison') e.fx.apply('poison', ms ?? T.poison.durationMs, { power: power ?? T.poison.dps, stacks, maxStacks: T.poison.maxStacks, tickMs: T.poison.tickMs });
    else if (id === 'slow') e.fx.apply('slow', ms ?? 1500, { power: power ?? T.slow.power });
    else if (id === 'bleed') { if (fresh) { e.lx = e.x; e.ly = e.y; } e.fx.apply('bleed', ms ?? 3000, { power: 1 }); }
    else if (id === 'stun') {
      if (e.def.armor || this.shielded(e)) return;
      const d = ms ?? 500;
      e.stunLeft = Math.max(e.stunLeft, d); e.windupLeft = 0; if (e.st !== 'move') this.setSt(e, 'move'); e.tele = null;
      e.fx.apply('stun', d);
    } else return;
    if (fresh) this.enemyStatusApplied++;
    this.bus.emit({ type: 'statusChanged', id: e.id, status: id, on: true });
  }

  /** Damage multiplier from the player's own 虛弱 status. */
  weakMult(): number { return this.pst.has('weaken') ? this.tuning.status.player.weaken.dmgMult : 1; }

  /** Per-frame status work for one enemy: bleed (distance moved), then the timers with burn / poison ticks. False if it died. */
  tickEnemyStatus(e: Enemy, dtMs: number): boolean {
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

  onEnemyKilled(e: Enemy): void {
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
      if (r() < it.enemyDropChance) this.dropItemMaybe(rollItemId(r, it.types, this.floor), e.x, e.y, `edrop:${this.roomKills}`);
    }
    // 禁書令 11 墨跡回流 / 精英「濕墨」: the fallen enemy leaves an ink pool (0.6 s pale warning first)
    if (this.mode === 'dungeon' && (this.ev(11) > 0 || e.elite === 'wet') && e.def.behavior !== 'guardian') {
      this.inkPools.push({ x: e.x, y: e.y, r: 32, warn: 600, left: 4200, tick: 0, src: e.elite === 'wet' ? 'wet' : 'return' });
    }
    if (this.challenge && this.challenge.ev.roomId === this.roomId) this.challengeKill();
    // 連鎖引用: ink burst
    if (s.chainDmg > 0) {
      this.fxBurst(e.x, e.y, s.chainRadius, 0x6b4ad8);
      for (const o of [...this.enemies]) {
        const d = Math.hypot(o.x - e.x, o.y - e.y);
        if (d < s.chainRadius + o.def.size / 2) this.damageEnemy(o, s.chainDmg * s.dmgMult, (o.x - e.x) / (d || 1), (o.y - e.y) / (d || 1), 120, 80);
      }
    }
  }

  onRoomCleared(): void {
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
      if (r() < (type === 'combat' ? it.clearDropChance : it.guardianDropChance)) this.dropItemMaybe(rollItemId(r, it.types, this.floor), this.lastKill.x + 30, this.lastKill.y, 'itemdrop');
    }
    this.doorsLocked = false;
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

  victory(): void {
    this.won = true;
    this.mouseDown = false; this.rightDown = false; this.attackBuffer = 0; this.sec.state = 'none';
    this.bolts = [];
    this.bus.emit({ type: 'victory' });
    this.showBanner('通關！');
    // M3: clear reward = pick exactly one 指定卡 you do not own yet (death gives nothing).
    const offers = rollClearOffer(this.seed, this.pocket.owned.length + this.clearsThisSession, this.pocket.owned, this.tuning.cards.clearWeights ?? { common: 0, rare: 70, legendary: 30 });
    this.clearsThisSession++;
    if (offers.length) this.openChoice('clear', offers);
    if (this.mode === 'dungeon') {
      this.lastClearBadges = recordClear(this.meta, inkOf(this.edicts), String(this.weaponId));
      saveMeta(this.meta);
    }
  }

  /** Cards held in this run's binder (stacks count per copy). */
  binderCount(): number { return [...this.owned.values()].reduce((a, n) => a + n, 0); }
  binderMax(): number { const b = this.tuning.cards.binderMax ?? 12; const lv = this.ev(8); return lv === 0 ? b : lv === 1 ? Math.min(b, 10) : Math.min(b, 8); }

  /** Put a hotkey (active) card into the first free hotkey slot. */
  private slotActive(id: string): void {
    if (this.cardHot.includes(id)) return;
    const i = this.cardHot.indexOf(null);
    if (i >= 0) this.cardHot[i] = id;
  }

  /** M3: use the hotkey card in slot i (R / F / V). Instant, no input lock; each use spends one charge. */
  useCard(i: number): boolean {
    if (this.dead || this.won || this.isPaused() || i < 0 || i >= this.cardHot.length) return false;
    const id = this.cardHot[i], c = id ? cardById(id) : undefined;
    const flash = (color: number) => { this.cardHotFlash[i] = { ms: 320, color }; };
    if (!id || !c?.active) { flash(0x8a7a9a); return false; }
    if (this.cardCd > 0) { flash(0x8a7a9a); return false; }
    const a = c.active;
    if (a.kind === 'heal') {
      if (this.hp >= this.maxHp()) { flash(0xff5a4a); this.floatText(this.px, this.py - 26, '生命已滿', '#ffb070'); return false; }
      this.hp = Math.min(this.maxHp(), this.hp + (a.amount ?? 1));
      this.floatText(this.px, this.py - 26, `+${a.amount ?? 1} 生命`, '#7fff8a');
    } else {
      const r = a.radius ?? 100;
      for (const e of [...this.enemies]) {
        const dx = e.x - this.px, dy = e.y - this.py, d = Math.hypot(dx, dy);
        if (d > r + 10) continue;
        const nx = d > 0.01 ? dx / d : 1, ny = d > 0.01 ? dy / d : 0;
        this.damageEnemy(e, (a.dmg ?? 1) * this.stats.dmgMult, nx, ny, a.kind === 'push' ? 220 : 60, a.kind === 'push' ? 250 : 0);
      }
      this.fxRing(this.px, this.py, 10, r, 300, a.kind === 'push' ? 0xbfe8ff : 0xffd27a);
    }
    this.beep(520, 90, 'triangle', 0.05, 780);
    this.cardCd = this.tuning.cards.cardUseCooldownMs ?? 350;
    this.cardsUsed++;
    flash(0x7fff8a);
    const left = (this.cardUses.get(id) ?? a.uses) - 1;
    if (left > 0) this.cardUses.set(id, left);
    else {
      // used up: the card leaves the binder (a 指定卡 stays in the 指定口袋, only this run's copy is spent)
      this.cardUses.delete(id);
      this.owned.delete(id);
      this.cardHot[i] = null;
      for (const [oid] of this.owned) { const oc = cardById(oid); if (oc?.active) this.slotActive(oid); }
      this.floatText(this.px, this.py - 40, `「${c.name}」用完了`, '#cfc3a0');
      this.refreshStats();
    }
    this.rebuildCardIcons();
    return true;
  }

  /** M3: toggle a 指定卡 to start in hand next run (max carryMax). Returns the new carry list. */
  toggleCarry(id: string): string[] {
    if (!this.pocket.owned.includes(id)) return carriedCards(this.pocket, this.tuning.cards.carryMax ?? 3);
    const max = this.carryMax();
    const cur = carriedCards(this.pocket, max);
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : cur.length < max ? [...cur, id] : cur;
    this.pocket.carry = next;
    savePocket(this.pocket);
    return next;
  }

  /** Run summary shown on the victory screen. */
  victorySummary(): string {
    const sec = Math.floor(this.runMs / 1000);
    const cards = [...this.owned.values()].reduce((a, n) => a + n, 0);
    return (`通關 ${this.runFloors} 層    用時 ${Math.floor(sec / 60)} 分 ${sec % 60} 秒\n擊倒 ${this.kills} 個敵人    書頁 ${this.pages}    墨錠 ${this.gold}\n書頁卡 ${cards} 張    武器：${this.weaponName(this.weaponId)}    受傷 ${this.hitsTaken} 次`);
  }

  solidAt(x: number, y: number): boolean {
    return this.solidTile(Math.floor(x / TILE), Math.floor(y / TILE));
  }

  solidTile(c: number, r: number): boolean {
    if (c < 0 || r < 0 || c >= COLS || r >= ROWS) return true;
    const v = this.grid[r][c];
    return v === WALL || (v === DOOR && this.doorsLocked);
  }

  boxHitsWall(cx: number, cy: number, half: number): boolean {
    const e = 0.001;
    return (
      this.solidAt(cx - half, cy - half) || this.solidAt(cx + half - e, cy - half) ||
      this.solidAt(cx - half, cy + half - e) || this.solidAt(cx + half - e, cy + half - e)
    );
  }

  /** Axis-separated move with wall collision, in small steps so fast dodges can't tunnel. */
  moveWithCollision(dx: number, dy: number, size: number, p: { x: number; y: number }): { x: number; y: number; hitX: boolean; hitY: boolean } {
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

  movePlayer(dx: number, dy: number): void {
    const r = this.moveWithCollision(dx, dy, this.tuning.player.size, { x: this.px, y: this.py });
    this.px = r.x; this.py = r.y;
    if (r.hitX) this.vx = 0;
    if (r.hitY) this.vy = 0;
  }

  moveEnemy(e: Enemy, dx: number, dy: number): void {
    const r = this.moveWithCollision(dx, dy, e.def.size, { x: e.x, y: e.y });
    e.x = r.x; e.y = r.y;
    if (r.hitX) e.vx = 0;
    if (r.hitY) e.vy = 0;
  }

  /** True if a box of `half` can slide in a straight line from a to b without touching a wall. */
  clearLine(ax: number, ay: number, bx: number, by: number, half: number): boolean {
    const d = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(1, Math.ceil(d / 6));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      if (this.boxHitsWall(ax + (bx - ax) * t, ay + (by - ay) * t, half)) return false;
    }
    return true;
  }

  awayFromPlayer(e: Enemy): { x: number; y: number } {
    const dx = e.x - this.px, dy = e.y - this.py;
    const d = Math.hypot(dx, dy);
    return d > 0.5 ? { x: dx / d, y: dy / d } : { x: -this.facing.x, y: -this.facing.y };
  }

  /** Push the enemy out to separationPx from the player, trying other directions if a wall blocks. */
  separateEnemy(e: Enemy): void {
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

  inputDir(): { x: number; y: number } {
    if (this.botOn) return { ...this.botDir };
    const x = this.keyDir.x, y = this.keyDir.y;   // host input: -1 / 0 / +1 per axis (raw keys, not normalised)
    const len = Math.hypot(x, y);
    if (this.analogInput && len > 0 && len < 1) return { x, y };   // mobile joystick: partial tilt = slower acceleration
    return len > 0 ? { x: x / len, y: y / len } : { x: 0, y: 0 };
  }

  isInvulnerable(): boolean {
    return this.hitInvulnLeft > 0 || this.inIFrameWindow();
  }

  inIFrameWindow(): boolean {
    const d = this.tuning.dodge;
    return this.dodgeT >= 0 && this.dodgeT >= d.iFrameStartMs && this.dodgeT < Math.min(d.durationMs, d.iFrameEndMs + this.stats.iframeBonusMs);
  }

  /** Apply a hit to the player from a source point. Returns true if it landed. */
  hurtPlayer(srcX: number, srcY: number, dmg: number, enemy: Enemy | null, fx?: { status: StatusId; ms?: number }): boolean {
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
    this.bus.emit({ type: 'hit', id: 0, x: this.px, y: this.py - 18, z: 0, amount: dmg, style: 'player', color: '', tag: '', squash: -this.tuning.feel.squash.hitSquash });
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

  slowMult(): number { return this.pst.has('slow') ? this.tuning.status.player.slow.speedMult : 1; }

  /** Inflict a status on the player. Honors the 淨化墨水 ward, stun immunity and the 防蠹書套 resist. Returns true if it took hold. */
  inflictPlayer(id: StatusId, ms?: number): boolean {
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
    this.bus.emit({ type: 'statusChanged', id: 0, status: id, on: true });
    return true;
  }

  /** Damage over time: never lethal (leaves 1 HP) unless tuning.status.player.dotLethal. */
  dotHurt(n: number): void {
    if (this.dead || n <= 0) return;
    const before = this.hp;
    this.hp = this.tuning.status.player.dotLethal ? Math.max(0, this.hp - n) : Math.max(1, this.hp - n);
    const lost = before - this.hp;
    if (lost > 0) {
      this.damageTaken += lost; this.statusDamage += lost; this.dotFlash = 200;
      this.bus.emit({ type: 'hit', id: 0, x: this.px + 10, y: this.py - 20, z: 0, amount: lost, style: 'player', color: '#ff6a5a', tag: '', squash: 0 });
      this.beep(120, 90, 'square', 0.035, 90);
    }
    if (this.godMode) this.hp = this.maxHp();
    if (this.hp <= 0) this.die(null);
  }

  updatePlayerStatus(dtMs: number): void {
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
  cleansePlayer(mode: 'dot' | 'all'): number {
    const ids: StatusId[] = mode === 'all' ? STATUS_DEFS.map((s) => s.id) : ['burn', 'poison', 'bleed'];
    const gone = this.pst.clear(ids);
    if (gone.includes('stun')) this.stunLeft = 0;
    if (mode === 'all') this.ward = this.tuning.status.player.wardMs;
    return gone.length;
  }

  die(killer: Enemy | null): void {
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
    this.bolts = [];
  }

  /**
   * Advance the world by one frame (deltaMs is clamped to 50 ms). Returns which path the frame took so the host can present it
   * exactly like the pre-M2.10 scene did: 'won' / 'paused' / 'hitstop' froze the world, 'dead' only counts time, 'ok' = full step.
   */
  step(deltaMs: number): StepResult {
    const dtMs = Math.min(deltaMs, 50);
    const dt = dtMs / 1000;
    const t = this.tuning;

    // victory screen: the world freezes
    if (this.won) return 'won';

    // card choice / TAB / codex panels pause the whole simulation
    if (this.isPaused()) return 'paused';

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
    this.useCd = Math.max(0, this.useCd - dtMs);
    this.cardCd = Math.max(0, this.cardCd - dtMs);
    for (const f of this.cardHotFlash) f.ms = Math.max(0, f.ms - dtMs);
    this.denyCd = Math.max(0, this.denyCd - dtMs);
    this.staminaFlash = Math.max(0, this.staminaFlash - dtMs);
    this.fullMsgCd = Math.max(0, this.fullMsgCd - dtMs);
    for (const f of this.hotFlash) f.ms = Math.max(0, f.ms - dtMs);
    for (const f of Object.values(this.quickFlash)) f.ms = Math.max(0, f.ms - dtMs);

    // hit-stop: briefly freeze the simulation after a melee hit so it feels punchy
    if (this.hitStopLeft > 0 && !this.dead) {
      this.hitStopLeft = Math.max(0, this.hitStopLeft - deltaMs);
      this.attackSwing = Math.max(0, this.attackSwing - deltaMs * 0.35); // swing lingers during the freeze
      return 'hitstop';
    }
    this.simSteps++;
    if (!this.dead) this.runMs += dtMs;

    if (this.dead) {
      this.state = 'dead';
      this.dodgeBuffer = 0;
      this.attackBuffer = 0;
      return 'dead';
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
      this.bus.emit({ type: 'dodge', id: 0, dx: this.dodgeDir.x, dy: this.dodgeDir.y });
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
        // 2026-12-27 (user: heavy ice-skating drift): grounded movement. Velocity follows the input directly:
        // full speed on the first step, instant direction reversal, no momentum carried from knockback / dodge leftovers.
        // Analog joystick vectors (length < 1) scale the speed. Speed modifiers (charge slow, exhausted, slow status,
        // moveMult cards) still apply through maxSp.
        // (inputDir keeps an analog joystick vector's length < 1 and normalises keyboard / diagonal input to length 1)
        this.vx = dir.x * maxSp; this.vy = dir.y * maxSp;
        this.state = 'move';
      } else {
        // release = stop right now (no slide). Knockback still slides, but only while stunned (branch above).
        this.vx = 0; this.vy = 0;
        this.state = 'idle';
      }
      this.movePlayer(this.vx * dt, this.vy * dt);
    }

    this.updateStamina(dtMs, walking, dir.x === 0 && dir.y === 0);
    this.updatePlayerStatus(dtMs);

    // ---- attack hit window: sector in front of the player (rangePx, arcDeg) centred on the aim direction
    if (this.attackActive > 0) {
      const sw = this.curSwing;
      const half = degToRad(sw.arcDeg / 2);
      const range = sw.rangePx * this.stats.rangeMult;
      const aimA = Math.atan2(this.attackDir.y, this.attackDir.x);
      let landed = false;
      for (const e of [...this.enemies]) {
        if (this.attackHit.has(e.id) || e.spawnLeft > 0) continue;
        const dx = e.x - this.px, dy = e.y - this.py;
        const d = Math.hypot(dx, dy);
        const er = e.def.size / 2;
        if (d > range + er) continue;
        const diff = Math.abs(wrapAngle(Math.atan2(dy, dx) - aimA));
        const slack = d > er ? Math.asin(Math.min(1, er / d)) : Math.PI; // the enemy's body width counts
        if (diff > half + slack) continue;
        this.attackHit.add(e.id);
        this.attackHits++;
        const sx = e.x, sy = e.y;
        const wd = this.weaponId === 'practice' ? null : this.tuning.weapons[this.weaponId];
        const tip = !!wd?.tipFrac && d > range * wd.tipFrac;     // 書籤鞭: the last stretch of the lash hits harder
        if (tip) { this.popNext = 'big'; this.popTag = '鞭梢'; }
        this.hitEnemy(e, sw.damage * (tip ? (wd?.tipMult ?? 1.5) : 1), this.attackDir.x, this.attackDir.y, sw); // knockback along the aim
        if (tip && !this.tuning.feel.damageNumbers.enabled) this.floatText(sx, sy - 24, '鞭梢', '#e8d08c');
        if (wd?.pullSpeed) this.pullEnemy(e, wd.pullSpeed, 34);
        this.hitStopLeft = Math.max(this.hitStopLeft, sw.hitStopMs);
        this.spawnHitSpark(sx, sy);
        landed = true;
      }
      if (landed && this.weaponId === 'tome') this.shake(90, this.tuning.weapons.tome.shake ?? 0.005);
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
    if (this.mode === 'dungeon') this.updateBossAdds(dtMs);
    if (this.mode === 'dungeon') this.updateExpansion(dtMs);
    this.bus.emit({ type: 'feelTick', dtMs });   // visual springs advance here (same point in the frame as pre-M2.10)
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
    return 'ok';
  }

  updateEnemies(dtMs: number): void {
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
        if (e.st !== 'move' && !e.def.armor && !this.shielded(e)) this.setSt(e, 'move');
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
      if (e.def.moveId && e.def.behavior !== 'guardian') {
        this.updateUniqueMove(e, dtMs, dist, los);
      } else if (e.def.behavior !== 'chase' && e.def.behavior !== 'ranged') {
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


  // ================================================================ 2026-12-25: exit-room adds
  /** Tuning for the 2 adds in exit rooms (public/tuning.json -> bossAdds, with defaults). */
  bossAddCfg(): { count: number; respawnMs: number; telegraphMs: number; minPlayerDistPx: number } {
    const c = (this.tuning as unknown as { bossAdds?: Partial<{ count: number; respawnMs: number; telegraphMs: number; minPlayerDistPx: number }> }).bossAdds ?? {};
    return { count: c.count ?? 2, respawnMs: c.respawnMs ?? 7000, telegraphMs: c.telegraphMs ?? 850, minPlayerDistPx: c.minPlayerDistPx ?? 170 };
  }

  /** Exit rooms start with the guardian / 館長 plus exactly `count` adds on open floor away from the entry and obstacles. */
  spawnBossAdds(id: number, delay: number): number {
    const boss = this.enemies.find((e) => e.def.behavior === 'guardian');
    if (!boss) return 0;
    this.bossFight = true;
    const cfg = this.bossAddCfg();
    const rng = rewardRng(this.seed, this.floor, id, 'bossadds');
    let n = 0;
    for (let i = 0; i < cfg.count; i++) {
      const p = this.bossAddSpot(rng, cfg.minPlayerDistPx, 120);
      if (!p) continue;
      this.spawnEnemy(this.bossAddType, p.x, p.y, delay);
      this.enemies[this.enemies.length - 1].bossAdd = true;
      n++;
    }
    return n;
  }

  /** Open floor spot for an add: clear of walls for its body, away from the player, the boss, other enemies and pending rings. */
  bossAddSpot(rng: () => number, minPlayer: number, minBoss: number): { x: number; y: number } | null {
    const cands: Array<{ x: number; y: number }> = [];
    for (let r = 2; r < ROWS - 2; r++) for (let c = 2; c < COLS - 2; c++) {
      if (this.grid[r][c] !== FLOOR) continue;
      const x = (c + 0.5) * TILE, y = (r + 0.5) * TILE;
      if (this.boxHitsWall(x, y, 15)) continue;
      // keep a tile of space around interior obstacles so the add never appears wedged against one
      let nearWall = false;
      for (let dr = -1; dr <= 1 && !nearWall; dr++) for (let dc = -1; dc <= 1; dc++) if (this.grid[r + dr]?.[c + dc] === WALL) { nearWall = true; break; }
      if (nearWall) continue;
      if (Math.hypot(x - this.px, y - this.py) < minPlayer) continue;
      if (this.enemies.some((e) => Math.hypot(e.x - x, e.y - y) < (e.def.behavior === 'guardian' ? minBoss : 48))) continue;
      if (this.bossAddPending.some((q) => Math.hypot(q.x - x, q.y - y) < 56)) continue;
      cands.push({ x, y });
    }
    if (!cands.length) return null;
    return cands[Math.floor(rng() * cands.length)];
  }

  /** While the guardian / 館長 lives: keep alive adds + pending summons at `count`, each missing add respawns after respawnMs
   *  behind a warm parchment summon ring (telegraphMs) on a fair spot. */
  updateBossAdds(dtMs: number): void {
    if (!this.bossFight) return;
    const boss = this.enemies.find((e) => e.def.behavior === 'guardian');
    if (!boss) { this.bossAddPending = []; this.bossAddTimers = []; this.bossFight = false; return; }
    const cfg = this.bossAddCfg();
    // pending telegraphs
    for (const q of [...this.bossAddPending]) {
      q.left -= dtMs;
      if (q.left > 0) continue;
      this.bossAddPending = this.bossAddPending.filter((k) => k !== q);
      // never materialise on top of the player: if the player walked onto the ring, move it to another fair spot
      if (Math.hypot(q.x - this.px, q.y - this.py) < 70 || this.boxHitsWall(q.x, q.y, 15)) {
        const alt = this.bossAddSpot(rewardRng(this.seed, this.floor, this.roomId, `bossadd:${++this.bossAddSeq}`), cfg.minPlayerDistPx, 100);
        if (!alt) { this.bossAddTimers.push(600); continue; }
        this.bossAddPending.push({ ...alt, left: cfg.telegraphMs, total: cfg.telegraphMs, type: q.type });
        continue;
      }
      this.spawnEnemy(q.type, q.x, q.y, 300);
      this.enemies[this.enemies.length - 1].bossAdd = true;
      this.fxRing(q.x, q.y, 6, 34, 260, 0xe8d8b0);
    }
    const alive = this.enemies.filter((e) => e.bossAdd).length;
    const missing = Math.max(0, cfg.count - alive - this.bossAddPending.length);
    while (this.bossAddTimers.length > missing) this.bossAddTimers.pop();
    while (this.bossAddTimers.length < missing) this.bossAddTimers.push(cfg.respawnMs);
    // iterate backwards: a timer that turns into a summon ring is removed, so the other (possibly staggered) timer is kept.
    // Resetting it to respawnMs instead left it as the newest entry, and the surplus trim above then dropped the other add's timer.
    for (let i = this.bossAddTimers.length - 1; i >= 0; i--) {
      this.bossAddTimers[i] -= dtMs;
      if (this.bossAddTimers[i] > 0) continue;
      const p = this.bossAddSpot(rewardRng(this.seed, this.floor, this.roomId, `bossadd:${++this.bossAddSeq}`), cfg.minPlayerDistPx, 100);
      if (!p) { this.bossAddTimers[i] = 500; continue; }
      this.bossAddPending.push({ ...p, left: cfg.telegraphMs, total: cfg.telegraphMs, type: this.bossAddType });
      this.bossAddTimers.splice(i, 1);
    }
  }

  /** The guardian / 館長 fell: cancel pending respawns and dissolve the remaining adds so the room clears at once. */
  onBossDefeated(): void {
    if (!this.bossFight && !this.enemies.some((e) => e.bossAdd)) return;
    this.bossFight = false;
    this.bossAddPending = []; this.bossAddTimers = [];
    for (const a of this.enemies.filter((e) => e.bossAdd)) {
      this.enemies = this.enemies.filter((q) => q !== a);
      this.bus.emit({ type: 'death', id: a.id, x: a.x, y: a.y, kind: a.type });
      this.fxRing(a.x, a.y, 4, 30, 300, 0xe8d8b0);
    }
  }

  // ================================================================ 2026-12-25: boss obstacle navigation
  /** Tiles whose centre fits the boss body (half-size box clear of walls). Cached per call in a flat array. */
  bossFitGrid(half: number): Uint8Array {
    const fit = new Uint8Array(COLS * ROWS);
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      if (this.solidTile(c, r)) continue;
      if (!this.boxHitsWall((c + 0.5) * TILE, (r + 0.5) * TILE, half)) fit[r * COLS + c] = 1;
    }
    return fit;
  }

  /** Straight move of the boss body from a to b without touching a wall. */
  bossLine(ax: number, ay: number, bx: number, by: number, half: number): boolean {
    return this.clearLine(ax, ay, bx, by, half);
  }

  /**
   * Body-aware steering for guardians / the 館長. The shared flow field is tile based and ignores body size, so a big boss is
   * sent to waypoint tiles beside bookshelves that its box cannot occupy and wedges against the shelf end. Here waypoints are
   * tiles whose centre fits the boss body, linked only when the body can slide straight between them.
   */
  bossSteer(e: Enemy, los: boolean, step: number, dtMs: number): void {
    const half = e.def.size / 2;
    let tx = this.px, ty = this.py;
    let nav = this.bossNav.get(e.id);
    if (!nav) { nav = { ax: e.x, ay: e.y, t: 0, dx: 0, dy: 0, hold: 0, side: 1 }; this.bossNav.set(e.id, nav); }
    if (nav.hold > 0) {
      nav.hold -= dtMs;
      tx = e.x + nav.dx * 40; ty = e.y + nav.dy * 40;
    } else if (!los) {
      const wp = this.bossWaypoint(e, half);
      if (wp) { tx = wp.x; ty = wp.y; }
    }
    const dx = tx - e.x, dy = ty - e.y, d = Math.hypot(dx, dy);
    const bx = e.x, by = e.y;
    if (d > 1) this.moveEnemy(e, (dx / d) * Math.min(step, d), (dy / d) * Math.min(step, d));
    const moved = Math.hypot(e.x - bx, e.y - by);
    // stuck detector: while trying to move, watch progress from an anchor over ~0.45 s
    nav.t += dtMs;
    if (Math.hypot(e.x - nav.ax, e.y - nav.ay) > 10) { nav.ax = e.x; nav.ay = e.y; nav.t = 0; }
    else if (nav.t >= 450 && d > 1 && step > 0.5) {
      nav.t = 0; nav.ax = e.x; nav.ay = e.y;
      const det = this.bossDetour(e, half, nav.side);
      if (det) { nav.dx = det.x; nav.dy = det.y; nav.hold = 650; nav.side = -nav.side; }
    }
    void moved;
  }

  /** Next waypoint on a body-fitting BFS path toward the player, or null. */
  bossWaypoint(e: Enemy, half: number): { x: number; y: number } | null {
    const fit = this.bossFitGrid(half);
    const idx = (c: number, r: number) => r * COLS + c;
    // target: fitting tile nearest the player that the boss body can reach from the player's position is not required;
    // prefer the player's tile, else the closest fitting tile to the player
    let tc = Math.floor(this.px / TILE), tr = Math.floor(this.py / TILE);
    if (!fit[idx(tc, tr)]) {
      let best = Infinity;
      for (let r = 1; r < ROWS - 1; r++) for (let c = 1; c < COLS - 1; c++) {
        if (!fit[idx(c, r)]) continue;
        const dd = Math.hypot((c + 0.5) * TILE - this.px, (r + 0.5) * TILE - this.py);
        if (dd < best) { best = dd; tc = c; tr = r; }
      }
      if (best === Infinity) return null;
    }
    const N8 = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
    const dist = new Int32Array(COLS * ROWS).fill(-1);
    const q: number[] = [idx(tc, tr)];
    dist[idx(tc, tr)] = 0;
    const link = (c: number, r: number, nc: number, nr: number) => {
      if (nc < 0 || nr < 0 || nc >= COLS || nr >= ROWS || !fit[idx(nc, nr)]) return false;
      return this.bossLine((c + 0.5) * TILE, (r + 0.5) * TILE, (nc + 0.5) * TILE, (nr + 0.5) * TILE, half);
    };
    for (let h = 0; h < q.length; h++) {
      const i = q[h], c = i % COLS, r = Math.floor(i / COLS);
      for (const [dc, dr] of N8) if (link(c, r, c + dc, r + dr) && dist[idx(c + dc, r + dr)] < 0) { dist[idx(c + dc, r + dr)] = dist[i] + 1; q.push(idx(c + dc, r + dr)); }
    }
    // starts: fitting tiles the boss can slide to from its current position (its own tile first)
    const ec = Math.floor(e.x / TILE), er = Math.floor(e.y / TILE);
    let bestD = Infinity, best: { x: number; y: number } | null = null;
    for (let r = Math.max(0, er - 2); r <= Math.min(ROWS - 1, er + 2); r++) for (let c = Math.max(0, ec - 2); c <= Math.min(COLS - 1, ec + 2); c++) {
      const i = idx(c, r);
      if (!fit[i] || dist[i] < 0) continue;
      const x = (c + 0.5) * TILE, y = (r + 0.5) * TILE;
      if (!this.bossLine(e.x, e.y, x, y, half)) continue;
      // if the boss can already slide straight to the target tile, go straight there
      const score = dist[i] * 1000 + Math.hypot(x - e.x, y - e.y) * 0.5;
      if (score < bestD) { bestD = score; best = { x, y }; }
    }
    if (best && dist[idx(tc, tr)] === 0 && this.bossLine(e.x, e.y, (tc + 0.5) * TILE, (tr + 0.5) * TILE, half) && Math.hypot(best.x - (tc + 0.5) * TILE, best.y - (tr + 0.5) * TILE) < 1) {
      return { x: this.px, y: this.py };
    }
    return best;
  }

  /** Pick a clear direction around a blocking obstacle: sample directions, prefer ones that move and get closer on the path. */
  bossDetour(e: Enemy, half: number, side: number): { x: number; y: number } | null {
    const base = Math.atan2(this.py - e.y, this.px - e.x);
    let best: { x: number; y: number } | null = null, bestScore = -Infinity;
    for (let k = 1; k <= 6; k++) {
      for (const sgn of [side, -side]) {
        const a = base + sgn * k * (Math.PI / 6);
        const ux = Math.cos(a), uy = Math.sin(a);
        const probe = 36;
        if (this.boxHitsWall(e.x + ux * probe, e.y + uy * probe, half)) continue;
        if (!this.bossLine(e.x, e.y, e.x + ux * probe, e.y + uy * probe, half)) continue;
        const score = -k + (sgn === side ? 0.1 : 0);
        if (score > bestScore) { bestScore = score; best = { x: ux, y: uy }; }
      }
    }
    return best;
  }

  /** Move straight at the player when the line is clear, otherwise follow the flow field around walls. */
  stepToward(e: Enemy, los: boolean, step: number): void {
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
  enemyFx(e: Enemy, kind: 'contact' | 'bolt' | 'blast' | 'slam' | 'ring'): { status: StatusId; ms?: number } | undefined {
    const f = e.def.inflict?.[kind];
    return f && this.floor >= f.fromFloor ? { status: f.status, ms: f.ms } : undefined;
  }

  fireBolt(e: Enemy): void {
    const d = Math.hypot(this.px - e.x, this.py - e.y) || 1;
    const sp = e.def.boltSpeed ?? 200;
    const r = e.def.boltRadius ?? 5;
    const fx = this.enemyFx(e, 'bolt');
    const stroke = e.def.boltColor ? parseInt(e.def.boltColor.replace('#', ''), 16) : 0xb48cd8;
    this.bolts.push({ x: e.x, y: e.y, vx: ((this.px - e.x) / d) * sp, vy: ((this.py - e.y) / d) * sp, r, dmg: this.enemyDmg(e.type, this.dmgOf(e.def.boltDamage ?? 1)), fill: 0x1a0f2e, stroke, fx });
    e.fireCd = (e.def.fireCooldownMs ?? 1500) * e.cdm;
  }

  enemyBolt(x: number, y: number, ang: number, speed: number, r: number, dmg: number, stroke = 0xb48cd8, fx?: { status: StatusId; ms?: number }, shooter?: string): void {
    this.bolts.push({ x, y, vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed, r, dmg: shooter ? this.enemyDmg(shooter, dmg) : dmg, fill: 0x1a0f2e, stroke, fx });
  }

  setSt(e: Enemy, st: Enemy['st']): void {
    e.st = st; e.stT = 0;
    if (st === 'move' || st === 'rec') e.tele = null;
  }

  /** Bosses (guardian / curator) never telegraph for less than feel.boss.minTelegraphMs. */
  teleMs(e: Enemy, total: number): number {
    return e.def.behavior === 'guardian' ? Math.max(total, this.tuning.feel.boss.minTelegraphMs) : total;
  }

  teleLines(e: Enemy, angles: number[], len: number, w: number, total: number): void {
    total = this.teleMs(e, total);
    e.tele = { kind: 'lines', x: e.x, y: e.y, angles, len, w, r: 0, k: 0, total };
  }

  teleCircle(e: Enemy, x: number, y: number, r: number, total: number): void {
    total = this.teleMs(e, total);
    e.tele = { kind: 'circle', x, y, angles: [], len: 0, w: 0, r, k: 0, total };
  }

  /** Straight dash used by chargers and the guardian. Returns true when the dash is over. */
  dashStep(e: Enemy, dt: number, maxPx: number): boolean {
    const sp = (e.def.dashSpeed ?? 400) * dt;
    const bx = e.x, by = e.y;
    this.moveEnemy(e, e.dx * sp, e.dy * sp);
    const moved = Math.hypot(e.x - bx, e.y - by);
    e.vx = e.vy = 0;
    e.combo += moved; // distance travelled while dashing
    return moved < sp * 0.4 || e.combo >= maxPx;
  }

  /** Clamp a point safely inside walkable room bounds. */
  private clampRoom(x: number, y: number): { x: number; y: number } {
    return {
      x: Math.max(TILE * 1.5, Math.min((COLS - 1.5) * TILE, x)),
      y: Math.max(TILE * 1.5, Math.min((ROWS - 1.5) * TILE, y)),
    };
  }

  /** 2026-12-27: 25 completely distinct regular enemy movesets (5 floors x 5 enemies), every single one with a clear red telegraph. */
  updateUniqueMove(e: Enemy, dtMs: number, dist: number, los: boolean): void {
    const d = e.def, dt = dtMs / 1000, sp = this.enemySpeed(e);
    e.stT += dtMs;
    if (e.tele) e.tele.k = Math.min(1, e.stT / Math.max(1, e.tele.total));
    const aimAt = () => { const l = Math.hypot(this.px - e.x, this.py - e.y) || 1; e.dx = (this.px - e.x) / l; e.dy = (this.py - e.y) / l; };
    const bStroke = d.boltColor ? hexColor(d.boltColor) : 0xb48cd8;
    const bDmg = () => this.dmgOf(d.boltDamage ?? 1);
    const sDmg = () => this.enemyDmg(e.type, this.dmgOf(d.slamDamage ?? d.blastDamage ?? 1));
    const rangeKeep = (pref: number) => {
      if (los && dist < pref - 38) { const n = this.awayFromPlayer(e); this.moveEnemy(e, n.x * sp * dt, n.y * sp * dt); }
      else if (!los || dist > pref + 38) this.stepToward(e, los, sp * dt);
    };

    // Active hollow-ring wave tick (F2 pressgolem)
    if (e.wave) {
      e.wave.r += 165 * dt;
      const dp = Math.hypot(this.px - e.wave.x, this.py - e.wave.y);
      if (!e.wave.hit && Math.abs(dp - e.wave.r) < e.wave.thick) {
        if (this.hurtPlayer(e.wave.x, e.wave.y, e.wave.dmg, null)) e.wave.hit = true;
      }
      if (e.wave.r >= e.wave.maxR) e.wave = undefined;
    }

    switch (d.moveId) {
      // ---- FLOOR 1 ----
      case 'book_slam': { // F1 tome: heavy overhead radial shockwave
        if (e.st === 'wind') {
          if (e.tele) { e.tele.x = e.x; e.tele.y = e.y; }
          if (e.stT >= (d.windupMs ?? 680)) {
            const r = d.slamRadiusPx ?? 60;
            this.fxRing(e.x, e.y, 10, r, 260, 0x7cb8e8);
            this.fxBurst(e.x, e.y, r, 0x4a8ac0);
            if (Math.hypot(this.px - e.x, this.py - e.y) < r + this.tuning.player.size / 2) this.hurtPlayer(e.x, e.y, sDmg(), null);
            e.fireCd = (d.fireCooldownMs ?? 2200) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 600)) this.setSt(e, 'move'); return; }
        this.stepToward(e, los, sp * dt);
        if (dist < (d.triggerRangePx ?? 76) && e.fireCd <= 0) {
          this.setSt(e, 'wind'); this.teleCircle(e, e.x, e.y, d.slamRadiusPx ?? 60, d.windupMs ?? 680);
        }
        return;
      }

      case 'burrow_ambush': { // F1 worm: burrow underground & pop up at telegraphed spot
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 740)) {
            e.burrow = false;
            e.x = e.tx; e.y = e.ty;
            const r = d.blastRadiusPx ?? 42;
            this.fxRing(e.x, e.y, 6, r, 240, 0x8ad058);
            if (Math.hypot(this.px - e.x, this.py - e.y) < r + this.tuning.player.size / 2) this.hurtPlayer(e.x, e.y, sDmg(), null, this.enemyFx(e, 'blast'));
            e.fireCd = (d.fireCooldownMs ?? 2600) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 550)) this.setSt(e, 'move'); return; }
        this.stepToward(e, los, sp * dt);
        if (dist < (d.triggerRangePx ?? 190) && dist > 48 && e.fireCd <= 0) {
          const spot = this.clampRoom(this.px + (e.x < this.px ? -18 : 18), this.py + (e.y < this.py ? -18 : 18));
          e.tx = spot.x; e.ty = spot.y; e.burrow = true;
          this.setSt(e, 'wind'); this.teleCircle(e, e.tx, e.ty, d.blastRadiusPx ?? 42, d.windupMs ?? 740);
        }
        return;
      }

      case 'boomerang_blade': { // F1 bookmark: returning boomerang ribbon-blade
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 620)) {
            const ang = Math.atan2(e.dy, e.dx), bsp = d.boltSpeed ?? 215;
            this.bolts.push({
              x: e.x, y: e.y, vx: Math.cos(ang) * bsp, vy: Math.sin(ang) * bsp, r: d.boltRadius ?? 6,
              dmg: this.enemyDmg(e.type, bDmg()), fill: 0x3a1014, stroke: bStroke,
              kind: 'boomerang', age: 0, maxAge: 1.5, ox: e.x, oy: e.y, baseVx: Math.cos(ang) * bsp, baseVy: Math.sin(ang) * bsp,
            });
            e.fireCd = (d.fireCooldownMs ?? 2100) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 420)) this.setSt(e, 'move'); return; }
        rangeKeep(d.preferredRangePx ?? 165);
        if (los && e.fireCd <= 0 && dist < 270) {
          aimAt(); this.setSt(e, 'wind'); this.teleLines(e, [Math.atan2(e.dy, e.dx)], 220, 4, d.windupMs ?? 620);
        }
        return;
      }

      case 'front_lunge_snap': { // F1 scrollcrab: short wide front-arc lunge bite
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 620)) { this.setSt(e, 'act'); e.tele = null; e.combo = 0; }
          return;
        }
        if (e.st === 'act') {
          if (this.dashStep(e, dt, d.dashMaxPx ?? 78)) {
            this.fxRing(e.x, e.y, 6, 30, 180, 0xd8a85c);
            e.fireCd = (d.fireCooldownMs ?? 1850) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 520)) this.setSt(e, 'move'); return; }
        this.stepToward(e, los, sp * dt);
        if (los && dist < (d.triggerRangePx ?? 88) && e.fireCd <= 0) {
          aimAt(); this.setSt(e, 'wind'); this.teleLines(e, [Math.atan2(e.dy, e.dx)], d.dashMaxPx ?? 78, 30, d.windupMs ?? 620);
        }
        return;
      }

      case 'zigzag_hex_orb': { // F1 papermoth: sine-wave zig-zag drifting orb
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 640)) {
            const ang = Math.atan2(e.dy, e.dx), bsp = d.boltSpeed ?? 155;
            this.bolts.push({
              x: e.x, y: e.y, vx: Math.cos(ang) * bsp, vy: Math.sin(ang) * bsp, r: d.boltRadius ?? 6,
              dmg: this.enemyDmg(e.type, bDmg()), fill: 0x382a10, stroke: bStroke,
              kind: 'zigzag', age: 0, maxAge: 3.0, baseVx: Math.cos(ang) * bsp, baseVy: Math.sin(ang) * bsp, amp: 135, freq: 9.5,
            });
            e.fireCd = (d.fireCooldownMs ?? 2050) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 400)) this.setSt(e, 'move'); return; }
        rangeKeep(d.preferredRangePx ?? 185);
        if (los && e.fireCd <= 0 && dist < 290) {
          aimAt(); this.setSt(e, 'wind'); this.teleLines(e, [Math.atan2(e.dy, e.dx)], 240, 3, d.windupMs ?? 640);
        }
        return;
      }

      // ---- FLOOR 2 ----
      case 'leap_slam': { // F2 inkblot: arcing leap onto telegraphed landing circle
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 720)) {
            e.leap = { sx: e.x, sy: e.y, tx: e.tx, ty: e.ty, t: 0, total: 360, r: d.slamRadiusPx ?? 48 };
            this.setSt(e, 'act'); e.tele = null;
          }
          return;
        }
        if (e.st === 'act' && e.leap) {
          e.leap.t += dtMs;
          const k = Math.min(1, e.leap.t / e.leap.total);
          e.x = e.leap.sx + (e.leap.tx - e.leap.sx) * k;
          e.y = e.leap.sy + (e.leap.ty - e.leap.sy) * k;
          e.z = Math.sin(k * Math.PI) * 34;
          if (k >= 1) {
            e.z = 0;
            const r = e.leap.r;
            this.fxRing(e.x, e.y, 8, r, 240, 0x5c72c8);
            if (Math.hypot(this.px - e.x, this.py - e.y) < r + this.tuning.player.size / 2) this.hurtPlayer(e.x, e.y, sDmg(), null);
            e.leap = undefined;
            e.fireCd = (d.fireCooldownMs ?? 2250) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 620)) this.setSt(e, 'move'); return; }
        this.stepToward(e, los, sp * dt);
        if (los && dist < (d.triggerRangePx ?? 185) && dist > 46 && e.fireCd <= 0) {
          const spot = this.clampRoom(this.px, this.py);
          e.tx = spot.x; e.ty = spot.y;
          this.setSt(e, 'wind'); this.teleCircle(e, e.tx, e.ty, d.slamRadiusPx ?? 48, d.windupMs ?? 720);
        }
        return;
      }

      case 'fan_3way': { // F2 spitter: 3-way fan spread shot
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 650)) {
            const n = d.fan ?? 3, a0 = Math.atan2(e.dy, e.dx), sp2 = degToRad(d.fanDeg ?? 26);
            for (let i = 0; i < n; i++) this.enemyBolt(e.x, e.y, a0 + (i - (n - 1) / 2) * (n > 1 ? sp2 / (n - 1) : 0), d.boltSpeed ?? 170, d.boltRadius ?? 5, bDmg(), 0x5fe0c8, this.enemyFx(e, 'bolt'), e.type);
            e.fireCd = (d.fireCooldownMs ?? 2250) * e.cdm;
            this.setSt(e, 'move');
          }
          return;
        }
        rangeKeep(d.preferredRangePx ?? 155);
        if (los && e.fireCd <= 0 && dist < 275) {
          aimAt(); this.setSt(e, 'wind');
          const n = d.fan ?? 3, a0 = Math.atan2(e.dy, e.dx), sp2 = degToRad(d.fanDeg ?? 26);
          this.teleLines(e, Array.from({ length: n }, (_, i) => a0 + (i - (n - 1) / 2) * (n > 1 ? sp2 / (n - 1) : 0)), 280, 3, d.windupMs ?? 650);
        }
        return;
      }

      case 'twin_rail_shot': { // F2 inkroller: twin parallel rail-lane bolts (gap in center)
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 660)) {
            const ang = Math.atan2(e.dy, e.dx), px = -Math.sin(ang) * 14, py = Math.cos(ang) * 14;
            this.enemyBolt(e.x + px, e.y + py, ang, d.boltSpeed ?? 210, d.boltRadius ?? 6, bDmg(), bStroke, undefined, e.type);
            this.enemyBolt(e.x - px, e.y - py, ang, d.boltSpeed ?? 210, d.boltRadius ?? 6, bDmg(), bStroke, undefined, e.type);
            e.fireCd = (d.fireCooldownMs ?? 2150) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 450)) this.setSt(e, 'move'); return; }
        rangeKeep(d.preferredRangePx ?? 175);
        if (los && e.fireCd <= 0 && dist < 285) {
          aimAt(); this.setSt(e, 'wind');
          this.teleLines(e, [Math.atan2(e.dy, e.dx)], 280, 3, d.windupMs ?? 660);
          if (e.tele) e.tele.parallelOffset = 14;
        }
        return;
      }

      case 'ricochet_bolt': { // F2 nibhopper: wall-bouncing needle shot (2 bounces)
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 620)) {
            const ang = Math.atan2(e.dy, e.dx), bsp = d.boltSpeed ?? 215;
            this.bolts.push({
              x: e.x, y: e.y, vx: Math.cos(ang) * bsp, vy: Math.sin(ang) * bsp, r: d.boltRadius ?? 5,
              dmg: this.enemyDmg(e.type, bDmg()), fill: 0x102838, stroke: bStroke,
              kind: 'ricochet', age: 0, maxAge: 3.2, bounces: 2,
            });
            e.fireCd = (d.fireCooldownMs ?? 2050) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 420)) this.setSt(e, 'move'); return; }
        rangeKeep(d.preferredRangePx ?? 170);
        if (los && e.fireCd <= 0 && dist < 280) {
          aimAt(); this.setSt(e, 'wind'); this.teleLines(e, [Math.atan2(e.dy, e.dx)], 260, 2.5, d.windupMs ?? 620);
        }
        return;
      }

      case 'hollow_ring_wave': { // F2 pressgolem: expanding hollow shock-ring wave
        if (e.st === 'wind') {
          if (e.tele) { e.tele.x = e.x; e.tele.y = e.y; }
          if (e.stT >= (d.windupMs ?? 750)) {
            const maxR = d.waveRadiusPx ?? 112;
            e.wave = { x: e.x, y: e.y, r: 24, maxR, thick: 16, dmg: sDmg(), hit: false };
            this.fxRing(e.x, e.y, 24, maxR, Math.round(((maxR - 24) / 165) * 1000), 0x7a96c8);
            e.fireCd = (d.fireCooldownMs ?? 2550) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 680)) this.setSt(e, 'move'); return; }
        this.stepToward(e, los, sp * dt);
        if (dist < (d.triggerRangePx ?? 145) && e.fireCd <= 0) {
          this.setSt(e, 'wind');
          this.teleCircle(e, e.x, e.y, d.waveRadiusPx ?? 112, d.windupMs ?? 750);
          if (e.tele) e.tele.innerR = 30;
        }
        return;
      }

      // ---- FLOOR 3 ----
      case 'pierce_dash': { // F3 charger: long piercing runway charge
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 750)) { this.setSt(e, 'act'); e.tele = null; e.combo = 0; }
          return;
        }
        if (e.st === 'act') { if (this.dashStep(e, dt, d.dashMaxPx ?? 300)) this.setSt(e, 'rec'); return; }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 950)) { e.fireCd = (d.fireCooldownMs ?? 1350) * e.cdm; this.setSt(e, 'move'); } return; }
        this.stepToward(e, los, sp * dt);
        if (los && dist < (d.triggerRangePx ?? 250) && dist > 60 && e.fireCd <= 0) {
          aimAt(); this.setSt(e, 'wind'); this.teleLines(e, [Math.atan2(e.dy, e.dx)], d.dashMaxPx ?? 300, d.size, d.windupMs ?? 750);
        }
        return;
      }

      case 'cardinal_cross_pulse': { // F3 turret: rotating 4-way cardinal cross volley
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 750)) {
            const base = (e.pat * Math.PI) / 4;
            for (let i = 0; i < 4; i++) this.enemyBolt(e.x, e.y, base + (i * Math.PI) / 2, d.boltSpeed ?? 215, d.boltRadius ?? 5, bDmg(), bStroke, this.enemyFx(e, 'bolt'), e.type);
            e.pat++;
            e.fireCd = (d.fireCooldownMs ?? 2200) * e.cdm;
            this.setSt(e, 'move');
          }
          return;
        }
        if (los && e.fireCd <= 0) {
          const base = (e.pat * Math.PI) / 4;
          this.setSt(e, 'wind');
          this.teleLines(e, [0, 1, 2, 3].map((i) => base + (i * Math.PI) / 2), 260, 3, d.windupMs ?? 750);
        }
        return;
      }

      case 'wide_scythe_cleave': { // F3 shredder: wide 120-deg scythe cleave
        if (e.st === 'wind') {
          if (e.tele) { e.tele.x = e.x; e.tele.y = e.y; }
          if (e.stT >= (d.windupMs ?? 680)) {
            const r = d.slamRadiusPx ?? 84, halfArc = degToRad((d.arcDeg ?? 120) / 2), a0 = Math.atan2(e.dy, e.dx);
            const dp = Math.hypot(this.px - e.x, this.py - e.y);
            const da = Math.abs(Math.atan2(Math.sin(Math.atan2(this.py - e.y, this.px - e.x) - a0), Math.cos(Math.atan2(this.py - e.y, this.px - e.x) - a0)));
            this.fxRing(e.x, e.y, 16, r, 210, 0x9ad8a8);
            if (dp < r + this.tuning.player.size / 2 && da <= halfArc) this.hurtPlayer(e.x, e.y, sDmg(), null, this.enemyFx(e, 'slam'));
            e.fireCd = (d.fireCooldownMs ?? 1950) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 560)) this.setSt(e, 'move'); return; }
        this.stepToward(e, los, sp * dt);
        if (dist < (d.triggerRangePx ?? 92) && e.fireCd <= 0) {
          aimAt(); this.setSt(e, 'wind');
          this.teleLines(e, [Math.atan2(e.dy, e.dx)], d.slamRadiusPx ?? 84, 3, d.windupMs ?? 680);
          if (e.tele) e.tele.arcDeg = d.arcDeg ?? 120;
        }
        return;
      }

      case 'spiral_nova_6': { // F3 indexowl: 6-bolt rotating spiral nova
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 700)) {
            const n = d.burstCount ?? 6, off = e.pat * 0.42;
            for (let i = 0; i < n; i++) this.enemyBolt(e.x, e.y, off + (i * Math.PI * 2) / n, d.boltSpeed ?? 160, d.boltRadius ?? 5, bDmg(), bStroke, undefined, e.type);
            e.pat++;
            e.fireCd = (d.fireCooldownMs ?? 2350) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 480)) this.setSt(e, 'move'); return; }
        rangeKeep(d.preferredRangePx ?? 160);
        if (los && e.fireCd <= 0 && dist < 270) {
          const n = d.burstCount ?? 6, off = e.pat * 0.42;
          this.setSt(e, 'wind');
          this.teleLines(e, Array.from({ length: n }, (_, i) => off + (i * Math.PI * 2) / n), 130, 2.5, d.windupMs ?? 700);
        }
        return;
      }

      case 'tri_fissure_line': { // F3 stampgolem: 3 sequential fissure stamps marching toward player
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 740)) { this.setSt(e, 'act'); e.tele = null; e.combo = 0; }
          return;
        }
        if (e.st === 'act') {
          const spots = e.moveSpots ?? [];
          while (e.combo < spots.length && e.stT >= e.combo * 140) {
            const s = spots[e.combo++];
            this.fxRing(s.x, s.y, 6, s.r, 240, 0xd88848);
            this.fxBurst(s.x, s.y, s.r, 0xb85838);
            if (Math.hypot(this.px - s.x, this.py - s.y) < s.r + this.tuning.player.size / 2) this.hurtPlayer(s.x, s.y, sDmg(), null);
          }
          if (e.combo >= spots.length) {
            e.moveSpots = undefined;
            e.fireCd = (d.fireCooldownMs ?? 2550) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 660)) this.setSt(e, 'move'); return; }
        this.stepToward(e, los, sp * dt);
        if (los && dist < (d.triggerRangePx ?? 210) && e.fireCd <= 0) {
          aimAt();
          const r = d.slamRadiusPx ?? 38;
          e.moveSpots = [58, 116, 174].map((step) => ({ ...this.clampRoom(e.x + e.dx * step, e.y + e.dy * step), r }));
          this.setSt(e, 'wind');
          this.teleCircle(e, e.moveSpots[0].x, e.moveSpots[0].y, r, d.windupMs ?? 740);
          if (e.tele) e.tele.spots = e.moveSpots;
        }
        return;
      }

      // ---- FLOOR 4 ----
      case 'ground_pillar_erupt': { // F4 ember: delayed candle-flame pillar under player's telegraphed spot
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 760)) {
            const r = d.blastRadiusPx ?? 46;
            this.fxRing(e.tx, e.ty, 6, r, 260, 0xff9838);
            this.fxBurst(e.tx, e.ty, r, 0xff6a1a);
            if (Math.hypot(this.px - e.tx, this.py - e.ty) < r + this.tuning.player.size / 2) this.hurtPlayer(e.tx, e.ty, sDmg(), null, this.enemyFx(e, 'blast'));
            e.fireCd = (d.fireCooldownMs ?? 2200) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 480)) this.setSt(e, 'move'); return; }
        rangeKeep(d.preferredRangePx ?? 185);
        if (los && e.fireCd <= 0 && dist < 300) {
          const spot = this.clampRoom(this.px, this.py);
          e.tx = spot.x; e.ty = spot.y;
          this.setSt(e, 'wind'); this.teleCircle(e, e.tx, e.ty, d.blastRadiusPx ?? 46, d.windupMs ?? 760);
        }
        return;
      }

      case 'lob_arc_bomb': { // F4 bomber: lobbed arcing wax-ember bomb onto blast zone
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 800)) {
            const r = d.blastRadiusPx ?? 56;
            this.fxRing(e.tx, e.ty, 8, r, 260, 0xffb030);
            this.fxBurst(e.tx, e.ty, r, 0xff7a1a);
            if (Math.hypot(this.px - e.tx, this.py - e.ty) < r + this.tuning.player.size / 2) this.hurtPlayer(e.tx, e.ty, sDmg(), null, this.enemyFx(e, 'blast'));
            e.fireCd = (d.fireCooldownMs ?? 2350) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 560)) this.setSt(e, 'move'); return; }
        rangeKeep(d.preferredRangePx ?? 155);
        if (dist < (d.triggerRangePx ?? 190) && e.fireCd <= 0) {
          const leadX = this.px + (this.px - e.x) * 0.12, leadY = this.py + (this.py - e.y) * 0.12;
          const spot = this.clampRoom(leadX, leadY);
          e.tx = spot.x; e.ty = spot.y;
          this.setSt(e, 'wind'); this.teleCircle(e, e.tx, e.ty, d.blastRadiusPx ?? 56, d.windupMs ?? 800);
        }
        return;
      }

      case 'orbit_shield_launch': { // F4 waxknight: 4 orbiting wax-seal blades launch outward
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 700)) {
            const a0 = Math.atan2(e.dy, e.dx);
            for (let i = 0; i < 4; i++) {
              const a = a0 + (i * Math.PI) / 2;
              this.enemyBolt(e.x + Math.cos(a) * 20, e.y + Math.sin(a) * 20, a + 0.18, d.boltSpeed ?? 195, d.boltRadius ?? 6, bDmg(), bStroke, undefined, e.type);
            }
            e.fireCd = (d.fireCooldownMs ?? 2400) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 580)) this.setSt(e, 'move'); return; }
        this.stepToward(e, los, sp * dt);
        if (los && dist < (d.triggerRangePx ?? 185) && e.fireCd <= 0) {
          aimAt(); const a0 = Math.atan2(e.dy, e.dx);
          this.setSt(e, 'wind');
          this.teleLines(e, [0, 1, 2, 3].map((i) => a0 + (i * Math.PI) / 2 + 0.18), 180, 3, d.windupMs ?? 700);
        }
        return;
      }

      case 'sweep_candle_beam': { // F4 censerbat: slow 60-deg sweeping candle-beam arc
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 760)) {
            const aCenter = Math.atan2(e.dy, e.dx), half = degToRad((d.arcDeg ?? 60) / 2);
            e.sweep = { a0: aCenter - half, a1: aCenter + half, len: d.slamRadiusPx ?? 165, t: 0, total: 650, dmg: sDmg(), hitCd: 0 };
            this.setSt(e, 'act'); e.tele = null;
          }
          return;
        }
        if (e.st === 'act' && e.sweep) {
          e.sweep.t += dtMs; e.sweep.hitCd = Math.max(0, e.sweep.hitCd - dtMs);
          const k = Math.min(1, e.sweep.t / e.sweep.total);
          const curA = e.sweep.a0 + (e.sweep.a1 - e.sweep.a0) * k;
          const ux = Math.cos(curA), uy = Math.sin(curA);
          const px = this.px - e.x, py = this.py - e.y;
          const proj = px * ux + py * uy;
          if (e.sweep.hitCd <= 0 && proj > 0 && proj < e.sweep.len) {
            const perp = Math.abs(px * -uy + py * ux);
            if (perp < this.tuning.player.size / 2 + 8) {
              if (this.hurtPlayer(e.x, e.y, e.sweep.dmg, null, this.enemyFx(e, 'slam'))) e.sweep.hitCd = 450;
            }
          }
          if (k >= 1) {
            e.sweep = undefined;
            e.fireCd = (d.fireCooldownMs ?? 2600) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 620)) this.setSt(e, 'move'); return; }
        rangeKeep(d.preferredRangePx ?? 165);
        if (los && e.fireCd <= 0 && dist < 240) {
          aimAt(); this.setSt(e, 'wind');
          this.teleLines(e, [Math.atan2(e.dy, e.dx)], d.slamRadiusPx ?? 165, 3, d.windupMs ?? 760);
          if (e.tele) e.tele.arcDeg = d.arcDeg ?? 60;
        }
        return;
      }

      case 'vortex_pull_burst': { // F4 sealgorgon: gentle pull-in vortex (no input lock) + close-range burst
        if (e.st === 'wind') {
          if (e.tele) { e.tele.x = e.x; e.tele.y = e.y; }
          const pr = d.pullRadiusPx ?? 122;
          if (dist < pr && dist > 18 && !this.dead) {
            const pull = 52 * dt;
            this.movePlayer(((e.x - this.px) / dist) * pull, ((e.y - this.py) / dist) * pull);
          }
          if (e.stT >= (d.windupMs ?? 780)) {
            const br = d.blastRadiusPx ?? 58;
            this.fxRing(e.x, e.y, 10, br, 260, 0xe84878);
            this.fxBurst(e.x, e.y, br, 0xc82c58);
            if (Math.hypot(this.px - e.x, this.py - e.y) < br + this.tuning.player.size / 2) this.hurtPlayer(e.x, e.y, sDmg(), null);
            e.fireCd = (d.fireCooldownMs ?? 2600) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 680)) this.setSt(e, 'move'); return; }
        this.stepToward(e, los, sp * dt);
        if (dist < (d.triggerRangePx ?? 145) && e.fireCd <= 0) {
          this.setSt(e, 'wind');
          this.teleCircle(e, e.x, e.y, d.pullRadiusPx ?? 122, d.windupMs ?? 780);
          if (e.tele) e.tele.innerR = d.blastRadiusPx ?? 58;
        }
        return;
      }

      // ---- FLOOR 5 ----
      case 'aimed_sniper_bolt': { // F5 scribe: crisp long-range fast sniper bolt
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 640)) {
            this.enemyBolt(e.x, e.y, Math.atan2(e.dy, e.dx), d.boltSpeed ?? 275, d.boltRadius ?? 5, bDmg(), bStroke, undefined, e.type);
            e.fireCd = (d.fireCooldownMs ?? 1900) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 420)) this.setSt(e, 'move'); return; }
        rangeKeep(d.preferredRangePx ?? 210);
        if (los && e.fireCd <= 0 && dist < 340) {
          aimAt(); this.setSt(e, 'wind'); this.teleLines(e, [Math.atan2(e.dy, e.dx)], 340, 2.5, d.windupMs ?? 640);
        }
        return;
      }

      case 'diagonal_x_burst': { // F5 astrolabe: X-diagonal 4-way starlight burst
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 680)) {
            const angles = [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4];
            for (const a of angles) this.enemyBolt(e.x, e.y, a, d.boltSpeed ?? 210, d.boltRadius ?? 5, bDmg(), bStroke, undefined, e.type);
            e.fireCd = (d.fireCooldownMs ?? 2150) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 480)) this.setSt(e, 'move'); return; }
        rangeKeep(d.preferredRangePx ?? 170);
        if (los && e.fireCd <= 0 && dist < 290) {
          const angles = [Math.PI / 4, (3 * Math.PI) / 4, (5 * Math.PI) / 4, (7 * Math.PI) / 4];
          this.setSt(e, 'wind'); this.teleLines(e, angles, 230, 3, d.windupMs ?? 680);
        }
        return;
      }

      case 'summon_paper_motes': { // F5 gildedcrane: summon 2 drifting origami motes that pop after delay
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 760)) {
            const spots = e.moveSpots ?? [];
            const activeMotes = this.bolts.filter((b) => b.kind === 'mote').length;
            if (activeMotes < 4) {
              for (const s of spots) {
                const ang = Math.atan2(this.py - s.y, this.px - s.x);
                const msp = d.boltSpeed ?? 95;
                this.bolts.push({
                  x: s.x, y: s.y, vx: Math.cos(ang) * msp, vy: Math.sin(ang) * msp, r: d.boltRadius ?? 7,
                  dmg: this.enemyDmg(e.type, bDmg()), fill: 0x3a2e10, stroke: bStroke,
                  kind: 'mote', age: 0, maxAge: 1.35, blastR: d.blastRadiusPx ?? 38,
                });
              }
            }
            e.moveSpots = undefined;
            e.fireCd = (d.fireCooldownMs ?? 2750) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 620)) this.setSt(e, 'move'); return; }
        rangeKeep(d.preferredRangePx ?? 185);
        if (los && e.fireCd <= 0 && dist < 300) {
          const a = Math.atan2(this.py - e.y, this.px - e.x);
          e.moveSpots = [-0.85, 0.85].map((da) => ({ ...this.clampRoom(e.x + Math.cos(a + da) * 34, e.y + Math.sin(a + da) * 34), r: 24 }));
          this.setSt(e, 'wind');
          this.teleCircle(e, e.moveSpots[0].x, e.moveSpots[0].y, 24, d.windupMs ?? 760);
          if (e.tele) e.tele.spots = e.moveSpots;
        }
        return;
      }

      case 'split_cluster_orb': { // F5 starprism: 1 slow prism orb that splits into 4 mini-bolts
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 680)) {
            const ang = Math.atan2(e.dy, e.dx), bsp = d.boltSpeed ?? 135;
            this.bolts.push({
              x: e.x, y: e.y, vx: Math.cos(ang) * bsp, vy: Math.sin(ang) * bsp, r: d.boltRadius ?? 7,
              dmg: this.enemyDmg(e.type, bDmg()), fill: 0x102848, stroke: bStroke,
              kind: 'split', age: 0, maxAge: 2.2, splitAt: 0.62,
            });
            e.fireCd = (d.fireCooldownMs ?? 2350) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 520)) this.setSt(e, 'move'); return; }
        rangeKeep(d.preferredRangePx ?? 185);
        if (los && e.fireCd <= 0 && dist < 300) {
          aimAt(); this.setSt(e, 'wind'); this.teleLines(e, [Math.atan2(e.dy, e.dx)], 240, 4, d.windupMs ?? 680);
        }
        return;
      }

      case 'constellation_3spot': { // F5 lexicon: 3-spot constellation strike markers around player
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 820)) {
            for (const s of e.moveSpots ?? []) {
              this.fxRing(s.x, s.y, 6, s.r, 260, 0x7cb8ff);
              this.fxBurst(s.x, s.y, s.r, 0xf2d068);
              if (Math.hypot(this.px - s.x, this.py - s.y) < s.r + this.tuning.player.size / 2) this.hurtPlayer(s.x, s.y, sDmg(), null);
            }
            e.moveSpots = undefined;
            e.fireCd = (d.fireCooldownMs ?? 2650) * e.cdm;
            this.setSt(e, 'rec');
          }
          return;
        }
        if (e.st === 'rec') { if (e.stT >= (d.recoverMs ?? 640)) this.setSt(e, 'move'); return; }
        rangeKeep(d.preferredRangePx ?? 180);
        if (los && e.fireCd <= 0 && dist < 320) {
          const r = d.blastRadiusPx ?? 42, baseA = (e.pat++ * 1.1) + Math.atan2(this.py - e.y, this.px - e.x);
          e.moveSpots = [0, 1, 2].map((i) => {
            const a = baseA + (i * Math.PI * 2) / 3;
            return { ...this.clampRoom(this.px + Math.cos(a) * 62, this.py + Math.sin(a) * 62), r };
          });
          this.setSt(e, 'wind');
          this.teleCircle(e, e.moveSpots[0].x, e.moveSpots[0].y, r, d.windupMs ?? 820);
          if (e.tele) e.tele.spots = e.moveSpots;
        }
        return;
      }

      default:
        this.stepToward(e, los, sp * dt);
        return;
    }
  }

  /** New enemy behaviours. Every dangerous move: visible red telegraph (>= 600 ms), locked direction, then a recovery window. */
  updateAi(e: Enemy, dtMs: number, dist: number, los: boolean): void {
    const d = e.def, dt = dtMs / 1000, sp = this.enemySpeed(e);
    e.stT += dtMs;
    if (e.tele) e.tele.k = Math.min(1, e.stT / Math.max(1, e.tele.total));
    const aimAt = () => { const l = Math.hypot(this.px - e.x, this.py - e.y) || 1; e.dx = (this.px - e.x) / l; e.dy = (this.py - e.y) / l; };
    switch (d.behavior) {
      case 'spitter': {
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 650)) {
            const n = d.fan ?? 3, a0 = Math.atan2(e.dy, e.dx), sp2 = degToRad(d.fanDeg ?? 24);
            for (let i = 0; i < n; i++) this.enemyBolt(e.x, e.y, a0 + (i - (n - 1) / 2) * (n > 1 ? sp2 / (n - 1) : 0), d.boltSpeed ?? 165, d.boltRadius ?? 5, this.dmgOf(d.boltDamage ?? 1), 0x5fe0c8, this.enemyFx(e, 'bolt'), e.type);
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
          const n = d.fan ?? 3, a0 = Math.atan2(e.dy, e.dx), sp2 = degToRad(d.fanDeg ?? 24);
          this.teleLines(e, Array.from({ length: n }, (_, i) => a0 + (i - (n - 1) / 2) * (n > 1 ? sp2 / (n - 1) : 0)), 280, 3, d.windupMs ?? 650);
        }
        return;
      }
      case 'turret': {
        if (e.st === 'wind') {
          if (e.stT >= (d.windupMs ?? 750)) {
            e.pat++;
            const a0 = Math.atan2(e.dy, e.dx);
            if (e.pat % 3 === 0) for (let i = 0; i < 8; i++) this.enemyBolt(e.x, e.y, a0 + (i * Math.PI) / 4, (d.boltSpeed ?? 235) * 0.65, d.boltRadius ?? 5, this.dmgOf(d.boltDamage ?? 1), 0xe8c070, this.enemyFx(e, 'bolt'), e.type);
            else this.enemyBolt(e.x, e.y, a0, d.boltSpeed ?? 235, d.boltRadius ?? 5, this.dmgOf(d.boltDamage ?? 1), 0xe8c070, this.enemyFx(e, 'bolt'), e.type);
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
            if (Math.hypot(this.px - e.x, this.py - e.y) < r + this.tuning.player.size / 2) this.hurtPlayer(e.x, e.y, this.enemyDmg(e.type, this.dmgOf(d.blastDamage ?? 1)), null, this.enemyFx(e, 'blast'));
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

  guardPatterns(e: Enemy): GuardPat[] {
    if (e.type === 'boss') {
      const base: GuardPat[] = this.bossOpener2() ? ['ring', 'charge', 'slam'] : ['slam', 'ring', 'charge'];
      if (this.ev(14) > 0) base.push('rain');   // 禁書令 14 館長的新章
      return base;
    }
    if (this.floor <= 1) return ['slam'];
    if (this.floor === 2) return ['slam', 'ring'];
    return ['slam', 'ring', 'charge'];
  }

  guardianAi(e: Enemy, dtMs: number, dist: number, los: boolean): void {
    const d = e.def, dt = dtMs / 1000, sp = this.enemySpeed(e);
    if (!e.phase2 && d.phase2Hp && e.hp <= e.maxHp * d.phase2Hp) {
      // phase change: cancel whatever was coming, stagger for a beat (free hits), then the faster pattern starts
      e.phase2 = true; this.fxRing(e.x, e.y, 10, 120, 400, 0xff3a5a); this.showBanner('館長發怒了！第二階段');
      this.setSt(e, 'rec'); e.tele = null; e.ty = 0; e.dy = 0; e.combo = 0;
      e.stT = (d.recoverMs ?? 600) - this.tuning.feel.boss.phasePauseMs;
      this.bus.emit({ type: 'squash', id: e.id, amount: -0.35 });
      this.shake(160, 0.005);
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
      const pat = e.gp ?? this.guardPatterns(e)[(e.pat - 1 + 30) % this.guardPatterns(e).length];
      if (pat === 'rain') {
        for (const c of e.rain ?? []) {
          const r = 52;
          this.fxRing(c.x, c.y, 6, r, 260, 0xff5a3a);
          this.fxBurst(c.x, c.y, r, 0xff3a2a);
          if (Math.hypot(this.px - c.x, this.py - c.y) < r + this.tuning.player.size / 2 - 2) this.hurtPlayer(c.x, c.y, this.enemyDmg(e.type, this.dmgOf(d.slamDamage ?? 1)), null, this.enemyFx(e, 'slam'));
        }
        e.rain = undefined; e.tele = null;
        this.shake(120, 0.006);
        this.setSt(e, 'rec'); return;
      }
      if (pat === 'slam') {
        const r = d.slamRadiusPx ?? 66;
        this.fxRing(e.tx, e.ty, 6, r, 260, 0xff5a3a);
        this.fxBurst(e.tx, e.ty, r, 0xff3a2a);
        this.shake(120, 0.006);
        if (Math.hypot(this.px - e.tx, this.py - e.ty) < r + this.tuning.player.size / 2 - 2) this.hurtPlayer(e.tx, e.ty, this.enemyDmg(e.type, this.dmgOf(d.slamDamage ?? 1)), null, this.enemyFx(e, 'slam'));
        e.combo = 0;
        if (e.phase2 && e.type === 'boss' && e.dy !== -99) { e.dy = -99; startSlam(Math.max(this.tuning.feel.boss.minTelegraphMs, (d.slamWindupMs ?? 900) * 0.75)); return; } // phase 2: a second slam right after
        e.dy = 0; this.setSt(e, 'rec'); return;
      }
      if (pat === 'ring') {
        const n = (d.ringCount ?? 10) + (e.phase2 ? (d.phase2RingExtra ?? 0) : 0);
        const off = (e.pat % 2) * (Math.PI / n);
        for (let i = 0; i < n; i++) this.enemyBolt(e.x, e.y, off + (i * 2 * Math.PI) / n, d.ringBoltSpeed ?? 150, d.boltRadius ?? 5, this.dmgOf(d.boltDamage ?? 1), 0xff7a9a, this.enemyFx(e, 'ring'), e.type);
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
    this.bossSteer(e, los, sp * dt, dtMs);
    if (e.stT >= (d.pauseMs ?? 1400) * e.cdm * mult && (los || dist < 200)) {
      const pats = this.guardPatterns(e);
      const pat = pats[e.pat % pats.length];
      e.gp = pat;
      e.pat++;
      const l = Math.hypot(this.px - e.x, this.py - e.y) || 1;
      e.dx = (this.px - e.x) / l; e.dy = (this.py - e.y) / l;
      if (pat === 'slam') startSlam(d.slamWindupMs ?? 900);
      else if (pat === 'ring') {
        this.setSt(e, 'wind');
        const n = (d.ringCount ?? 10) + (e.phase2 ? (d.phase2RingExtra ?? 0) : 0), off = (e.pat % 2) * (Math.PI / n);
        e.tele = { kind: 'lines', x: e.x, y: e.y, angles: Array.from({ length: n }, (_, i) => off + (i * 2 * Math.PI) / n), len: 110, w: 3, r: 0, k: 0, total: this.teleMs(e, d.ringWindupMs ?? 750) };
      } else if (pat === 'rain') {
        // 墨雨落頁: 4 landing circles locked at wind-up start (player position + 3 seeded spots), >= 1000 ms warning, dodge gaps between them
        const rng = metaRng(this.seed, this.floor, this.roomId, `rain:${e.pat}`);
        const spots = [{ x: this.px, y: this.py }];
        for (let k = 0; k < 3; k++) {
          for (let tries = 0; tries < 30; tries++) {
            const a = rng() * Math.PI * 2, dist = 90 + rng() * 110;
            const x = Math.max(TILE * 1.5, Math.min((COLS - 1.5) * TILE, this.px + Math.cos(a) * dist)), y = Math.max(TILE * 1.5, Math.min((ROWS - 1.5) * TILE, this.py + Math.sin(a) * dist));
            if (spots.every((q) => Math.hypot(q.x - x, q.y - y) > 118)) { spots.push({ x, y }); break; }
          }
        }
        e.rain = spots;
        this.setSt(e, 'wind');
        e.tele = { kind: 'circle', x: spots[0].x, y: spots[0].y, angles: [], len: 0, w: 0, r: 52, k: 0, total: this.teleMs(e, Math.max((this.tuning as unknown as { combat?: { telegraphMinMs?: number } }).combat?.telegraphMinMs ?? 350, 1050 - ((this.tuning as unknown as { combat?: { telegraphReduceMs?: number } }).combat?.telegraphReduceMs ?? 500))) };
      } else { this.setSt(e, 'wind'); this.teleLines(e, [Math.atan2(e.dy, e.dx)], d.dashMaxPx ?? 280, d.size, d.windupMs ?? 800); }
    }
  }

  updateBolts(dt: number): void {
    const half = this.tuning.player.size / 2;
    for (const b of [...this.bolts]) {
      b.age = (b.age ?? 0) + dt;
      let gone = false;
      if (b.kind === 'boomerang' && b.baseVx !== undefined && b.baseVy !== undefined) {
        // Decelerate and curve back toward origin
        const t = b.age;
        const scale = 1 - t * 1.45;
        b.vx = b.baseVx * scale;
        b.vy = b.baseVy * scale;
        b.x += b.vx * dt; b.y += b.vy * dt;
        if (t >= (b.maxAge ?? 1.5)) gone = true;
      } else if (b.kind === 'zigzag' && b.baseVx !== undefined && b.baseVy !== undefined) {
        const sp = Math.hypot(b.baseVx, b.baseVy) || 1;
        const px = -b.baseVy / sp, py = b.baseVx / sp;
        const w = Math.cos(b.age * (b.freq ?? 9.5)) * (b.amp ?? 135);
        b.vx = b.baseVx + px * w; b.vy = b.baseVy + py * w;
        b.x += b.vx * dt; b.y += b.vy * dt;
        gone = this.solidAt(b.x, b.y) || b.age >= (b.maxAge ?? 3.0);
      } else if (b.kind === 'ricochet') {
        const nx = b.x + b.vx * dt, ny = b.y + b.vy * dt;
        if (this.solidAt(nx, ny)) {
          if ((b.bounces ?? 0) > 0) {
            const hitX = this.solidAt(nx, b.y), hitY = this.solidAt(b.x, ny);
            if (hitX) b.vx = -b.vx;
            if (hitY || !hitX) b.vy = -b.vy;
            b.bounces = (b.bounces ?? 1) - 1;
            b.x += b.vx * dt; b.y += b.vy * dt;
          } else gone = true;
        } else { b.x = nx; b.y = ny; }
        if (b.age >= (b.maxAge ?? 3.2)) gone = true;
      } else if (b.kind === 'split') {
        b.x += b.vx * dt; b.y += b.vy * dt;
        if (b.age >= (b.splitAt ?? 0.62)) {
          this.fxRing(b.x, b.y, 4, 24, 180, b.stroke);
          for (let i = 0; i < 4; i++) this.enemyBolt(b.x, b.y, (i * Math.PI) / 2, 185, 4, b.dmg, b.stroke);
          gone = true;
        } else if (this.solidAt(b.x, b.y)) gone = true;
      } else if (b.kind === 'mote') {
        const d = Math.hypot(this.px - b.x, this.py - b.y) || 1;
        b.vx += (((this.px - b.x) / d) * 90 - b.vx) * Math.min(1, dt * 2.5);
        b.vy += (((this.py - b.y) / d) * 90 - b.vy) * Math.min(1, dt * 2.5);
        b.x += b.vx * dt; b.y += b.vy * dt;
        if (b.age >= (b.maxAge ?? 1.35) || this.solidAt(b.x, b.y)) {
          const br = b.blastR ?? 38;
          this.fxRing(b.x, b.y, 6, br, 220, b.stroke);
          if (Math.hypot(this.px - b.x, this.py - b.y) < br + half) this.hurtPlayer(b.x, b.y, b.dmg, null);
          gone = true;
        }
      } else {
        b.x += b.vx * dt; b.y += b.vy * dt;
        gone = this.solidAt(b.x, b.y);
      }
      if (!gone && Math.abs(b.x - this.px) < half + b.r && Math.abs(b.y - this.py) < half + b.r) {
        if (this.hurtPlayer(b.x - b.vx * 0.05, b.y - b.vy * 0.05, b.dmg, null, b.fx)) gone = true;
      }
      if (gone) { this.bolts = this.bolts.filter((k) => k !== b); }
    }
  }

  /** Doors, treasure pickup and exit stairs. */
  checkRoomEvents(): void {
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

  /** Aim direction: toward the mouse cursor (full 360°) once the mouse has moved; otherwise the last movement direction. */
  updateAim(): void {
    if (this.mouseSeen && this.cursorWorld) {
      const dx = this.cursorWorld.x - this.px, dy = this.cursorWorld.y - this.py;
      const d = Math.hypot(dx, dy);
      if (d > 4) this.aim = { x: dx / d, y: dy / d };
    } else {
      this.aim = { ...this.facing };
    }
  }

  startAttack(): boolean {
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
      this.playerBolts.push({ x: sx, y: sy, vx: this.aim.x * sp, vy: this.aim.y * sp, r, dist: 0, maxDist: sw.rangePx, pierce: this.stats.pierce, hit: new Set(), sw, fill: 0x2b1b55, stroke: 0x9fe8ff });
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
    this.bus.emit({ type: 'attack', id: 0, angle: Math.atan2(this.aim.y, this.aim.x), weapon: this.weaponId, stretch: this.tuning.feel.squash.attackStretch });
    return true;
  }

  /** Base swing stats of a weapon slot (practice = the legacy tuning.attack block, used by the M0 feel room). */
  weaponStats(id: WeaponSlot): SwingStats {
    if (id === 'practice') {
      const a = this.tuning.attack;
      return { damage: a.damage, rangePx: a.rangePx, arcDeg: a.arcDeg, cooldownMs: a.cooldownMs, activeMs: a.activeMs, swingMs: a.swingMs, hitStopMs: a.hitStopMs, knockbackSpeed: a.knockbackSpeed, enemyStunMs: a.enemyStunMs };
    }
    const w = this.tuning.weapons[id];
    return { damage: w.damage, rangePx: w.rangePx, arcDeg: w.arcDeg, cooldownMs: w.cooldownMs, activeMs: w.activeMs, swingMs: w.swingMs, hitStopMs: w.hitStopMs, knockbackSpeed: w.knockbackSpeed, enemyStunMs: w.enemyStunMs, fx: w.inflict };
  }

  weaponName(id: WeaponSlot): string {
    return id === 'practice' ? '練習木劍' : this.tuning.weapons[id].name;
  }

  setWeapon(id: WeaponSlot, announce: boolean): void {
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

  secKind(): SecKind {
    return SEC_KIND[this.weaponId] ?? 'thrust';
  }

  secDef() {
    return this.tuning.weapons[this.weaponId === 'practice' ? 'quill' : this.weaponId].secondary;
  }

  secSwing(): SwingStats {
    const s = this.secDef();
    return { damage: s.damage, rangePx: s.rangePx ?? 0, arcDeg: s.arcDeg ?? 0, cooldownMs: s.cooldownMs, activeMs: 0, swingMs: 0, hitStopMs: s.hitStopMs, knockbackSpeed: s.knockbackSpeed, enemyStunMs: s.enemyStunMs, fx: s.inflict };
  }

  updateSecondary(dtMs: number): void {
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
    const n = sd.pellets ?? 5, spread = degToRad(sd.spreadDeg ?? 46), a0 = Math.atan2(this.aim.y, this.aim.x);
    const sw = this.secSwing();
    for (let i = 0; i < n; i++) {
      const a = a0 + (i - (n - 1) / 2) * (n > 1 ? spread / (n - 1) : 0);
      const sx = this.px + Math.cos(a) * 14, sy = this.py + Math.sin(a) * 14, sp = sd.boltSpeed ?? 460;
      this.playerBolts.push({ x: sx, y: sy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, r: 4, dist: 0, maxDist: sd.rangePx ?? 230, pierce: this.stats.pierce, hit: new Set(), sw, fill: 0x2b1b55, stroke: 0xb89cff });
    }
    this.bus.emit({ type: 'fan', a: a0, spread, len: sd.rangePx ?? 230 });
    this.attackDir = { ...this.aim };
    this.attackSwing = 90; this.attackSwingTotal = 90;
  }

  angleOk(e: Enemy, a0: number, halfRad: number): boolean {
    const dx = e.x - this.px, dy = e.y - this.py, d = Math.hypot(dx, dy), er = e.def.size / 2;
    const slack = d > er ? Math.asin(Math.min(1, er / d)) : Math.PI;
    return Math.abs(wrapAngle(Math.atan2(dy, dx) - a0)) <= halfRad + slack;
  }

  /** Instant sector hit (secondary attacks). Returns how many enemies it hit. */
  sectorHit(sw: SwingStats, dir: { x: number; y: number }, range: number, arcDeg: number, hit: Set<number>): number {
    const a0 = Math.atan2(dir.y, dir.x), half = degToRad(arcDeg / 2);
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
  pullEnemy(e: Enemy, maxSpeed: number, stopPx: number): void {
    if (!this.enemies.includes(e) || e.def.armor || e.def.behavior === 'turret' || this.shielded(e)) return;
    const dx = this.px - e.x, dy = this.py - e.y, d = Math.hypot(dx, dy) || 1;
    const need = d - stopPx - e.def.size / 2;
    if (need < 2) return;
    const v = Math.min(maxSpeed, Math.sqrt(2 * 900 * need));   // enemy knockback decays at 900 px/s^2
    e.vx = (dx / d) * v; e.vy = (dy / d) * v;
    e.stunLeft = Math.max(e.stunLeft, (v / 900) * 1000 + 20); e.windupLeft = 0; e.tele = null;
  }

  addSlash(a: number, arc: number, r0: number, r1: number, ms: number, color: number, w = 3): void {
    this.bus.emit({ type: 'slash', a, arc, r0, r1, ms, color, w });
  }

  /** 捲拉: hook up to maxTargets enemies in a narrow cone and drag them to the player. */
  doLasso(sd: SecondaryDef): void {
    const range = (sd.rangePx ?? 150) * this.stats.rangeMult, half = degToRad((sd.arcDeg ?? 56) / 2), a0 = Math.atan2(this.aim.y, this.aim.x);
    const cand = this.enemies.filter((e) => e.spawnLeft <= 0 && Math.hypot(e.x - this.px, e.y - this.py) <= range + e.def.size / 2 && this.angleOk(e, a0, half))
      .sort((a, b) => Math.hypot(a.x - this.px, a.y - this.py) - Math.hypot(b.x - this.px, b.y - this.py)).slice(0, sd.maxTargets ?? 3);
    if (!cand.length) {
      // whiffed: the stamina comes back and the cooldown is short, so a miss never costs much
      this.refund(this.secPaid); this.secCd = 450; this.secUses--;
      this.floatText(this.px, this.py - 26, '落空', '#cfc3a0');
      this.addSlash(a0, 0, 10, range * 0.55, 160, 0xb8a88a, 2);   // muted grey-tan on a miss
      return;
    }
    const sw = this.secSwing();
    this.addSlash(a0, 0, 10, Math.min(range, Math.max(...cand.map((e) => Math.hypot(e.x - this.px, e.y - this.py)))), 200, 0xc4955a, 4);   // warm ochre twine (was pink)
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
  doSnip(sd: SecondaryDef): void {
    const sw = this.secSwing(), range = (sd.rangePx ?? 60) * this.stats.rangeMult, arc = sd.arcDeg ?? 170;
    const dir = { ...this.aim }, a0 = Math.atan2(dir.y, dir.x);
    const cut = (flip: number) => {
      if (this.dead) return;
      this.sectorHit(sw, dir, range, arc, new Set());
      this.addSlash(a0 + flip * 0.55, degToRad(arc * 0.55), range - 18, range, 150, 0xf1e3c4, 4);   // warm paper (was pale blue-white)
    };
    cut(-1);
    this.delayed.push({ t: sd.gapMs ?? 130, fn: () => cut(1) });
  }

  updateDelayed(dtMs: number): void {
    for (const d of [...this.delayed]) {
      d.t -= dtMs;
      if (d.t <= 0) { this.delayed = this.delayed.filter((q) => q !== d); d.fn(); }
    }
  }

  /** Where a lobbed ink ball lands: the cursor, clamped to range and stopped at the first wall. */
  lobTarget(range: number): { x: number; y: number } {
    const maxR = range * this.stats.rangeMult;
    let dx = this.aim.x, dy = this.aim.y, d = maxR * 0.7;
    if (this.mouseSeen && this.cursorWorld) { dx = this.cursorWorld.x - this.px; dy = this.cursorWorld.y - this.py; d = Math.hypot(dx, dy); }
    if (d < 1) { dx = this.aim.x; dy = this.aim.y; d = 1; }
    const ux = dx / d, uy = dy / d, lim = Math.min(d, maxR);
    let t = 0;
    for (let s = 6; s <= lim; s += 6) { if (this.solidAt(this.px + ux * s, this.py + uy * s)) break; t = s; }
    return { x: this.px + ux * t, y: this.py + uy * t };
  }

  lobAt(tgt: { x: number; y: number }, flightMs: number, rad: number, sw: SwingStats, def: PuddleDef | undefined, big: boolean): void {
    this.lobs.push({ x0: this.px, y0: this.py, x1: tgt.x, y1: tgt.y, t: 0, total: flightMs, rad, sw, def, big });
  }

  updateLobs(dtMs: number): void {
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

  updatePuddles(dtMs: number): void {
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

  boomHit(b: Boom): void {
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

  updateBooms(dt: number, dtMs: number): void {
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

  startWhirl(sd: SecondaryDef): void {
    this.whirl = { left: sd.durationMs ?? 2400, total: sd.durationMs ?? 2400, ang: Math.atan2(this.aim.y, this.aim.x), rehit: new Map(), sw: this.secSwing(), orbit: sd.orbitPx ?? 54, radius: sd.hitRadiusPx ?? 16, rehitMs: sd.rehitMs ?? 350 };
    this.fxRing(this.px, this.py, 8, (sd.orbitPx ?? 54) + 14, 260, 0xe8b04a);
  }

  whirlBooks(): Array<{ x: number; y: number }> {
    const w = this.whirl;
    return w ? [0, Math.PI].map((o) => ({ x: this.px + Math.cos(w.ang + o) * w.orbit, y: this.py + Math.sin(w.ang + o) * w.orbit })) : [];
  }

  updateWhirl(dtMs: number): void {
    const w = this.whirl;
    if (!w) return;
    w.left -= dtMs;
    w.ang += (this.tuning.weapons.boomerang.secondary.spinRadPerSec ?? 8) * (dtMs / 1000);
    for (const [id, ms] of [...w.rehit]) { if (ms - dtMs <= 0) w.rehit.delete(id); else w.rehit.set(id, ms - dtMs); }
    for (const bk of this.whirlBooks()) {
      for (const b of [...this.bolts]) if (Math.hypot(b.x - bk.x, b.y - bk.y) < w.radius + b.r + 4) { this.bolts = this.bolts.filter((q) => q !== b); this.fxBurst(b.x, b.y, 10, 0xe8b04a); }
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

  thrustHits(): void {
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
  releaseSlam(): void {
    const sd = this.secDef();
    const power = clamp(this.sec.t / (sd.chargeMs ?? 700), sd.minPower ?? 0.35, 1);
    const radius = linear(sd.minRadiusPx ?? 56, sd.radiusPx ?? 104, power);
    const dmg = Math.max(1, Math.round(sd.damage * power));
    this.sec.state = 'none';
    this.secCd = sd.cooldownMs; this.secUses++;
    this.fxRing(this.px, this.py, 10, radius, 300, 0xf0c060);
    this.fxBurst(this.px, this.py, radius, 0xd9a441);
    this.shake(140, (sd.shake ?? 0.01) * (0.4 + 0.6 * power));
    this.attackCd = Math.max(this.attackCd, 300);
    // the shockwave also wipes enemy projectiles
    for (const b of [...this.bolts]) if (Math.hypot(b.x - this.px, b.y - this.py) < radius) { this.bolts = this.bolts.filter((q) => q !== b); }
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

  fxRing(x: number, y: number, r0: number, r1: number, ms: number, color: number): void {
    this.bus.emit({ type: 'ring', x, y, r0, r1, ms, color });
  }

  updateExhausted(): void {
    const s = this.tuning.stamina;
    if (!this.exhausted && this.stamina < s.exhaustedBelow) this.exhausted = true;
    else if (this.exhausted && this.stamina >= s.exhaustRecover) this.exhausted = false;
  }

  /** Walking drains slowly (no regen while moving); standing still regenerates faster; spending restarts the regen delay. */
  updateStamina(dtMs: number, walking: boolean, still: boolean): void {
    const s = this.tuning.stamina, dt = dtMs / 1000;
    this.staminaIdle += dtMs;
    if (walking) {
      this.staminaIdle = 0;
      this.stamina = Math.max(0, this.stamina - s.walkDrainPerSec * this.stats.staminaCostMult * dt);
      if (this.exhausted) this.stamina = Math.min(s.max, this.stamina + s.exhaustedTrickle * (1 - 0.15 * this.ev(6)) * dt); // catching your breath while shuffling along
    } else if (this.staminaIdle >= s.regenDelayMs) {
      this.stamina = Math.min(s.max, this.stamina + s.regenPerSec * (still ? s.idleRegenMult : 1) * (this.pst.has('fatigue') ? this.tuning.status.player.fatigue.regenMult : 1) * (1 - 0.15 * this.ev(6)) * dt);
    }
    this.updateExhausted();
    if (this.exhausted) this.exhaustedMs += dtMs;
  }

  /** Pay for an action. Returns false (with visible + audible feedback, never a silent drop) when it can't be afforded. */
  spend(base: number): boolean {
    const cost = base * this.stats.staminaCostMult;
    if (this.stamina + 1e-6 < cost) { this.denyStamina(); return false; }
    this.stamina = Math.max(0, this.stamina - cost);
    this.staminaIdle = 0; this.staminaSpent += cost;
    this.updateExhausted();
    return true;
  }

  refund(x: number): void {
    this.stamina = Math.min(this.tuning.stamina.max, this.stamina + x);
    this.secPaid = 0;
    this.updateExhausted();
  }

  denyStamina(): void {
    if (this.denyCd > 0) return;
    this.denyCd = 380; this.staminaFlash = 350; this.denied++;
    this.floatText(this.px, this.py - 26, '體力不足', '#ff8a7a');
    this.beep(150, 130, 'sawtooth', 0.05, 105);
  }

  syncBag(): void {
    this.bag.slots = this.tuning.items.backpackSlots;
    this.bag.cap = this.tuning.items.stackCap;
  }

  /** Put an item in the backpack. New item types go to the first empty hotkey slot automatically. */
  addItem(id: string, n = 1, announce = false): boolean {
    const def = itemById(id);
    if (!def || !this.bag.add(id, n)) return false;
    // M2.13: HP / stamina potions live on the fixed Q / E slots; only the other items (cleanses) go to the number hotkeys 1-4
    if (!POTION_IDS.includes(id) && !this.hotbar.includes(id)) { const e = this.hotbar.indexOf(null); if (e >= 0) { this.hotbar[e] = id; this.hotFlash[e] = { ms: 500, color: 0x7fd8ff }; } }
    if (announce) {
      const slot = this.hotbar.indexOf(id);
      const keyHint = id === 'hp' ? 'Q' : id === 'stamina' ? 'E' : slot >= 0 ? `${slot + 1}` : '';
      this.floatText(this.px, this.py - 26, `+${def.name}${keyHint ? `（${keyHint}）` : ''}`, def.color);
      this.beep(660, 70, 'triangle', 0.045, 990);
    }
    this.refreshBag();
    return true;
  }

  spawnItemDrop(id: string, x: number, y: number): void {
    let p = this.nearestFloor(x, y);
    for (let k = 0; k < 4 && this.itemDrops.some((d) => d.roomId === this.roomId && Math.hypot(d.x - p.x, d.y - p.y) < 22); k++) p = this.nearestFloor(p.x + 28, p.y + 14);
    this.itemDrops.push({ roomId: this.roomId, x: p.x, y: p.y, itemId: id });
  }

  /** First visit of a combat / treasure room: sometimes a consumable is simply lying there (seeded). */
  spawnLyingItem(roomId: number): void {
    const node = this.layout.rooms[roomId];
    if (node.type === 'exit' && this.floor >= this.runFloors && !this.lying.has(roomId)) {
      // supply cache at the door of the final room: one stamina potion + one HP potion before the 館長 fight
      this.lying.add(roomId);
      const dx = Math.sign(400 - this.px) || 1;
      this.spawnItemDrop('stamina', this.px + dx * 46, this.py - 18);
      this.spawnItemDrop('hp', this.px + dx * 46, this.py + 18);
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

  /** M2.13: Q = HP potion, E = stamina potion. Always the same key; the slot shows the backpack count (the next unit "fills" it). */
  usePotion(kind: 'hp' | 'stamina'): void {
    if (this.dead || this.won || this.isPaused()) return;
    const id = kind === 'hp' ? 'hp' : 'stamina';
    if (this.bag.count(id) <= 0) { this.itemRefused++; this.quickFlash[kind] = { ms: 250, color: 0x8a7a9a }; this.floatText(this.px, this.py - 26, `沒有${itemById(id)?.name ?? ''}`, '#cfc3a0'); return; }
    this.useItem(id, -1);
  }

  useHotkey(i: number): void {
    if (this.dead || this.won || this.isPaused() || i < 0 || i >= HOTBAR_SLOTS) return;
    const id = this.hotbar[i];
    if (!id) { this.hotFlash[i] = { ms: 250, color: 0x8a7a9a }; return; }
    this.useItem(id, i);
  }

  /** Use one unit. Refused (item kept, with feedback) when it would be wasted at full HP / full stamina. */
  useItem(id: string, slot = -1): boolean {
    const def = itemById(id), tun = this.tuning.items.types[id];
    if (!def || !tun || this.dead || this.won) return false;
    const flash = (color: number) => {
      if (slot >= 0) this.hotFlash[slot] = { ms: 320, color };
      else if (id === 'hp' || id === 'stamina') this.quickFlash[id] = { ms: 320, color };
    };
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
  useBest(kind: 'hp' | 'stamina' | 'cleanse'): boolean {
    if (kind === 'cleanse') {
      const c = ITEMS.find((d) => d.kind === 'cleanse' && this.bag.count(d.id) > 0);
      return c ? this.useItem(c.id, this.hotbar.indexOf(c.id)) : false;
    }
    const need = kind === 'hp' ? this.maxHp() - this.hp : this.tuning.stamina.max - this.stamina;
    const opts = ITEMS.filter((d) => d.kind === kind && this.bag.count(d.id) > 0).map((d) => ({ id: d.id, a: this.tuning.items.types[d.id].amount })).sort((a, b) => a.a - b.a);
    if (!opts.length) return false;
    return this.useItem((opts.find((o) => o.a >= need) ?? opts[opts.length - 1]).id, this.hotbar.indexOf(opts[0].id));
  }

  assignHot(slot: number, id: string): void {
    const prev = this.hotbar[slot], other = this.hotbar.indexOf(id);
    if (other >= 0 && other !== slot) this.hotbar[other] = prev;
    this.hotbar[slot] = id;
    this.hotFlash[slot] = { ms: 450, color: 0x7fd8ff };
    this.beep(660, 50, 'triangle', 0.035);
    this.refreshBag();
  }

  botControl(dtMs: number): void {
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
  /** Fixed-step fast-forward (60 Hz) for tests / the balance sim / headless runs. onStep lets a host present every frame. */
  simulate(maxMs: number, until: 'cleared' | 'dead' | 'won', onStep?: (r: StepResult, dtMs: number) => void): { elapsedMs: number; cleared: boolean } {
    this.quiet = true;
    const step = 1000 / 60;
    let t = 0;
    const roomId = this.roomId;
    while (t < maxMs) {
      if (this.botOn && this.choice.open) this.pickChoice(0);
      if (this.botOn && this.pickupOffer) { if (!this.takePickup()) this.convertPickup(); }
      const r = this.step(step);
      onStep?.(r, step);
      t += step;
      if (until === 'cleared' && this.mode === 'dungeon' && this.cleared.has(roomId)) break;
      if (until === 'cleared' && this.mode !== 'dungeon' && this.enemies.length === 0) break;
      if (this.dead || (until === 'won' && this.won)) break;
    }
    this.quiet = false;
    return { elapsedMs: t, cleared: this.mode === 'dungeon' ? this.cleared.has(roomId) : this.enemies.length === 0 };
  }

  maxHp(): number {
    return this.tuning.player.maxHp + this.stats.maxHpAdd;
  }

  enemySpeed(e: Enemy): number {
    const sl = e.fx.get('slow');
    return e.def.speed * e.spd * (sl ? 1 - sl.power : 1);
  }

  isPaused(): boolean {
    return this.choice.open || this.tabOpen || this.codexOpen || this.bagOpen || this.pocketOpen || this.edictOpen || !!this.eventOpen || !!this.pickupOffer;
  }

  refreshStats(): void {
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

  giveCard(id: string, announce = true): void {
    const c = cardById(id);
    if (!c) return;
    if (this.binderCount() >= this.binderMax()) {
      // M3 v1: the binder (12) is full -> the page turns into ink sticks instead
      const g = this.tuning.cards.binderFullGold ?? 5;
      this.gold += g; this.binderRefused++;
      this.showBanner(`收藏冊已滿（${this.binderMax()} 張）：「${c.name}」換成 ${g} 墨錠`);
      return;
    }
    this.owned.set(id, (this.owned.get(id) ?? 0) + 1);
    if (c.active) { this.cardUses.set(id, (this.cardUses.get(id) ?? 0) + c.active.uses); this.slotActive(id); }
    const isNew = !this.codex.has(id);
    this.codex.add(id);
    saveCodex(this.codex);
    this.refreshStats();
    if (announce) this.showBanner(`獲得「${c.name}」${isNew ? '（圖鑑新增）' : ''}`);
  }

  /** Card drop the player is standing on and has not answered yet (pickup confirmation panel open; pauses the sim). */
  pickupOffer: CardDrop | null = null;
  /** Card drops left behind with 放著不撿 / Esc; cleared once the player is > radius + 16 px away. */
  ignoredDrops = new Set<CardDrop>();

  /** Binder entries in binder order, one per copy (stacks expand). */
  binderEntries(): string[] {
    const out: string[] = [];
    for (const [id, n] of this.owned) for (let k = 0; k < n; k++) out.push(id);
    return out;
  }
  /** A 指定卡 already in the binder cannot be picked up again (no duplicates). */
  pickupBlockedDuplicate(): boolean { const d = this.pickupOffer; return !!d && isDesignated(d.cardId) && (this.owned.get(d.cardId) ?? 0) > 0; }
  binderFull(): boolean { return this.binderCount() >= this.binderMax(); }

  private closePickup(ignore: boolean): void {
    const d = this.pickupOffer;
    if (d && ignore) this.ignoredDrops.add(d);
    this.pickupOffer = null;
  }
  private removeDrop(d: CardDrop): void { this.drops = this.drops.filter((q) => q !== d); this.ignoredDrops.delete(d); }

  /** [撿起]: binder has room -> add the card, remove the drop. */
  takePickup(): boolean {
    const d = this.pickupOffer;
    if (!d || this.binderFull() || this.pickupBlockedDuplicate()) return false;
    this.removeDrop(d); this.closePickup(false);
    this.giveCard(d.cardId);
    return true;
  }
  /** [放著不撿] / Esc: the drop stays on the floor and is ignored until the player walks away and back. */
  leavePickup(): void { if (this.pickupOffer) this.closePickup(true); }
  /** [轉成 N 墨錠]: full binder -> the drop is removed and turns into ink sticks. */
  convertPickup(): boolean {
    const d = this.pickupOffer;
    if (!d || (!this.binderFull() && !this.pickupBlockedDuplicate())) return false;
    this.removeDrop(d); this.closePickup(false);
    const g = this.tuning.cards.binderFullGold ?? 5;
    this.gold += g; this.binderRefused++;
    this.showBanner(`「${cardById(d.cardId)?.name ?? ''}」化為 ${g} 墨錠`);
    this.beep(880, 80, 'triangle', 0.05, 1200);
    return true;
  }
  /** Full binder: replace binder entry `i` (binderEntries order) with the offered card; the replaced card turns into N 墨錠. */
  replacePickup(i: number): boolean {
    const d = this.pickupOffer;
    if (!d || !this.binderFull() || this.pickupBlockedDuplicate()) return false;
    const list = this.binderEntries();
    if (i < 0 || i >= list.length) return false;
    const old = list[i], oc = cardById(old), nc = cardById(d.cardId);
    const n = this.owned.get(old) ?? 0;
    if (n <= 1) this.owned.delete(old); else this.owned.set(old, n - 1);
    const slot = this.owned.has(old) ? -1 : this.cardHot.indexOf(old);
    if (slot >= 0) { this.cardHot[slot] = null; this.cardUses.delete(old); }
    else if (!this.owned.has(old)) this.cardUses.delete(old);
    this.owned.set(d.cardId, (this.owned.get(d.cardId) ?? 0) + 1);
    if (nc?.active) {
      this.cardUses.set(d.cardId, (this.cardUses.get(d.cardId) ?? 0) + nc.active.uses);
      if (slot >= 0 && !this.cardHot.includes(d.cardId)) this.cardHot[slot] = d.cardId; else this.slotActive(d.cardId);
    }
    if (slot >= 0) for (const [oid] of this.owned) { const c = cardById(oid); if (c?.active) this.slotActive(oid); }
    this.codex.add(d.cardId); saveCodex(this.codex);
    this.refreshStats();
    this.removeDrop(d); this.closePickup(false);
    const g = this.tuning.cards.binderFullGold ?? 5;
    this.gold += g;
    this.showBanner(`「${nc?.name ?? ''}」換下「${oc?.name ?? ''}」（化為 ${g} 墨錠）`);
    this.beep(660, 80, 'triangle', 0.05, 990);
    return true;
  }

  openChoice(source: ChoiceSource, offers: string[]): void {
    this.choice = { open: true, source, offers: offers.slice(0, 3), roomId: this.roomId };
    this.mouseDown = false; this.attackBuffer = 0; this.dodgeBuffer = 0;
    this.closePanels();
    this.buildChoiceUi();
  }

  pickChoice(i: number): void {
    if (!this.choice.open || i < 0 || i >= this.choice.offers.length) return;
    const id = this.choice.offers[i];
    const source = this.choice.source!;
    this.choiceHistory.push({ source, floor: this.floor, roomId: this.choice.roomId, offers: [...this.choice.offers], picked: id });
    this.closeChoiceUi();
    if (source === 'clear') {
      // M3: the picked 指定卡 goes into the permanent 指定口袋 (owned once)
      if (!this.pocket.owned.includes(id) && isDesignated(id)) {
        this.pocket.owned.push(id);
        savePocket(this.pocket);
        this.codex.add(id); saveCodex(this.codex);
        this.showBanner(`「${cardById(id)?.name}」放進指定口袋（永久保留）`);
        this.bus.emit({ type: 'pocketChanged' });
      }
      return;
    }
    this.giveCard(id);
  }

  nearestFloor(x: number, y: number): { x: number; y: number } {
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
  rollTreasureWeapon(roomId: number): void {
    const rng = rewardRng(this.seed, this.floor, roomId, 'weapon');
    if (rng() >= this.tuning.cards.treasureWeaponChance) return;
    let wpn = WEAPON_IDS[Math.floor(rng() * WEAPON_IDS.length)];
    if (wpn === this.weaponId) wpn = WEAPON_IDS[(WEAPON_IDS.indexOf(wpn) + 1) % WEAPON_IDS.length];
    const tm = markers(templateById(this.layout.rooms[roomId].templateId)!).find((m) => m.ch === 'T');
    if (!tm) return;
    this.groundWeapons.push({ roomId, x: (tm.c + 0.5) * TILE, y: (tm.r + 3.5) * TILE, weapon: wpn, armed: true });
  }

  pedestalsHere(): Array<{ weapon: WeaponId; x: number; y: number }> {
    if (this.mode !== 'dungeon' || !this.layout || this.floor !== 1 || this.roomId !== this.layout.startId) return [];
    return this.extraPed.map((w, i) => ({ weapon: w, x: (START_PEDESTAL_COLS[i] + 0.5) * TILE, y: (START_PEDESTAL_ROW + 0.5) * TILE }));
  }

  /** 3 distinct weapons on the start-room pedestals this run (seeded by the run seed); ?weapon=X is always included. */
  rollPedestalExtras(): WeaponId[] {
    const rng = rewardRng(this.seed, 0, 0, 'pedestals'), pool = [...WEAPON_IDS], out: WeaponId[] = [];
    for (let i = 0; i < 3; i++) out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
    const forced = this.urlWeapon;
    if (forced && (WEAPON_IDS as string[]).includes(forced) && !out.includes(forced)) out[Math.floor(rng() * 3)] = forced;
    // shuffle the left-to-right order so the forced weapon is not always in one slot
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
    return out;
  }

  /** Card drops, ground weapons (swap: old one is dropped) and start-room weapon pedestals. */
  checkPickups(): void {
    for (const d of [...this.itemDrops]) {
      if (d.roomId !== this.roomId || this.mode !== 'dungeon') continue;
      if (Math.hypot(d.x - this.px, d.y - this.py) >= this.tuning.items.pickupRadiusPx) continue;
      if (this.addItem(d.itemId, 1, true)) this.itemDrops = this.itemDrops.filter((q) => q !== d);
      else if (this.fullMsgCd <= 0) { this.fullMsgCd = 1500; this.floatText(this.px, this.py - 26, '背包已滿', '#ff8a7a'); this.beep(160, 120, 'sawtooth', 0.05); }
    }
    // card drops (2026-12-24, user): walking onto one opens a pickup confirmation instead of auto-picking it up.
    // A drop the player left behind (放著不撿) is ignored until the player walks out of its radius + 16 px and comes back.
    for (const d of [...this.drops]) {
      if (d.roomId !== this.roomId || this.mode !== 'dungeon') continue;
      const dist = Math.hypot(d.x - this.px, d.y - this.py);
      if (this.ignoredDrops.has(d)) { if (dist > CARD_PICKUP_R + 16) this.ignoredDrops.delete(d); continue; }
      if (dist < CARD_PICKUP_R && !this.pickupOffer) {
        if (this.botOn) { this.drops = this.drops.filter((q) => q !== d); this.giveCard(d.cardId); continue; }   // balance bot keeps the old auto pickup
        this.pickupOffer = d;
        this.mouseDown = false; this.rightDown = false; this.attackBuffer = 0; this.secBuffer = 0; this.dodgeBuffer = 0;
        this.closePanels();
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

  updatePlayerBolts(dt: number): void {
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
      if (gone) { this.playerBolts = this.playerBolts.filter((q) => q !== b); }
    }
  }

  buildFloorTraps(id: number): void {
    this.floorTraps = []; this.arrows = [];
    if (this.mode !== 'dungeon' || this.layout.rooms[id].type !== 'combat') return;
    for (const s of planTraps(this.seed, this.floor, id, this.template, this.tuning.traps)) this.floorTraps.push(this.makeTrap(s, this.tuning.traps.graceMs + s.offset));
    if (this.ev(5) > 0) this.addEdictTraps(id, this.ev(5));
  }

  /** 禁書令 5 精裝陷阱: +1 trap per level in combat rooms; from level 1, floors 2+ may also get a trap kind of the next floor
   *  ("later-floor traps appear earlier"). Floor 1 keeps only its harmless shallow 2x2 pool: no damaging trap is ever added there. */
  addEdictTraps(id: number, lv: number): void {
    const tun = this.tuning.traps, t = this.template;
    const rng = metaRng(this.seed, this.floor, id, 'edict-traps');
    const cfg = floorCfg(tun, this.floor >= 2 ? Math.min(5, this.floor + 1) : 1);
    const kinds = (Object.keys(cfg.weights) as TrapKind[]).filter((k) => (cfg.weights[k] ?? 0) > 0);
    if (!kinds.length) return;
    const banned = forbiddenTiles(t);
    const blocked = new Set<string>();
    for (const tr of this.floorTraps) for (let dr = 0; dr < tr.size; dr++) for (let dc = 0; dc < tr.size; dc++) blocked.add(`${tr.c + dc},${tr.r + dr}`);
    for (let n = 0; n < lv; n++) {
      for (let tries = 0; tries < 60; tries++) {
        const kind: TrapKind = this.floor === 1 ? 'pool' : kinds[Math.floor(rng() * kinds.length)];
        const size = TRAP_TILES;   // 2026-12-26: edict traps are 2x2 (4 tiles) too
        if (this.floor === 1 && this.floorTraps.some((tr) => tr.size > 1)) break;   // floor 1: at most one shallow pool per room
        const c = 1 + Math.floor(rng() * (COLS - 1 - size)), r = 1 + Math.floor(rng() * (ROWS - 1 - size));
        const cells: Array<{ c: number; r: number }> = [];
        for (let dr = 0; dr < size; dr++) for (let dc = 0; dc < size; dc++) cells.push({ c: c + dc, r: r + dr });
        if (cells.some((q) => t.rows[q.r]?.[q.c] !== '.' || (banned.has(`${q.c},${q.r}`) || blocked.has(`${q.c},${q.r}`)))) continue;
        if (this.floorTraps.some((tr) => Math.max(Math.abs(tr.c - c), Math.abs(tr.r - r)) < tun.spacing)) continue;
        let shooter: TrapSpec['shooter'];
        if (kind === 'plate') {
          if (!((r >= 1 && r <= 4) || (r >= 10 && r <= 13))) continue;
          const side: 'e' | 'w' = rng() < 0.5 ? 'w' : 'e';
          const ok = (sd: 'e' | 'w') => { const sc = sd === 'w' ? 0 : COLS - 1; if (t.rows[r][sc] !== '#') return false; for (let x = sc + (sd === 'w' ? 1 : -1); x !== c; x += sd === 'w' ? 1 : -1) if (t.rows[r][x] !== '.') return false; return true; };
          const sd = ok(side) ? side : ok(side === 'w' ? 'e' : 'w') ? (side === 'w' ? 'e' : 'w') : null;
          if (!sd) continue;
          shooter = { c: sd === 'w' ? 0 : COLS - 1, r, dir: sd === 'w' ? 'e' : 'w' };
        }
        const nb = new Set(blocked); for (const q of cells) nb.add(`${q.c},${q.r}`);
        if (!stillConnected(t, nb)) continue;
        for (const q of cells) blocked.add(`${q.c},${q.r}`);
        const spec: TrapSpec = { kind, c, r, size, offset: Math.floor(rng() * 1200), toxic: kind === 'pool' && this.floor > 1 ? rng() < (cfg.toxicPool ?? 0) : false, shooter };
        this.floorTraps.push(this.makeTrap(spec, tun.graceMs + spec.offset));
        break;
      }
    }
  }

  makeTrap(s: TrapSpec, idleLen: number): FloorTrap {
    let lane: FloorTrap['lane'] = null;
    if (s.kind === 'plate' && s.shooter) {
      const dir = s.shooter.dir === 'e' ? 1 : -1, r = s.shooter.r;
      let c = s.shooter.c + dir;
      while (c > 0 && c < COLS - 1 && this.grid[r][c] !== WALL) c += dir;
      lane = { x0: dir > 0 ? (s.shooter.c + 1) * TILE : s.shooter.c * TILE, y0: (r + 0.5) * TILE, x1: dir > 0 ? c * TILE : (c + 1) * TILE, y1: (r + 0.5) * TILE, dir };
    }
    const sk = trapSkin(this.floor, s.kind);
    const size = s.size ?? TRAP_TILES;
    return { id: this.nextTrapId++, kind: s.kind, skin: sk.key, skinName: sk.name, size, c: s.c, r: s.r, x: (s.c + size / 2) * TILE, y: (s.r + size / 2) * TILE, toxic: !!s.toxic, phase: 'idle', t: 0, idleLen, hit: new Set(), cd: 0, lane };
  }

  spawnTrapAt(kind: TrapKind, c: number, r: number, o?: { toxic?: boolean; idleMs?: number; shooterDir?: 'e' | 'w' }): void {
    const dir = o?.shooterDir ?? 'e';
    const spec: TrapSpec = { kind, c, r, size: TRAP_TILES, offset: 0, toxic: o?.toxic, shooter: kind === 'plate' ? { c: dir === 'e' ? 0 : COLS - 1, r, dir } : undefined };
    this.floorTraps.push(this.makeTrap(spec, o?.idleMs ?? 0));
  }

  trapActive(tr: FloorTrap): boolean { return tr.phase === 'active'; }

  /** Phases: idle -> warn (visible telegraph, never skipped) -> active (damage) -> idle. Plates wait for something to step on them. */
  updateFloorTraps(dtMs: number): void {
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

  plateStepped(tr: FloorTrap): boolean {
    const h = 13 + 16 * (tr.size - 1);   // the whole block triggers (2x2: centre +-29 px)
    if (Math.abs(this.px - tr.x) < h && Math.abs(this.py - tr.y) < h) return true;
    return this.enemies.some((e) => e.spawnLeft <= 0 && Math.abs(e.x - tr.x) < h && Math.abs(e.y - tr.y) < h);
  }

  /** Blade / vent damage while ACTIVE. Player goes through hurtPlayer (so dodge i-frames and shields work); enemies are hurt once per activation. */
  trapDamage(tr: FloorTrap): void {
    const T = this.tuning.traps, vent = tr.kind === 'vent';
    const R = T.vent.radiusPx;
    // 2x2 traps (2026-12-26): the whole block hurts, blade and vent alike (square footprint = the drawn 2x2 telegraph)
    const hb = 16 * tr.size;
    const inside = (x: number, y: number, pad: number) => tr.size > 1 ? Math.abs(x - tr.x) < hb + pad && Math.abs(y - tr.y) < hb + pad : vent ? Math.hypot(x - tr.x, y - tr.y) < R + pad : Math.abs(x - tr.x) < 16 + pad && Math.abs(y - tr.y) < 16 + pad;
    // a 2x2 blade / vent is 64 px wide: a roll (110 px, i-frames for the first ~76 px) still carries the player through it
    // if the whole roll, not only its i-frame window, is safe from floor traps (enemy hits during roll recovery are unchanged)
    if (!this.dead && this.dodgeT < 0 && inside(this.px, this.py, vent ? 4 : 2)) {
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

  poolEffects(tr: FloorTrap): void {
    const T = this.tuning.traps;
    const h = 16 * tr.size;
    const inP = (x: number, y: number) => Math.abs(x - tr.x) < h && Math.abs(y - tr.y) < h;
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

  updateArrows(dt: number): void {
    const T = this.tuning.traps, half = this.tuning.player.size / 2 + T.plate.arrowRadius - 3;
    for (const a of [...this.arrows]) {
      a.x += a.vx * dt; a.y += a.vy * dt;
      let gone = this.solidAt(a.x, a.y);
      if (!gone && !this.dead && this.dodgeT < 0 && Math.abs(a.x - this.px) < half && Math.abs(a.y - this.py) < half) {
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

  updateTraps(dtMs: number): void {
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

  applyFriction(amount: number): void {
    const sp = Math.hypot(this.vx, this.vy);
    if (sp <= amount) { this.vx = this.vy = 0; return; }
    this.vx -= (this.vx / sp) * amount; this.vy -= (this.vy / sp) * amount;
  }

  /** Doors present in the current room (dungeon only). */
  roomDoors(): Dir[] {
    if (this.mode !== 'dungeon' || !this.layout) return [];
    const node = this.layout.rooms[this.roomId];
    return DIRS.filter((d) => node.doors[d] >= 0);
  }

  /** Pixel rect of a door slot on the border. */
  doorRect(d: Dir): { x: number; y: number; w: number; h: number; cx: number; cy: number } {
    const cells = doorCells(d);
    const xs = cells.map((c) => c.c), ys = cells.map((c) => c.r);
    const x = Math.min(...xs) * TILE, y = Math.min(...ys) * TILE;
    const w = (Math.max(...xs) - Math.min(...xs) + 1) * TILE, h = (Math.max(...ys) - Math.min(...ys) + 1) * TILE;
    return { x, y, w, h, cx: x + w / 2, cy: y + h / 2 };
  }

  // ------------------------------------------------------------------ presentation hooks (M2.10)
  // The rules call these exactly where the pre-M2.10 scene drew / played something. They only ANNOUNCE on the bus; GameScene + the
  // 2D renderer (or nothing, headless) decide what that looks like.
  floatText(x: number, y: number, text: string, color: string): void { this.bus.emit({ type: 'floatText', x, y, text, color }); }
  beep(freq: number, ms: number, wave: OscillatorType = 'square', vol = 0.04, slideTo?: number): void { this.bus.emit({ type: 'sound', freq, ms, wave, vol, slideTo }); }
  spawnHitSpark(x: number, y: number): void { this.bus.emit({ type: 'spark', x, y }); }
  fxBurst(x: number, y: number, r: number, color: number): void { this.bus.emit({ type: 'burst', x, y, r, color }); }
  shake(ms: number, intensity: number): void { this.bus.emit({ type: 'shake', ms, intensity }); }
  showBanner(text: string): void { this.bus.emit({ type: 'banner', text }); }
  drawRoom(): void { this.bus.emit({ type: 'roomChanged' }); }
  drawMinimap(): void { this.bus.emit({ type: 'minimapChanged' }); }
  refreshBag(): void { this.bus.emit({ type: 'bagChanged' }); }
  rebuildHearts(): void { this.bus.emit({ type: 'heartsChanged' }); }
  rebuildCardIcons(): void { this.bus.emit({ type: 'cardsChanged' }); }
  buildChoiceUi(): void { this.bus.emit({ type: 'choiceOpened' }); }
  closeChoiceUi(): void {
    this.choice = { open: false, source: null, offers: [], roomId: -1 };
    this.mouseDown = false; this.attackBuffer = 0;
    this.bus.emit({ type: 'choiceClosed' });
  }
  /** Close TAB / codex / bag (they pause the sim). The UI layer drops its panel on 'panelsClosed'. */
  closePanels(): void {
    this.tabOpen = false; this.codexOpen = false; this.bagOpen = false; this.pocketOpen = false; this.bagSel = null; this.edictOpen = false; this.eventOpen = null;
    this.bus.emit({ type: 'panelsClosed' });
  }

  // ================================================================== M3 4.5 expansion (禁書令 + per-run variety)
  /** Level of clause n (1-based) active in this run. */
  ev(n: number): number { return this.mode === 'dungeon' ? (this.edicts[n - 1] ?? 0) : 0; }
  clearsCount(): number { return this.clearsOverride ?? Math.max(this.meta.clears, this.pocket.owned.length > 0 ? 1 : 0); }
  /** 禁書令 opens after the first clear (4.5.4). */
  edictsUnlocked(): boolean { return this.clearsCount() >= 1; }
  ink(): number { return inkOf(this.edicts); }
  pocketCount(): number { return this.pocket.owned.length; }
  unlocks() { return unlocksFor(this.pocketCount()); }
  /** 禁書令 9 減少借閱: carried 指定卡 3 -> 2 -> 1. Uses the chosen clauses (applies from the next start). */
  carryMax(): number {
    const base = this.tuning.cards.carryMax ?? 3;
    const lv = this.edictsUnlocked() ? (clampEdicts(this.edictSel)[8] ?? 0) : 0;
    return Math.max(1, base - lv);
  }
  inStartRoom(): boolean { return this.mode === 'dungeon' && !!this.layout && this.floor === 1 && this.roomId === this.layout.startId && !this.leftStartOnce; }
  /** 借閱櫃台 position in the start room (tile 3.5, 2.5: top-left, away from doors, pedestals and the centre spawn). */
  counterPos(): { x: number; y: number } | null {
    if (this.mode !== 'dungeon' || !this.layout || this.floor !== 1 || this.roomId !== this.layout.startId) return null;
    return { x: 3.5 * TILE, y: 2.5 * TILE };
  }
  nearCounter(): boolean { const c = this.counterPos(); return !!c && Math.hypot(c.x - this.px, c.y - this.py) < 52; }

  enemyHpMult(type: string): number {
    let m = 1 + 0.15 * this.ev(1);
    const pc = this.pocketCount();
    if (pc >= 4 && pc <= 9 && this.floor >= 4) m *= 1.07;   // 4.5.3: floors 4-5 +5-10% enemy HP in runs 4-9
    return m;
  }
  enemyDmg(type: string, dmg: number): number {
    const lv = this.ev(2);
    if (lv <= 0 || dmg <= 0) return dmg;
    const boss = type === 'guardian' || type === 'boss';
    return lv >= 2 || boss ? dmg + 1 : dmg;
  }

  /** 4.5.2: 2nd enemy roster per floor (unlocked at 6 指定卡), picked by the seed. */
  rosterB(): boolean {
    if (!this.unlocks().roster2) return false;
    return metaRng(this.seed, this.floor, 0, 'roster')() < 0.5;
  }
  rosterType(type: string): string {
    if (!this.rosterB()) return type;
    return ROSTER_B[Math.min(5, this.floor)]?.[type] ?? type;
  }
  /** 4.5.2: floor variant 0..2 (visual only: motif / shelves / light). Variant 2 unlocks at 10 指定卡. */
  floorVariant(): number {
    const n = this.unlocks().variant3 ? 3 : 2;
    return Math.floor(metaRng(this.seed, this.floor, 0, 'variant')() * n) % n;
  }

  /** Free floor spot for an extra spawn, away from the player, traps and other enemies. */
  private freeSpot(rng: () => number, minDist = 150): { x: number; y: number } | null {
    for (let tries = 0; tries < 80; tries++) {
      const c = 2 + Math.floor(rng() * (COLS - 4)), r = 2 + Math.floor(rng() * (ROWS - 4));
      if (this.grid[r]?.[c] !== FLOOR) continue;
      if (this.floorTraps.some((tr) => c >= tr.c - 1 && c < tr.c + tr.size + 1 && r >= tr.r - 1 && r < tr.r + tr.size + 1)) continue;
      const x = (c + 0.5) * TILE, y = (r + 0.5) * TILE;
      if (Math.hypot(x - this.px, y - this.py) < minDist) continue;
      if (this.enemies.some((e) => Math.hypot(e.x - x, e.y - y) < 44)) continue;
      return { x, y };
    }
    return null;
  }

  /** 禁書令 3 增訂版: +1 enemy per combat room per level (own RNG stream). */
  spawnExtraEnemies(n: number, delay: number): void {
    const rng = metaRng(this.seed, this.floor, this.roomId, 'revised');
    for (let i = 0; i < n && this.enemies.length < 12; i++) {
      const p = this.freeSpot(rng);
      if (!p) break;
      this.spawnEnemy(this.rosterType(this.pickSpawn('extra', rng)), p.x, p.y, delay);
    }
  }

  makeElite(e: Enemy, affix: EliteAffix): void {
    e.elite = affix;
    if (affix === 'thick') { e.maxHp = Math.round(e.maxHp * 1.6); e.hp = e.maxHp; }
  }

  /** Elites: 4.5.2 occasional elites from 8 指定卡, plus 禁書令 10 巡館員 (+1 elite per floor per level). */
  placeElites(id: number, _delay: number): void {
    const cands = this.enemies.filter((e) => e.def.behavior !== 'guardian' && !e.elite);
    if (!cands.length) return;
    const rng = metaRng(this.seed, this.floor, id, 'elite');
    if (this.unlocks().elites && rng() < 0.3) {
      const e = cands[Math.floor(rng() * cands.length)];
      this.makeElite(e, rng() < 0.5 ? 'thick' : 'wet');
    }
    const want = this.ev(10);
    if (want > 0 && this.elitesPlaced.size < want) {
      const rooms = this.layout.rooms.filter((r) => r.type === 'combat').map((r) => r.id).sort((a, b) => a - b);
      const pick = metaRng(this.seed, this.floor, 0, 'patrol');
      const chosen = new Set<number>();
      const pool = [...rooms];
      while (chosen.size < want && pool.length) chosen.add(pool.splice(Math.floor(pick() * pool.length), 1)[0]);
      // if a chosen room had no candidates it is simply skipped; fall back to the first combat room with enemies
      if (chosen.has(id) || (this.elitesPlaced.size === 0 && id === rooms[0])) {
        const left = cands.filter((e) => !e.elite);
        if (left.length) { this.makeElite(left[Math.floor(rng() * left.length)], rng() < 0.5 ? 'thick' : 'wet'); this.elitesPlaced.add(id); }
      }
    }
  }

  /** 禁書令 7 藥櫃上鎖: Q/E potion drops -25% per level (separate roll, only when active). */
  dropItemMaybe(id: string, x: number, y: number, purpose: string): void {
    const lv = this.ev(7);
    if (lv > 0 && (id === 'hp' || id === 'stamina') && metaRng(this.seed, this.floor, this.roomId, `cabinet:${purpose}`)() < 0.25 * lv) return;
    this.spawnItemDrop(id, x, y);
  }

  // ---------------------------------------------------------------- room events (4.5.2)
  /** 1-2 events per run, seeded; only kinds unlocked by the 指定口袋 count. */
  planEvents(): void {
    this.events = [];
    if (this.mode !== 'dungeon') return;
    const u = this.unlocks();
    const kinds = ([['shop', u.shop], ['exchange', u.exchange], ['sealed', u.sealed], ['rain', u.rain], ['nest', u.nest]] as Array<[EventKind, boolean]>).filter((k) => k[1]).map((k) => k[0]);
    if (!kinds.length) return;
    const rng = metaRng(this.seed, 0, 0, 'events');
    const count = rng() < 0.5 ? 1 : 2;
    const pool = [...kinds];
    const floors = [1 + Math.floor(rng() * 2), 3 + Math.floor(rng() * 2)];
    for (let i = 0; i < count && pool.length; i++) {
      const kind = pool.splice(Math.floor(rng() * pool.length), 1)[0];
      this.events.push({ floor: floors[i], roomId: -1, kind, x: 0, y: 0, used: false, state: 'idle', t: 0, wave: 0 });
    }
  }

  /** Events of this floor get a combat room (deterministic) once the layout exists. */
  eventHere(): RoomEvent | null {
    if (this.mode !== 'dungeon' || !this.layout) return null;
    for (const ev of this.events) {
      if (ev.floor !== this.floor) continue;
      if (ev.roomId < 0) {
        const rooms = this.layout.rooms.filter((r) => r.type === 'combat').sort((a, b) => a.id - b.id);
        if (!rooms.length) continue;
        const taken = new Set(this.events.filter((o) => o !== ev && o.floor === this.floor).map((o) => o.roomId));
        const rng = metaRng(this.seed, this.floor, 0, `event-room:${ev.kind}`);
        const free = rooms.filter((r) => !taken.has(r.id));
        const room = (free.length ? free : rooms)[Math.floor(rng() * (free.length ? free.length : rooms.length))];
        ev.roomId = room.id;
        const p = this.eventSpot(room.templateId, rng);
        ev.x = p.x; ev.y = p.y;
      }
      if (ev.roomId === this.roomId) return ev;
    }
    return null;
  }

  private eventSpot(templateId: string, rng: () => number): { x: number; y: number } {
    const t = templateById(templateId)!;
    const g = t.rows;
    const cands: Array<{ c: number; r: number }> = [];
    for (let r = 2; r < ROWS - 2; r++) for (let c = 2; c < COLS - 2; c++) {
      if (g[r][c] !== '.') continue;
      if (Math.abs(c - 12) <= 2 && Math.abs(r - 7) <= 2) continue;      // centre spawn
      if (r >= 5 && r <= 9 && (c <= 3 || c >= COLS - 4)) continue;      // side door lanes
      if (c >= 10 && c <= 14 && (r <= 3 || r >= ROWS - 4)) continue;    // top / bottom door lanes
      let near = false;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (g[r + dr]?.[c + dc] === '#') near = true;
      if (c >= 17 && r <= 4) continue;                              // under the minimap (top-right)
      cands.push({ c, r });
    }
    const top = cands.filter((q) => q.r <= 5);
    const list = top.length ? top : cands;
    if (!list.length) return { x: 6.5 * TILE, y: 3.5 * TILE };
    const q = list[Math.floor(rng() * list.length)];
    return { x: (q.c + 0.5) * TILE, y: (q.r + 0.5) * TILE };
  }

  nearEvent(): RoomEvent | null {
    const ev = this.eventHere();
    return ev && Math.hypot(ev.x - this.px, ev.y - this.py) < 50 ? ev : null;
  }

  /** G / click: open the nearby event (only in a cleared room, so it never interrupts a fight). */
  interact(): boolean {
    if (this.dead || this.won || this.isPaused()) return false;
    const ev = this.nearEvent();
    if (!ev || !this.cleared.has(this.roomId)) return false;
    if (ev.kind === 'rain' || ev.kind === 'nest') {
      if (ev.state !== 'idle') return false;
      this.startChallenge(ev);
      return true;
    }
    if (ev.used) return false;
    this.eventOpen = ev;
    this.mouseDown = false;
    return true;
  }

  closeEvent(): void { this.eventOpen = null; }

  shopOffers(ev: RoomEvent): Array<{ kind: 'card' | 'hp' | 'stamina'; id: string; price: number }> {
    const rng = metaRng(this.seed, ev.floor, ev.roomId, 'shop');
    const out: Array<{ kind: 'card' | 'hp' | 'stamina'; id: string; price: number }> = [];
    const price = { common: 4, rare: 7, legendary: 12 } as const;
    const used = new Set<string>();
    for (let i = 0; i < 2; i++) {
      const pool = RUN_CARDS.filter((c) => !used.has(c.id));
      const c = pool[Math.floor(rng() * pool.length)];
      used.add(c.id);
      out.push({ kind: 'card', id: c.id, price: price[c.rarity] });
    }
    out.push({ kind: 'hp', id: 'hp', price: 5 }, { kind: 'stamina', id: 'stamina', price: 3 });
    return out;
  }
  shopBought = new Map<string, Set<number>>();

  buyShop(i: number): boolean {
    const ev = this.eventOpen;
    if (!ev || ev.kind !== 'shop') return false;
    const o = this.shopOffers(ev)[i];
    if (!o) return false;
    const key = `${ev.floor}:${ev.roomId}`;
    const bought = this.shopBought.get(key) ?? new Set<number>();
    if (bought.has(i)) return false;
    if (this.gold < o.price) { this.floatText(this.px, this.py - 26, '墨錠不足', '#cfc3a0'); return false; }
    if (o.kind === 'card' && this.binderCount() >= this.binderMax()) { this.floatText(this.px, this.py - 26, '收藏冊已滿', '#cfc3a0'); return false; }
    this.gold -= o.price;
    bought.add(i); this.shopBought.set(key, bought);
    if (o.kind === 'card') this.giveCard(o.id);
    else if (!this.addItem(o.id, 1, true)) { this.gold += o.price; bought.delete(i); return false; }
    this.beep(880, 80, 'triangle', 0.05, 1200);
    return true;
  }

  /** Normal (non-designated) cards in the binder that can be exchanged. */
  exchangeables(): string[] { return [...this.owned.keys()].filter((id) => !isDesignated(id)); }

  exchangeCard(id: string): string | null {
    const ev = this.eventOpen;
    if (!ev || ev.kind !== 'exchange' || ev.used) return null;
    const c = cardById(id);
    if (!c || isDesignated(id) || !this.owned.has(id)) return null;
    const pool = RUN_CARDS.filter((q) => q.rarity === c.rarity && q.id !== id);
    if (!pool.length) return null;
    const rng = metaRng(this.seed, ev.floor, ev.roomId, `exchange:${id}`);
    const got = pool[Math.floor(rng() * pool.length)];
    const n = this.owned.get(id)!;
    if (n > 1) this.owned.set(id, n - 1); else this.owned.delete(id);
    if (c.active) {
      this.cardUses.delete(id);
      this.cardHot = this.cardHot.map((h) => (h === id && !this.owned.has(id) ? null : h));
    }
    this.refreshStats();
    this.giveCard(got.id);
    ev.used = true;
    this.eventOpen = null;
    return got.id;
  }

  /** 封印書櫃: spend 1 HP (never below 1) for a hotkey card. */
  openSealed(): string | null {
    const ev = this.eventOpen;
    if (!ev || ev.kind !== 'sealed' || ev.used) return null;
    if (this.hp <= 1) { this.floatText(this.px, this.py - 26, '生命不足', '#cfc3a0'); return null; }
    if (this.binderCount() >= this.binderMax()) { this.floatText(this.px, this.py - 26, '收藏冊已滿', '#cfc3a0'); return null; }
    const pool = RUN_CARDS.filter((c) => !!c.active);
    const rng = metaRng(this.seed, ev.floor, ev.roomId, 'sealed');
    const got = pool[Math.floor(rng() * pool.length)];
    this.hp -= 1;
    this.rebuildHearts();
    this.giveCard(got.id);
    ev.used = true;
    this.eventOpen = null;
    return got.id;
  }

  startChallenge(ev: RoomEvent): void {
    ev.state = 'running'; ev.wave = 1;
    this.challenge = { ev, left: ev.kind === 'rain' ? 45000 : 0 };
    this.doorsLocked = true;
    this.spawnChallengeWave(ev);
    this.showBanner(ev.kind === 'rain' ? '落頁之雨：限時打倒所有敵人！' : '書蟲巢：蟲群來了！');
    this.drawRoom();
  }

  private spawnChallengeWave(ev: RoomEvent): void {
    const rng = metaRng(this.seed, ev.floor, ev.roomId, `wave:${ev.kind}:${ev.wave}`);
    const n = ev.kind === 'rain' ? 2 + ev.wave + Math.floor(this.floor / 2) : 4 + Math.floor(this.floor * 0.8);
    for (let i = 0; i < n; i++) {
      const p = this.freeSpot(rng, 130) ?? { x: (4 + (i % 3) * 7.5) * TILE, y: 3.5 * TILE };
      const type = ev.kind === 'nest' ? this.rosterType(this.pickSpawn('c', rng)) : this.rosterType(this.pickSpawn('extra', rng));
      this.spawnEnemy(type, p.x, p.y, 700);
      this.enemies[this.enemies.length - 1].summoned = true;
    }
    if (ev.kind === 'nest' && this.enemies.length) { const e = this.enemies[this.enemies.length - 1]; this.makeElite(e, 'thick'); }
  }

  private challengeKill(): void {
    const ch = this.challenge;
    if (!ch) return;
    // called before the killed enemy is fully gone? damageEnemy removes it before onEnemyKilled, so length 0 = wave done
    if (this.enemies.length > 0) return;
    const ev = ch.ev;
    if (ev.kind === 'rain' && ev.wave < 3) { ev.wave++; this.spawnChallengeWave(ev); this.showBanner(`落頁之雨：第 ${ev.wave} 波`); return; }
    this.finishChallenge(true);
  }

  private finishChallenge(success: boolean): void {
    const ch = this.challenge;
    if (!ch) return;
    const ev = ch.ev;
    this.challenge = null;
    ev.state = success ? 'done' : 'failed';
    ev.used = true;
    this.doorsLocked = this.enemies.length > 0;
    if (!success) { this.showBanner('落頁之雨：時間到，挑戰結束'); for (const e of [...this.enemies]) if (e.summoned) this.enemies = this.enemies.filter((q) => q !== e); this.doorsLocked = false; this.drawRoom(); return; }
    if (ev.kind === 'rain') {
      this.openChoice('event', rollOffer(this.seed, ev.floor, ev.roomId, 'event-rain', this.tuning.cards.guardianWeights));
    } else {
      const id = weightedRare(metaRng(this.seed, ev.floor, ev.roomId, 'nest-reward'));
      const p = this.nearestFloor(ev.x, ev.y + 40);
      this.drops.push({ roomId: this.roomId, x: p.x, y: p.y, cardId: id });
      this.showBanner('書蟲巢清除！掉落稀有以上的一般卡');
    }
    this.drawRoom();
  }

  // ---------------------------------------------------------------- per-step updates
  updateExpansion(dtMs: number): void {
    this.eventHere();
    // 禁書令 12 封面加固: gatekeepers at <= 50% HP put on paper armour once
    if (this.ev(12) > 0) for (const e of this.enemies) {
      if (e.type === 'guardian' && e.paperArmor === undefined && e.hp <= e.maxHp * 0.5) {
        e.paperArmorMax = Math.max(4, Math.round(e.maxHp * 0.35)); e.paperArmor = e.paperArmorMax;
        this.showBanner('守門者套上了紙甲！');
      }
    }
    // ink pools from 墨跡回流 / 濕墨
    for (const p of [...this.inkPools]) {
      if (p.warn > 0) { p.warn -= dtMs; continue; }
      p.left -= dtMs;
      p.tick -= dtMs;
      if (p.tick <= 0 && Math.hypot(this.px - p.x, this.py - p.y) < p.r + this.tuning.player.size / 2 - 4) {
        if (this.hurtPlayer(p.x, p.y, 1, null)) p.tick = 900;
      }
      if (p.left <= 0) this.inkPools = this.inkPools.filter((q) => q !== p);
    }
    // 禁書令 13 閉館時間
    const cl = this.ev(13);
    if (cl > 0 && !this.dead) {
      this.floorMs += dtMs;
      const par = [0, 150000, 170000, 190000, 210000, 240000][Math.min(5, this.floor)] ?? 240000;
      const td = this.tide;
      if (td.phase === 'off' && this.floorMs > par) { td.phase = 'warn'; td.t = 0; this.showBanner('閉館時間：墨潮將從房間邊緣湧入'); }
      if (td.phase === 'warn') { td.t += dtMs; if (td.t >= 1500) { td.phase = 'on'; td.t = 0; } }
      if (td.phase === 'on') {
        td.t += dtMs;
        const speed = cl >= 2 ? 9 : 5;   // px per second
        td.depth = Math.min(96, td.depth + speed * dtMs / 1000);
        td.tick -= dtMs;
        const dl = this.px - TILE, dr = (COLS - 1) * TILE - this.px, dtp = this.py - TILE, db = (ROWS - 1) * TILE - this.py;
        if (td.tick <= 0 && Math.min(dl, dr, dtp, db) < td.depth) { if (this.hurtPlayer(this.px, this.py, 1, null)) td.tick = 1000; }
      }
    }
    // challenge timer
    const ch = this.challenge;
    if (ch && ch.ev.kind === 'rain') { ch.left -= dtMs; if (ch.left <= 0) this.finishChallenge(false); }
  }

  /** Boss 2nd opener (12 指定卡): a different opening order. */
  bossOpener2(): boolean { return this.unlocks().bossOpener2 && metaRng(this.seed, 0, 0, 'opener')() < 0.5; }

}

/** 2027-01-03: shorten every enemy attack telegraph by combat.telegraphReduceMs (default 500), never below combat.telegraphMinMs
 *  (default 350). Applied once per tuning object (constructor), so F2 reloads and headless sims get the same values.
 *  Floor traps keep their own warnMs. */
export function applyCombatTuning(t: Tuning): void {
  const tt = t as Tuning & { __combatApplied?: boolean; combat?: Partial<{ telegraphReduceMs: number; telegraphMinMs: number }> };
  if (tt.__combatApplied) return;
  tt.__combatApplied = true;
  const red = tt.combat?.telegraphReduceMs ?? 500, min = tt.combat?.telegraphMinMs ?? 350;
  const cut = (v: number): number => Math.max(Math.min(v, min), v - red);
  for (const d of Object.values(t.enemyTypes)) {
    if (d.windupMs !== undefined) d.windupMs = cut(d.windupMs);
    if (d.slamWindupMs !== undefined) d.slamWindupMs = cut(d.slamWindupMs);
    if (d.ringWindupMs !== undefined) d.ringWindupMs = cut(d.ringWindupMs);
    if (d.fuseMs !== undefined) d.fuseMs = cut(d.fuseMs);
  }
  const adds = (t as unknown as { bossAdds?: { telegraphMs?: number } }).bossAdds;
  if (adds?.telegraphMs !== undefined) adds.telegraphMs = cut(adds.telegraphMs);
  t.feel.boss.minTelegraphMs = Math.min(t.feel.boss.minTelegraphMs, min);
}
