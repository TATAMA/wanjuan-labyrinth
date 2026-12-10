import Phaser from 'phaser';
import { loadTuning, type EnemyType, type Tuning } from '../tuning';
import { parseSeed } from '../dungeon/rng';
import { checkLayout, generateFloor, type FloorLayout, type RoomNode } from '../dungeon/generate';
import {
  COLS, DIRS, DIR_VEC, OPPOSITE, ROWS, TEMPLATES, TILE, doorCells, entryTile, markers, templateById, validateTemplate,
  type Dir, type RoomType, type Template,
} from '../dungeon/templates';
import { FlowField, UNREACHABLE } from '../dungeon/pathfind';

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
}

interface Bolt { x: number; y: number; vx: number; vy: number; r: number; dmg: number; obj: Phaser.GameObjects.Arc }

export interface GameState {
  ready: boolean;
  mode: Mode;
  frame: number;
  simSteps: number;
  fps: number;
  time: number;
  player: { x: number; y: number; vx: number; vy: number; hp: number; maxHp: number; state: PState; invulnerable: boolean; dead: boolean; stunLeftMs: number; facing: { x: number; y: number } };
  dodge: { elapsedMs: number; cooldownLeftMs: number; inIFrameWindow: boolean };
  attack: { activeMs: number; cooldownLeftMs: number; swings: number; hits: number };
  aim: { angleRad: number; angleDeg: number; source: 'mouse' | 'movement'; cursorWorld: { x: number; y: number } | null; mouseDown: boolean; contextMenuPrevented: number };
  dodgeDir: { x: number; y: number };
  /** First enemy in the room (M0 compatibility). x/y = -1 when the room has none. */
  enemy: { x: number; y: number; chase: boolean; backoffLeftMs: number };
  enemies: Array<{ id: number; type: string; x: number; y: number; hp: number; active: boolean }>;
  bolts: number;
  room: { width: number; height: number; tile: number };
  dungeon: {
    seed: number; floor: number; floorSeed: number; roomId: number; roomType: RoomType; templateId: string;
    doorsLocked: boolean; exitActive: boolean; clearedRooms: number[]; visitedRooms: number[]; pages: number;
    roomCount: number; rooms: Array<{ id: number; gx: number; gy: number; type: RoomType; templateId: string; doors: Record<Dir, number> }>;
    transitions: number;
  };
  ui: { heartsFilled: number; deathOverlayVisible: boolean; minimapRooms: number; startHintVisible: boolean; openDoors: Dir[]; lockedDoors: Dir[]; doorHintArrow: boolean };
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
  }

  create(): void {
    const qs = new URLSearchParams(window.location.search);
    this.mode = qs.get('mode') === 'feel' ? 'feel' : 'dungeon';
    const roomParam = qs.get('room');
    if (roomParam && templateById(roomParam)) this.feelTemplateId = roomParam;
    this.urlSeed = parseSeed(qs.get('seed'));

    this.roomGfx = this.add.graphics().setDepth(0);
    this.propGfx = this.add.graphics().setDepth(1);
    this.doorGfx = this.add.graphics().setDepth(2);
    this.playerRect = this.add.rectangle(0, 0, this.tuning.player.size, this.tuning.player.size, 0xe8d9a8).setStrokeStyle(2, 0x3a2a14).setDepth(6);
    this.aimGfx = this.add.graphics().setDepth(7);
    this.slashGfx = this.add.graphics().setDepth(8);
    this.cdBar = this.add.rectangle(0, 0, 24, 3, 0x6ec1e4).setDepth(7);

    this.add.text(12, 8, 'HP', { fontFamily: FONT, fontSize: '14px', color: '#e8d9a8' }).setDepth(20);
    this.hudText = this.add.text(150, 8, '', { fontFamily: FONT, fontSize: '14px', color: '#e8d9a8', backgroundColor: '#14101c' }).setDepth(20).setPadding(4, 1, 4, 1);
    this.minimap = this.add.graphics().setDepth(21);
    this.banner = this.add.text(400, 120, '', { fontFamily: FONT, fontSize: '28px', color: '#f4d35e', fontStyle: 'bold', backgroundColor: '#14101ccc' }).setOrigin(0.5).setPadding(10, 4, 10, 4).setDepth(35).setVisible(false);

    const ovBg = this.add.rectangle(400, 240, 800, 480, 0x0a0610, 0.72);
    const ovTitle = this.add.text(400, 200, 'SWALLOWED BY INK', { fontFamily: 'monospace', fontSize: '40px', color: '#d0463c', fontStyle: 'bold' }).setOrigin(0.5);
    const ovSub = this.add.text(400, 250, 'YOU DIED', { fontFamily: 'monospace', fontSize: '20px', color: '#e8d9a8' }).setOrigin(0.5);
    const ovHint = this.add.text(400, 300, 'Press ENTER or SPACE to restart', { fontFamily: 'monospace', fontSize: '16px', color: '#cfc3a0' }).setOrigin(0.5);
    this.deathOverlay = this.add.container(0, 0, [ovBg, ovTitle, ovSub, ovHint]).setDepth(45).setVisible(false);

    const hintBg = this.add.rectangle(0, 0, 470, 140, 0x120c1c, 0.94).setStrokeStyle(3, 0xc9a24a);
    const hintTitle = this.add.text(0, -52, '萬卷迷城 · 第 1 層', { fontFamily: FONT, fontSize: '20px', color: '#f4d35e', fontStyle: 'bold' }).setOrigin(0.5);
    const hintKeys = this.add.text(0, -8, 'WASD / 方向鍵   移動\n滑鼠瞄準   左鍵攻擊（按住連擊）\nSpace / Shift   翻滾（有無敵幀）\nJ / Z   攻擊（鍵盤）   F3   除錯面板', { fontFamily: FONT, fontSize: '16px', color: '#f4ecd0', align: 'center', lineSpacing: 4 }).setOrigin(0.5);
    const hintGoal = this.add.text(0, 50, '▶ 走進發光的門，開始探索 ◀', { fontFamily: FONT, fontSize: '18px', color: '#7fffd4', fontStyle: 'bold' }).setOrigin(0.5);
    this.hintBox = this.add.container(400, 146, [hintBg, hintTitle, hintKeys, hintGoal]).setDepth(34).setVisible(false);

    this.debugText = this.add.text(12, 36, '', { fontFamily: 'monospace', fontSize: '11px', color: '#9fffa0', backgroundColor: '#000000' }).setDepth(30).setVisible(false).setResolution(2);

    const kb = this.input.keyboard!;
    const K = Phaser.Input.Keyboard.KeyCodes;
    this.keys = kb.addKeys({
      w: K.W, a: K.A, s: K.S, d: K.D, up: K.UP, left: K.LEFT, down: K.DOWN, right: K.RIGHT,
      space: K.SPACE, shift: K.SHIFT,
    }) as Record<string, Phaser.Input.Keyboard.Key>;
    kb.addCapture('SPACE,UP,DOWN,LEFT,RIGHT,F3');
    // Buffer presses on the key event itself so a very short tap between two frames is never lost.
    // While dead, SPACE restarts instead of dodging.
    const buf = () => Math.max(this.tuning.dodge.inputBufferMs, 1);
    kb.on('keydown-SPACE', (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (this.dead) { this.restart(); return; }
      this.dodgeBuffer = buf();
    });
    kb.on('keydown-SHIFT', (e: KeyboardEvent) => { if (!e.repeat && !this.dead) this.dodgeBuffer = buf(); });
    const queueAttack = (e: KeyboardEvent) => { if (!e.repeat && !this.dead) this.attackBuffer = buf(); };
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
      if (p.button !== 0) return;
      this.mouseDown = true;
      if (!this.dead) this.attackBuffer = buf();
    });
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => { if (p.button === 0) this.mouseDown = false; });
    this.input.on('pointerupoutside', () => { this.mouseDown = false; });
    this.input.on('gameout', () => { this.mouseDown = false; });
    const canvas = this.game.canvas;
    canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); this.contextMenuPrevented++; }, true);
    canvas.style.touchAction = 'none';
    canvas.style.userSelect = 'none';

    const toggleDebug = (e: KeyboardEvent) => { if (e.repeat) return; this.debugOn = !this.debugOn; };
    kb.on('keydown-F3', toggleDebug);
    kb.on('keydown-BACKTICK', toggleDebug);
    kb.on('keydown-R', (e: KeyboardEvent) => { if (!e.repeat) this.reloadTuning(); });
    kb.on('keydown-ENTER', (e: KeyboardEvent) => { if (!e.repeat && this.dead) this.restart(); });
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
      setHp: (hp) => { this.hp = Math.max(1, Math.min(this.tuning.player.maxHp, hp)); },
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
    this.hp = t.player.maxHp;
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
    this.seed = this.urlSeed ?? (Math.floor(Math.random() * 2 ** 31) >>> 0);
      this.pages = 0;
      this.startFloor(1);
    }
  }

  private resetPlayerTimers(): void {
    this.dodgeT = -1; this.cooldownLeft = 0; this.hitInvulnLeft = 0; this.stunLeft = 0; this.dodgeBuffer = 0;
    this.attackBuffer = 0; this.attackActive = 0; this.attackCd = 0; this.attackHit.clear();
  }

  private setupFeelRoom(): void {
    this.template = templateById(this.feelTemplateId)!;
    this.grid = this.buildGrid(this.template, { n: -1, e: -1, s: -1, w: -1 });
    this.doorsLocked = false;
    this.clearEnemies();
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
    this.cleared.clear();
    this.visited.clear();
    this.collected.clear();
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
    this.visited.add(id);
    this.clearEnemies();
    if (fromDir) {
      const e = entryTile(fromDir);
      this.px = (e.c + 0.5) * TILE; this.py = (e.r + 0.5) * TILE;
    } else {
      this.px = 12.5 * TILE; this.py = 7.5 * TILE;
    }
    if (!this.cleared.has(id)) {
      const spawns = markers(this.template).filter((m) => 'crh'.includes(m.ch));
      for (const m of spawns) this.spawnEnemy(this.markerType(m.ch), (m.c + 0.5) * TILE, (m.r + 0.5) * TILE, this.tuning.dungeon.enemySpawnDelayMs);
      if (spawns.length === 0) this.cleared.add(id);
    }
    this.doorsLocked = this.enemies.length > 0;
    this.flowTile = { c: -1, r: -1 };
    this.transitions++;
    this.drawRoom();
    this.drawMinimap();
  }

  private markerType(ch: string): string {
    return ch === 'r' ? 'scribe' : ch === 'h' ? 'tome' : 'inkblot';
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
    this.enemies.push({
      id: this.nextEnemyId++, type, def, x, y, vx: 0, vy: 0, hp: def.hp,
      backoffLeft: 0, stunLeft: 0, flashLeft: 0, spawnLeft: delay, fireCd: (def.fireCooldownMs ?? 0) * 0.6, windupLeft: 0, rect,
    });
  }

  private clearEnemies(): void {
    this.enemies.forEach((e) => e.rect.destroy());
    this.enemies = [];
    this.bolts.forEach((b) => b.obj.destroy());
    this.bolts = [];
  }

  private damageEnemy(e: Enemy, dmg: number, nx: number, ny: number): void {
    e.hp -= dmg;
    e.flashLeft = 90;
    e.stunLeft = this.tuning.attack.enemyStunMs;
    e.windupLeft = 0;
    e.vx = nx * this.tuning.attack.knockbackSpeed; e.vy = ny * this.tuning.attack.knockbackSpeed;
    if (e.hp <= 0) {
      e.rect.destroy();
      this.enemies = this.enemies.filter((k) => k !== e);
      if (this.enemies.length === 0 && this.mode === 'dungeon') this.onRoomCleared();
    }
  }

  private onRoomCleared(): void {
    this.cleared.add(this.roomId);
    this.doorsLocked = false;
    this.bolts.forEach((b) => b.obj.destroy());
    this.bolts = [];
    this.showBanner(this.layout.rooms[this.roomId].type === 'exit' ? '樓梯打開了' : '房間已清除');
    this.drawRoom();
    this.drawMinimap();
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
    return this.dodgeT >= 0 && this.dodgeT >= d.iFrameStartMs && this.dodgeT < d.iFrameEndMs;
  }

  /** Apply a hit to the player from a source point. Returns true if it landed. */
  private hurtPlayer(srcX: number, srcY: number, dmg: number, enemy: Enemy | null): boolean {
    if (this.isInvulnerable() || this.hp <= 0 || this.dead) return false;
    const t = this.tuning;
    this.hp = Math.max(0, this.hp - dmg);
    this.hitInvulnLeft = t.hit.invulnMs;
    this.stunLeft = t.hit.stunMs;
    if (this.dodgeT >= 0) { this.dodgeT = -1; this.cooldownLeft = t.dodge.cooldownMs; } // hit in recovery cancels the roll
    const dx = this.px - srcX, dy = this.py - srcY;
    const d = Math.hypot(dx, dy);
    const n = d > 0.5 ? { x: dx / d, y: dy / d } : { x: -this.facing.x, y: -this.facing.y };
    this.vx = n.x * t.hit.knockbackSpeed; this.vy = n.y * t.hit.knockbackSpeed;
    if (enemy) {
      enemy.vx = -n.x * t.enemy.knockbackSpeed; enemy.vy = -n.y * t.enemy.knockbackSpeed;
      enemy.backoffLeft = t.enemy.backoffMs;
    }
    this.state = 'hurt';
    if (this.hp <= 0) this.die(enemy);
    else if (enemy) this.separateEnemy(enemy);
    return true;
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

    this.cooldownLeft = Math.max(0, this.cooldownLeft - dtMs);
    this.hitInvulnLeft = Math.max(0, this.hitInvulnLeft - dtMs);
    this.stunLeft = Math.max(0, this.stunLeft - dtMs);
    this.attackCd = Math.max(0, this.attackCd - dtMs);
    this.bannerLeft = Math.max(0, this.bannerLeft - dtMs);

    // hit-stop: briefly freeze the simulation after a melee hit so it feels punchy
    if (this.hitStopLeft > 0 && !this.dead) {
      this.hitStopLeft = Math.max(0, this.hitStopLeft - deltaMs);
      this.attackSwing = Math.max(0, this.attackSwing - deltaMs * 0.35); // swing lingers during the freeze
      this.render();
      this.publish(false);
      return;
    }
    this.simSteps++;

    if (this.dead) {
      this.state = 'dead';
      this.dodgeBuffer = 0;
      this.attackBuffer = 0;
      this.render();
      this.publish(false);
      return;
    }

    const dir = this.inputDir();
    if (dir.x !== 0 || dir.y !== 0) this.facing = dir;

    this.updateAim();

    // ---- dodge start (movement direction; if standing still, toward the cursor)
    if (this.dodgeBuffer > 0 && this.dodgeT < 0 && this.cooldownLeft <= 0 && this.stunLeft <= 0 && this.hp > 0) {
      this.dodgeT = 0;
      this.dodgeDir = dir.x !== 0 || dir.y !== 0 ? dir : (this.mouseSeen ? { ...this.aim } : this.facing);
      this.state = 'dodge';
      this.dodgeBuffer = 0;
      this.attackActive = 0;
    }
    this.dodgeBuffer = Math.max(0, this.dodgeBuffer - dtMs);

    // ---- attack start: left mouse (auto-repeat while held) or J / Z, aimed at the cursor
    const heldRepeat = this.mouseDown && t.attack.holdRepeat;
    if ((this.attackBuffer > 0 || heldRepeat) && this.dodgeT < 0 && this.stunLeft <= 0 && this.attackCd <= 0) this.startAttack();
    this.attackBuffer = Math.max(0, this.attackBuffer - dtMs);
    this.attackSwing = Math.max(0, this.attackSwing - dtMs);

    // ---- movement (M0)
    if (this.dodgeT >= 0) {
      const speed = t.dodge.distance / (t.dodge.durationMs / 1000);
      this.vx = this.dodgeDir.x * speed; this.vy = this.dodgeDir.y * speed;
      const step = Math.min(dtMs, t.dodge.durationMs - this.dodgeT);
      this.movePlayer(this.vx * step / 1000, this.vy * step / 1000);
      this.dodgeT += dtMs;
      if (this.dodgeT >= t.dodge.durationMs) {
        this.dodgeT = -1;
        this.cooldownLeft = t.dodge.cooldownMs;
        this.vx *= 0.2; this.vy *= 0.2;
        this.state = 'idle';
      }
    } else if (this.stunLeft > 0) {
      this.state = 'hurt';
      this.applyFriction(t.player.friction * dt);
      this.movePlayer(this.vx * dt, this.vy * dt);
    } else {
      if (dir.x !== 0 || dir.y !== 0) {
        this.vx += dir.x * t.player.accel * dt;
        this.vy += dir.y * t.player.accel * dt;
        const sp = Math.hypot(this.vx, this.vy);
        if (sp > t.player.maxSpeed) { this.vx *= t.player.maxSpeed / sp; this.vy *= t.player.maxSpeed / sp; }
        this.state = 'move';
      } else {
        this.applyFriction(t.player.friction * dt);
        this.state = Math.hypot(this.vx, this.vy) > 1 ? 'move' : 'idle';
      }
      this.movePlayer(this.vx * dt, this.vy * dt);
    }

    // ---- attack hit window: sector in front of the player (rangePx, arcDeg) centred on the aim direction
    if (this.attackActive > 0) {
      const half = Phaser.Math.DegToRad(t.attack.arcDeg / 2);
      const aimA = Math.atan2(this.attackDir.y, this.attackDir.x);
      for (const e of [...this.enemies]) {
        if (this.attackHit.has(e.id) || e.spawnLeft > 0) continue;
        const dx = e.x - this.px, dy = e.y - this.py;
        const d = Math.hypot(dx, dy);
        const er = e.def.size / 2;
        if (d > t.attack.rangePx + er) continue;
        const diff = Math.abs(Phaser.Math.Angle.Wrap(Math.atan2(dy, dx) - aimA));
        const slack = d > er ? Math.asin(Math.min(1, er / d)) : Math.PI; // the enemy's body width counts
        if (diff > half + slack) continue;
        this.attackHit.add(e.id);
        this.attackHits++;
        this.damageEnemy(e, t.attack.damage, this.attackDir.x, this.attackDir.y); // knockback along the aim
        this.hitStopLeft = Math.max(this.hitStopLeft, t.attack.hitStopMs);
        this.spawnHitSpark(e.x, e.y);
      }
      this.attackActive = Math.max(0, this.attackActive - dtMs);
    }

    this.updateEnemies(dtMs);
    this.updateBolts(dt);

    // ---- contact damage (AABB overlap)
    for (const e of this.enemies) {
      if (e.spawnLeft > 0) continue;
      const reach = (t.player.size + e.def.size) / 2;
      if (Math.abs(this.px - e.x) < reach && Math.abs(this.py - e.y) < reach) {
        if (this.hurtPlayer(e.x, e.y, e.def.contactDamage, e)) break;
      }
    }

    if (!this.dead && this.mode === 'dungeon') this.checkRoomEvents();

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

    for (const e of this.enemies) {
      e.flashLeft = Math.max(0, e.flashLeft - dtMs);
      if (e.spawnLeft > 0) { e.spawnLeft = Math.max(0, e.spawnLeft - dtMs); continue; }
      e.backoffLeft = Math.max(0, e.backoffLeft - dtMs);
      e.stunLeft = Math.max(0, e.stunLeft - dtMs);
      e.fireCd = Math.max(0, e.fireCd - dtMs);

      if (e.backoffLeft > 0 || e.stunLeft > 0) {
        this.moveEnemy(e, e.vx * dt, e.vy * dt);
        const sp = Math.hypot(e.vx, e.vy);
        const dec = 900 * dt;
        if (sp <= dec) { e.vx = e.vy = 0; } else { e.vx -= (e.vx / sp) * dec; e.vy -= (e.vy / sp) * dec; }
        continue;
      }
      if (!this.enemyChase) continue;

      const dist = Math.hypot(this.px - e.x, this.py - e.y);
      const los = this.clearLine(e.x, e.y, this.px, this.py, e.def.size / 2);
      if (e.def.behavior === 'ranged') {
        if (e.windupLeft > 0) {
          e.windupLeft -= dtMs;
          if (e.windupLeft <= 0) { e.windupLeft = 0; this.fireBolt(e); }
          continue;
        }
        const pref = e.def.preferredRangePx ?? 160;
        if (los && dist < pref - 40) {
          const n = this.awayFromPlayer(e);
          this.moveEnemy(e, n.x * e.def.speed * dt, n.y * e.def.speed * dt);
        } else if (!los || dist > pref + 40) {
          this.stepToward(e, los, e.def.speed * dt);
        }
        if (los && e.fireCd <= 0 && dist < pref + 140) e.windupLeft = e.def.windupMs ?? 300;
      } else {
        this.stepToward(e, los, e.def.speed * dt);
      }
    }

    // keep enemies from stacking on each other
    for (let i = 0; i < this.enemies.length; i++) {
      for (let j = i + 1; j < this.enemies.length; j++) {
        const a = this.enemies[i], b = this.enemies[j];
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

  private fireBolt(e: Enemy): void {
    const d = Math.hypot(this.px - e.x, this.py - e.y) || 1;
    const sp = e.def.boltSpeed ?? 200;
    const r = e.def.boltRadius ?? 5;
    const obj = this.add.circle(e.x, e.y, r, 0x1a0f2e).setStrokeStyle(2, 0xb48cd8).setDepth(8);
    this.bolts.push({ x: e.x, y: e.y, vx: ((this.px - e.x) / d) * sp, vy: ((this.py - e.y) / d) * sp, r, dmg: e.def.boltDamage ?? 1, obj });
    e.fireCd = e.def.fireCooldownMs ?? 1500;
  }

  private updateBolts(dt: number): void {
    const half = this.tuning.player.size / 2;
    for (const b of [...this.bolts]) {
      b.x += b.vx * dt; b.y += b.vy * dt;
      let gone = this.solidAt(b.x, b.y);
      if (!gone && Math.abs(b.x - this.px) < half + b.r && Math.abs(b.y - this.py) < half + b.r) {
        if (this.hurtPlayer(b.x - b.vx * 0.05, b.y - b.vy * 0.05, b.dmg, null)) gone = true;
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

  private startAttack(): void {
    const t = this.tuning;
    this.updateAim();
    this.attackActive = t.attack.activeMs;
    this.attackSwing = t.attack.swingMs;
    this.attackSwingTotal = Math.max(1, t.attack.swingMs);
    this.attackCd = t.attack.cooldownMs;
    this.attackDir = { ...this.aim };
    this.attackHit.clear();
    this.attackBuffer = 0;
    this.swings++;
  }

  private spawnHitSpark(x: number, y: number): void {
    const spark = this.add.star(x, y, 6, 4, 12, 0xfff3b0, 1).setDepth(9);
    this.tweens.add({ targets: spark, scale: 2.2, alpha: 0, angle: 40, duration: 180, onComplete: () => spark.destroy() });
  }

  /** Aim indicator (always while alive): small arc + arrow around the player pointing at the cursor. Swing: crescent sweeping through the attack arc. */
  private drawAimAndSlash(): void {
    const g = this.aimGfx.clear();
    const sg = this.slashGfx.clear();
    if (this.dead) return;
    const t = this.tuning.attack;
    const a = Math.atan2(this.aim.y, this.aim.x);
    const r = this.tuning.player.size / 2 + 12;
    const ready = this.attackCd <= 0;
    const col = ready ? 0x7fffd4 : 0x5a7a72;
    const span = Phaser.Math.DegToRad(34);
    g.lineStyle(3, col, ready ? 0.95 : 0.6);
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

    if (this.attackSwing > 0) {
      const prog = 1 - this.attackSwing / this.attackSwingTotal; // 0 -> 1
      const sa = Math.atan2(this.attackDir.y, this.attackDir.x);
      const half = Phaser.Math.DegToRad(t.arcDeg / 2);
      const lead = sa - half + 2 * half * Math.min(1, prog * 1.3);
      const tail = Math.max(sa - half, lead - Phaser.Math.DegToRad(70));
      const alpha = prog < 0.7 ? 1 : 1 - (prog - 0.7) / 0.3;
      const inner = this.tuning.player.size / 2 + 4, outer = t.rangePx;
      sg.fillStyle(0xfff6d8, 0.75 * alpha);
      sg.beginPath();
      sg.arc(this.px, this.py, outer, tail, lead, false);
      sg.arc(this.px, this.py, inner, lead, tail, true);
      sg.closePath();
      sg.fillPath();
      sg.lineStyle(3, 0xffffff, alpha);
      sg.beginPath();
      sg.arc(this.px, this.py, outer, tail, lead, false);
      sg.strokePath();
    }
  }

  private reloadTuning(): void {
    loadTuning()
      .then((nt) => {
        this.tuning = nt;
        this.enemyChase = nt.enemy.chase;
        this.rebuildHearts();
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
    for (let i = 0; i < this.tuning.player.maxHp; i++) {
      this.hearts.push(this.add.rectangle(46 + i * 20, 16, 14, 14, 0xd0463c).setStrokeStyle(2, 0x2a0d0a).setDepth(20));
    }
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
    this.doorPulse = this.time.now;
    this.drawDoors();
    this.hintBox.setVisible(this.startHintVisible());
    this.playerRect.setPosition(this.px, this.py);
    const flicker = this.hitInvulnLeft > 0 && Math.floor(this.hitInvulnLeft / 70) % 2 === 0;
    this.playerRect.setAlpha(this.dead ? 0.8 : this.inIFrameWindow() ? 0.45 : flicker ? 0.3 : 1);
    this.playerRect.setFillStyle(this.dead ? 0x1a1224 : this.state === 'dodge' ? 0x6ec1e4 : this.state === 'hurt' ? 0xff8a7a : 0xe8d9a8);
    this.playerRect.setAngle(this.dead ? 45 : 0);
    this.deathOverlay.setVisible(this.dead);
    this.debugText.setVisible(this.debugOn && !this.dead);

    this.drawAimAndSlash();

    for (const e of this.enemies) {
      e.rect.setPosition(e.x, e.y);
      e.rect.setAlpha(e.spawnLeft > 0 ? 0.35 : 1);
      const base = Phaser.Display.Color.HexStringToColor(e.def.color).color;
      e.rect.setFillStyle(e.flashLeft > 0 ? 0xffffff : e.windupLeft > 0 ? 0xe8c0ff : base);
    }
    for (const b of this.bolts) b.obj.setPosition(b.x, b.y);

    this.hearts.forEach((h, i) => h.setFillStyle(i < this.hp ? 0xd0463c : 0x3a2a2a));
    const cdFrac = this.cooldownLeft > 0 ? this.cooldownLeft / this.tuning.dodge.cooldownMs : 0;
    this.cdBar.setPosition(this.px, this.py - this.tuning.player.size / 2 - 8).setSize(24 * cdFrac, 3).setVisible(cdFrac > 0);

    this.hudText.setText(this.mode === 'dungeon' ? `第 ${this.floor} 層    書頁 ${this.pages}` : 'FEEL TEST ROOM');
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
        `pos ${this.px.toFixed(0)},${this.py.toFixed(0)}  vel ${this.vx.toFixed(0)},${this.vy.toFixed(0)}  hp ${this.hp}/${t.player.maxHp}`,
        `dodge t=${this.dodgeT.toFixed(0)}ms cd=${this.cooldownLeft.toFixed(0)}ms  atk cd=${this.attackCd.toFixed(0)}ms`,
        `[player] speed ${t.player.maxSpeed} accel ${t.player.accel} fric ${t.player.friction}`,
        `[dodge] dist ${t.dodge.distance} dur ${t.dodge.durationMs} iframe ${t.dodge.iFrameStartMs}-${t.dodge.iFrameEndMs} cd ${t.dodge.cooldownMs} buf ${t.dodge.inputBufferMs}`,
        `[hit] inv ${t.hit.invulnMs} kb ${t.hit.knockbackSpeed} stun ${t.hit.stunMs}`,
        `[attack] dmg ${t.attack.damage} range ${t.attack.rangePx} arc ${t.attack.arcDeg} cd ${t.attack.cooldownMs} hitstop ${t.attack.hitStopMs} aim ${Math.round(Phaser.Math.RadToDeg(Math.atan2(this.aim.y, this.aim.x)))}°`,
        `[enemy] chase ${this.enemyChase} kb ${t.enemy.knockbackSpeed} backoff ${t.enemy.backoffMs} sep ${t.enemy.separationPx}`,
        `R = reload tuning.json  (dead: ENTER/SPACE restart)`,
      ]);
    }
  }

  private publish(ready: boolean): void {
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
        x: this.px, y: this.py, vx: this.vx, vy: this.vy, hp: this.hp, maxHp: this.tuning.player.maxHp,
        state: this.state, invulnerable: this.isInvulnerable(), dead: this.dead, stunLeftMs: this.stunLeft, facing: { ...this.facing },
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
      enemies: this.enemies.map((e) => ({ id: e.id, type: e.type, x: e.x, y: e.y, hp: e.hp, active: e.spawnLeft <= 0 })),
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
        heartsFilled: Math.max(0, this.hp), deathOverlayVisible: this.dead, minimapRooms: this.minimapRooms,
        startHintVisible: this.startHintVisible(),
        openDoors: this.doorsLocked ? [] : this.roomDoors(), lockedDoors: this.doorsLocked ? this.roomDoors() : [],
        doorHintArrow: this.doorHintArrow,
      },
      tuning: this.tuning,
    };
  }
}
