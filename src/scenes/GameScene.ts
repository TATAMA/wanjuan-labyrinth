import Phaser from 'phaser';
import { loadTuning, type Tuning } from '../tuning';

const TILE = 32;
const COLS = 25;
const ROWS = 15;
// 1 = wall (bookshelf), 0 = floor. Border + a few pillars (placeholder room).
const MAP: number[][] = Array.from({ length: ROWS }, (_, r) =>
  Array.from({ length: COLS }, (_, c) => (r === 0 || r === ROWS - 1 || c === 0 || c === COLS - 1 ? 1 : 0)),
);
for (const [c, r] of [[7, 4], [7, 10], [17, 4], [17, 10], [12, 7], [12, 8]]) MAP[r][c] = 1;

type PState = 'idle' | 'move' | 'dodge' | 'hurt' | 'dead';

export interface GameState {
  ready: boolean;
  frame: number;
  fps: number;
  time: number;
  player: { x: number; y: number; vx: number; vy: number; hp: number; maxHp: number; state: PState; invulnerable: boolean; dead: boolean; stunLeftMs: number; facing: { x: number; y: number } };
  dodge: { elapsedMs: number; cooldownLeftMs: number; inIFrameWindow: boolean };
  enemy: { x: number; y: number; chase: boolean; backoffLeftMs: number };
  ui: { heartsFilled: number; deathOverlayVisible: boolean };
  room: { width: number; height: number; tile: number };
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
    };
  }
}

export class GameScene extends Phaser.Scene {
  private tuning!: Tuning;
  private keys!: Record<string, Phaser.Input.Keyboard.Key>;

  // player sim state
  private px = 0; private py = 0; private vx = 0; private vy = 0;
  private hp = 0;
  private state: PState = 'idle';
  private facing = { x: 1, y: 0 };
  private dodgeT = -1;            // ms since dodge start, -1 = not dodging
  private dodgeDir = { x: 1, y: 0 };
  private cooldownLeft = 0;
  private hitInvulnLeft = 0;
  private stunLeft = 0;
  private dodgeBuffer = 0;       // ms left that a dodge press is remembered
  private dead = false;

  // enemy
  private ex = 0; private ey = 0;
  private enemyChase = true;
  private evx = 0; private evy = 0;   // enemy knockback velocity
  private enemyBackoffLeft = 0;      // ms the enemy backs off after a hit
  private deathOverlay!: Phaser.GameObjects.Container;

  // visuals
  private playerRect!: Phaser.GameObjects.Rectangle;
  private enemyRect!: Phaser.GameObjects.Rectangle;
  private hearts: Phaser.GameObjects.Rectangle[] = [];
  private cdBar!: Phaser.GameObjects.Rectangle;
  private debugText!: Phaser.GameObjects.Text;
  private debugOn = false;
  private frameCount = 0;

  constructor() {
    super('Game');
  }

  init(data: { tuning: Tuning }): void {
    this.tuning = data.tuning;
  }

  create(): void {
    this.drawRoom();

    this.enemyRect = this.add.rectangle(0, 0, this.tuning.enemy.size, this.tuning.enemy.size, 0xb5483a).setStrokeStyle(2, 0x2a0d0a).setDepth(5);
    this.playerRect = this.add.rectangle(0, 0, this.tuning.player.size, this.tuning.player.size, 0xe8d9a8).setStrokeStyle(2, 0x3a2a14).setDepth(6);
    this.cdBar = this.add.rectangle(0, 0, 24, 3, 0x6ec1e4).setDepth(7);

    this.add.text(12, 8, 'HP', { fontFamily: 'monospace', fontSize: '14px', color: '#e8d9a8' }).setDepth(20);
    const ovBg = this.add.rectangle(400, 240, 800, 480, 0x0a0610, 0.72);
    const ovTitle = this.add.text(400, 200, 'SWALLOWED BY INK', { fontFamily: 'monospace', fontSize: '40px', color: '#d0463c', fontStyle: 'bold' }).setOrigin(0.5);
    const ovSub = this.add.text(400, 250, 'YOU DIED', { fontFamily: 'monospace', fontSize: '20px', color: '#e8d9a8' }).setOrigin(0.5);
    const ovHint = this.add.text(400, 300, 'Press ENTER or SPACE to restart', { fontFamily: 'monospace', fontSize: '16px', color: '#cfc3a0' }).setOrigin(0.5);
    this.deathOverlay = this.add.container(0, 0, [ovBg, ovTitle, ovSub, ovHint]).setDepth(45).setVisible(false);

    this.debugText = this.add.text(12, 36, '', { fontFamily: 'monospace', fontSize: '11px', color: '#9fffa0', backgroundColor: '#000000' }).setDepth(30).setVisible(false).setResolution(2);

    const kb = this.input.keyboard!;
    const K = Phaser.Input.Keyboard.KeyCodes;
    this.keys = kb.addKeys({
      w: K.W, a: K.A, s: K.S, d: K.D, up: K.UP, left: K.LEFT, down: K.DOWN, right: K.RIGHT,
      space: K.SPACE, shift: K.SHIFT,
    }) as Record<string, Phaser.Input.Keyboard.Key>;
    kb.addCapture('SPACE,UP,DOWN,LEFT,RIGHT,F3');
    // Buffer dodge presses on the event itself so a very short tap between two frames is never lost.
    // While dead, SPACE restarts instead of dodging (single handler so a restart press never queues a dodge).
    const queueDodge = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (this.dead) { this.resetRun(); return; }
      this.dodgeBuffer = Math.max(this.tuning.dodge.inputBufferMs, 1);
    };
    kb.on('keydown-SPACE', queueDodge);
    kb.on('keydown-SHIFT', (e: KeyboardEvent) => { if (!e.repeat && !this.dead) this.dodgeBuffer = Math.max(this.tuning.dodge.inputBufferMs, 1); });
    const toggleDebug = (e: KeyboardEvent) => { if (e.repeat) return; this.debugOn = !this.debugOn; this.debugText.setVisible(this.debugOn); };
    kb.on('keydown-F3', toggleDebug);
    kb.on('keydown-BACKTICK', toggleDebug);
    kb.on('keydown-R', (e: KeyboardEvent) => { if (!e.repeat) this.reloadTuning(); });
    // Restart only works on the death screen, so Enter/Space never restart mid-run (Space = dodge).
    kb.on('keydown-ENTER', (e: KeyboardEvent) => { if (!e.repeat && this.dead) this.resetRun(); });
    kb.addCapture('ENTER');

    window.__GAME_TEST__ = {
      teleportPlayer: (x, y) => { this.px = x; this.py = y; },
      teleportEnemy: (x, y) => { this.ex = x; this.ey = y; },
      setEnemyChase: (on) => { this.enemyChase = on; },
      reset: () => this.resetRun(),
    };

    this.resetRun();
    this.publish(true);
  }

  private resetRun(): void {
    const t = this.tuning;
    this.px = 3 * TILE; this.py = 7.5 * TILE;
    this.vx = this.vy = 0;
    this.hp = t.player.maxHp;
    this.state = 'idle';
    this.facing = { x: 1, y: 0 };
    this.dodgeT = -1; this.cooldownLeft = 0; this.hitInvulnLeft = 0; this.stunLeft = 0; this.dodgeBuffer = 0;
    this.ex = 21 * TILE; this.ey = 7.5 * TILE;
    this.enemyChase = t.enemy.chase;
    this.evx = this.evy = 0; this.enemyBackoffLeft = 0;
    this.dead = false;
    this.rebuildHearts();
  }

  private rebuildHearts(): void {
    this.hearts.forEach((h) => h.destroy());
    this.hearts = [];
    for (let i = 0; i < this.tuning.player.maxHp; i++) {
      this.hearts.push(this.add.rectangle(46 + i * 20, 16, 14, 14, 0xd0463c).setStrokeStyle(2, 0x2a0d0a).setDepth(20));
    }
  }

  private drawRoom(): void {
    const g = this.add.graphics().setDepth(0);
    const bookColors = [0xb5483a, 0x3f7cac, 0x5b8c5a, 0xc9a227, 0x7a4e9c];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const x = c * TILE, y = r * TILE;
        if (MAP[r][c] === 1) {
          g.fillStyle(0x3b2a1c, 1).fillRect(x, y, TILE, TILE);
          for (let i = 0; i < 4; i++) {
            g.fillStyle(bookColors[(c * 3 + r * 5 + i) % bookColors.length], 1).fillRect(x + 2 + i * 7, y + 3 + ((i + c) % 2) * 3, 5, TILE - 8);
          }
          g.fillStyle(0x1f150d, 1).fillRect(x, y + TILE - 3, TILE, 3);
        } else {
          g.fillStyle((r + c) % 2 === 0 ? 0x2a2238 : 0x2f2640, 1).fillRect(x, y, TILE, TILE);
        }
      }
    }
  }

  private solidAt(x: number, y: number): boolean {
    const c = Math.floor(x / TILE), r = Math.floor(y / TILE);
    if (c < 0 || r < 0 || c >= COLS || r >= ROWS) return true;
    return MAP[r][c] === 1;
  }

  private boxHitsWall(cx: number, cy: number, half: number): boolean {
    const e = 0.001;
    return (
      this.solidAt(cx - half, cy - half) || this.solidAt(cx + half - e, cy - half) ||
      this.solidAt(cx - half, cy + half - e) || this.solidAt(cx + half - e, cy + half - e)
    );
  }

  /** Axis-separated move with wall collision; zeroes velocity on blocked axis. */
  private moveWithCollision(dx: number, dy: number, size = this.tuning.player.size, pos?: { x: number; y: number }): { x: number; y: number; hitX: boolean; hitY: boolean } {
    const half = size / 2;
    const p = pos ?? { x: this.px, y: this.py };
    let hitX = false, hitY = false;
    // split into small steps so fast dodges can't tunnel through walls
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 4));
    const sx = dx / steps, sy = dy / steps;
    for (let i = 0; i < steps; i++) {
      if (!this.boxHitsWall(p.x + sx, p.y, half)) p.x += sx; else hitX = true;
      if (!this.boxHitsWall(p.x, p.y + sy, half)) p.y += sy; else hitY = true;
    }
    return { x: p.x, y: p.y, hitX, hitY };
  }

  private movePlayer(dx: number, dy: number): void {
    const r = this.moveWithCollision(dx, dy);
    this.px = r.x; this.py = r.y;
    if (r.hitX) this.vx = 0;
    if (r.hitY) this.vy = 0;
  }

  private moveEnemy(dx: number, dy: number): void {
    const r = this.moveWithCollision(dx, dy, this.tuning.enemy.size, { x: this.ex, y: this.ey });
    this.ex = r.x; this.ey = r.y;
    if (r.hitX) this.evx = 0;
    if (r.hitY) this.evy = 0;
  }

  /** Unit vector from player to enemy (falls back to the player's facing if they share a centre). */
  private awayFromPlayer(): { x: number; y: number } {
    const dx = this.ex - this.px, dy = this.ey - this.py;
    const d = Math.hypot(dx, dy);
    return d > 0.5 ? { x: dx / d, y: dy / d } : { x: -this.facing.x, y: -this.facing.y };
  }

  /** Push the enemy out so its centre is at least separationPx from the player, trying other directions if a wall blocks. */
  private separateEnemy(): void {
    const sep = this.tuning.enemy.separationPx;
    const n = this.awayFromPlayer();
    if (Math.hypot(this.ex - this.px, this.ey - this.py) >= sep) return;
    const base = Math.atan2(n.y, n.x);
    for (const off of [0, Math.PI / 4, -Math.PI / 4, Math.PI / 2, -Math.PI / 2, (3 * Math.PI) / 4, (-3 * Math.PI) / 4, Math.PI]) {
      const a = base + off;
      const cx = this.px + Math.cos(a) * sep, cy = this.py + Math.sin(a) * sep;
      if (!this.boxHitsWall(cx, cy, this.tuning.enemy.size / 2)) { this.ex = cx; this.ey = cy; return; }
    }
  }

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
    if (this.hitInvulnLeft > 0) return true;
    return this.inIFrameWindow();
  }

  private inIFrameWindow(): boolean {
    const d = this.tuning.dodge;
    return this.dodgeT >= 0 && this.dodgeT >= d.iFrameStartMs && this.dodgeT < d.iFrameEndMs;
  }

  update(_time: number, deltaMs: number): void {
    const dtMs = Math.min(deltaMs, 50);
    const dt = dtMs / 1000;
    const t = this.tuning;
    this.frameCount++;

    this.cooldownLeft = Math.max(0, this.cooldownLeft - dtMs);
    this.hitInvulnLeft = Math.max(0, this.hitInvulnLeft - dtMs);
    this.stunLeft = Math.max(0, this.stunLeft - dtMs);
    this.enemyBackoffLeft = Math.max(0, this.enemyBackoffLeft - dtMs);

    if (this.dead) {
      this.state = 'dead';
      this.dodgeBuffer = 0;
      this.render();
      this.publish(false);
      return;
    }

    const dir = this.inputDir();
    if (dir.x !== 0 || dir.y !== 0) this.facing = dir;

    // ---- dodge start
    const wantDodge = this.dodgeBuffer > 0;
    if (wantDodge && this.dodgeT < 0 && this.cooldownLeft <= 0 && this.stunLeft <= 0 && this.hp > 0) {
      this.dodgeT = 0;
      this.dodgeDir = dir.x !== 0 || dir.y !== 0 ? dir : this.facing;
      this.state = 'dodge';
      this.dodgeBuffer = 0;
    }
    this.dodgeBuffer = Math.max(0, this.dodgeBuffer - dtMs);

    // ---- movement
    if (this.dodgeT >= 0) {
      const speed = t.dodge.distance / (t.dodge.durationMs / 1000);
      this.vx = this.dodgeDir.x * speed; this.vy = this.dodgeDir.y * speed;
      // advance, clamping the last step so total distance == tuning distance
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
      // knockback glide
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

    // ---- enemy
    if (this.enemyBackoffLeft > 0) {
      this.moveEnemy(this.evx * dt, this.evy * dt);
      const sp = Math.hypot(this.evx, this.evy);
      const dec = 900 * dt;
      if (sp <= dec) { this.evx = this.evy = 0; } else { this.evx -= (this.evx / sp) * dec; this.evy -= (this.evy / sp) * dec; }
    } else if (this.enemyChase) {
      const dx = this.px - this.ex, dy = this.py - this.ey;
      const d = Math.hypot(dx, dy);
      if (d > 1) this.moveEnemy((dx / d) * t.enemy.speed * dt, (dy / d) * t.enemy.speed * dt);
    }

    // ---- contact damage (AABB overlap)
    const reach = (t.player.size + t.enemy.size) / 2;
    const overlap = Math.abs(this.px - this.ex) < reach && Math.abs(this.py - this.ey) < reach;
    if (overlap && !this.isInvulnerable() && this.hp > 0) {
      this.hp = Math.max(0, this.hp - t.enemy.contactDamage);
      this.hitInvulnLeft = t.hit.invulnMs;
      this.stunLeft = t.hit.stunMs;
      if (this.dodgeT >= 0) { this.dodgeT = -1; this.cooldownLeft = t.dodge.cooldownMs; } // hit in recovery cancels the roll
      const n = this.awayFromPlayer();          // player -> enemy
      this.vx = -n.x * t.hit.knockbackSpeed; this.vy = -n.y * t.hit.knockbackSpeed;
      this.evx = n.x * t.enemy.knockbackSpeed; this.evy = n.y * t.enemy.knockbackSpeed;
      this.enemyBackoffLeft = t.enemy.backoffMs;
      this.state = 'hurt';
      if (this.hp <= 0) {
        this.die();
      } else {
        this.separateEnemy();
      }
    }

    this.render();
    this.publish(false);
  }

  private die(): void {
    this.dead = true;
    this.state = 'dead';
    this.dodgeT = -1;
    this.dodgeBuffer = 0;
    this.stunLeft = 0;
    this.vx = this.vy = 0;
    this.evx = this.evy = 0;
    this.enemyBackoffLeft = 0;
    this.separateEnemy();
  }

  private reloadTuning(): void {
    loadTuning()
      .then((nt) => { this.tuning = nt; this.enemyChase = nt.enemy.chase; this.rebuildHearts(); this.applySizes(); })
      .catch((e) => console.error(e));
  }

  private applyFriction(amount: number): void {
    const sp = Math.hypot(this.vx, this.vy);
    if (sp <= amount) { this.vx = this.vy = 0; return; }
    this.vx -= (this.vx / sp) * amount; this.vy -= (this.vy / sp) * amount;
  }

  private applySizes(): void {
    this.playerRect.setSize(this.tuning.player.size, this.tuning.player.size);
    this.enemyRect.setSize(this.tuning.enemy.size, this.tuning.enemy.size);
  }

  private render(): void {
    this.playerRect.setPosition(this.px, this.py);
    this.enemyRect.setPosition(this.ex, this.ey);
    const invuln = this.isInvulnerable();
    const flicker = this.hitInvulnLeft > 0 && Math.floor(this.hitInvulnLeft / 70) % 2 === 0;
    this.playerRect.setAlpha(this.dead ? 0.8 : this.inIFrameWindow() ? 0.45 : flicker ? 0.3 : 1);
    this.playerRect.setFillStyle(this.dead ? 0x1a1224 : this.state === 'dodge' ? 0x6ec1e4 : this.state === 'hurt' ? 0xff8a7a : 0xe8d9a8);
    this.playerRect.setAngle(this.dead ? 45 : 0);
    this.deathOverlay.setVisible(this.dead);
    this.debugText.setVisible(this.debugOn && !this.dead);
    void invuln;
    this.hearts.forEach((h, i) => h.setFillStyle(i < this.hp ? 0xd0463c : 0x3a2a2a));
    const cdFrac = this.cooldownLeft > 0 ? this.cooldownLeft / this.tuning.dodge.cooldownMs : 0;
    this.cdBar.setPosition(this.px, this.py - this.tuning.player.size / 2 - 8).setSize(24 * cdFrac, 3).setVisible(cdFrac > 0);

    if (this.debugOn) {
      const t = this.tuning;
      this.debugText.setText([
        `FPS ${this.game.loop.actualFps.toFixed(0)}  state ${this.state}  inv ${this.isInvulnerable() ? 'Y' : 'N'}`,
        `pos ${this.px.toFixed(0)},${this.py.toFixed(0)}  vel ${this.vx.toFixed(0)},${this.vy.toFixed(0)}  hp ${this.hp}/${t.player.maxHp}`,
        `dodge t=${this.dodgeT.toFixed(0)}ms cd=${this.cooldownLeft.toFixed(0)}ms`,
        `[player] speed ${t.player.maxSpeed} accel ${t.player.accel} fric ${t.player.friction}`,
        `[dodge] dist ${t.dodge.distance} dur ${t.dodge.durationMs} iframe ${t.dodge.iFrameStartMs}-${t.dodge.iFrameEndMs} cd ${t.dodge.cooldownMs} buf ${t.dodge.inputBufferMs}`,
        `[hit] inv ${t.hit.invulnMs} kb ${t.hit.knockbackSpeed} stun ${t.hit.stunMs}`,
        `[enemy] chase ${this.enemyChase} speed ${t.enemy.speed} dmg ${t.enemy.contactDamage}`,
        `R = reload tuning.json  (dead: ENTER/SPACE restart)`,
      ]);
    }
  }

  private publish(ready: boolean): void {
    window.__GAME_STATE__ = {
      ready: ready || (window.__GAME_STATE__?.ready ?? false),
      frame: this.frameCount,
      fps: this.game.loop.actualFps,
      time: performance.now(),
      player: {
        x: this.px, y: this.py, vx: this.vx, vy: this.vy, hp: this.hp, maxHp: this.tuning.player.maxHp,
        state: this.state, invulnerable: this.isInvulnerable(), dead: this.dead, stunLeftMs: this.stunLeft, facing: { ...this.facing },
      },
      dodge: { elapsedMs: this.dodgeT, cooldownLeftMs: this.cooldownLeft, inIFrameWindow: this.inIFrameWindow() },
      enemy: { x: this.ex, y: this.ey, chase: this.enemyChase, backoffLeftMs: this.enemyBackoffLeft },
      ui: { heartsFilled: Math.max(0, this.hp), deathOverlayVisible: this.dead },
      room: { width: COLS * TILE, height: ROWS * TILE, tile: TILE },
      tuning: this.tuning,
    };
  }
}
