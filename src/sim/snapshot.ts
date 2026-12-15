/**
 * M2.10 renderer-facing entity state. A plain, Phaser-free snapshot of every actor, built from the simulation each frame.
 * Everything a view may need is here in world units, so a 2D sprite view, a 2.5D billboard view or a 3D model view can all be
 * driven from the same data. Views must treat it as read-only and must never feed anything back into the simulation.
 */
import type { StatusId } from '../tuning';
import type { GameSim } from './GameSim';

export type EntityKind = 'player' | 'enemy' | 'boss';

export interface EntityState {
  id: number;                 // 0 = player, Enemy.id otherwise
  kind: EntityKind;
  type: string;               // manifest key: 'player' or 'enemy:<type>'
  x: number; y: number; z: number;  // hitbox centre on the floor plane (y down) + height
  vx: number; vy: number;
  facing: number;             // radians, 0 = +x (east), PI/2 = +y (south / toward the camera in 2D)
  size: { w: number; h: number; d: number };  // hitbox (w along x, h along y on the floor, d = height for 3D; all = size today)
  hp: number; maxHp: number;
  state: string;              // player: idle/move/dodge/hurt/dead; enemy: move/wind/act/rec
  statuses: StatusId[];
  /** 0..1 progress of the visible attack swing, -1 when not attacking (player). */
  swing: number;
  aim: { x: number; y: number };
  f: {
    dead: boolean; dodging: boolean; iframe: boolean; hurtFlash: boolean; hurt: number; flicker: boolean; exhausted: boolean;
    stunned: boolean; dotFlash: boolean; spawning: boolean; flash: boolean; winding: boolean; recovering: boolean; acting: boolean; phase2: boolean;
    /** enemy wind-up crouch 0..1 (charger windupLeft or telegraph progress) */
    crouch: number;
  };
  /** enemy: the status colour it shows / can inflict (-1 none); player: unused */
  statusColor: number;
  /** player only (M2.12): the equipped weapon id ('quill', 'tome', ... or 'practice'), so a view can show the matching held item */
  held?: string;
}

/** Enemies + player, in a stable order (player first). */
export function entityStates(s: GameSim, enemyStatusColor: (e: GameSim['enemies'][number]) => number = () => -1): EntityState[] {
  const t = s.tuning, ps = t.player.size;
  const out: EntityState[] = [];
  const dodging = s.state === 'dodge';
  out.push({
    id: 0, kind: 'player', type: 'player', x: s.px, y: s.py, z: s.pz, vx: s.vx, vy: s.vy,
    facing: Math.atan2(dodging ? s.dodgeDir.y : s.aim.y, dodging ? s.dodgeDir.x : s.aim.x),
    size: { w: ps, h: ps, d: ps }, hp: s.hp, maxHp: s.maxHp(), state: s.state, statuses: s.pst.list.map((x) => x.id),
    swing: s.attackSwing > 0 ? 1 - s.attackSwing / s.attackSwingTotal : -1, aim: { ...s.aim },
    f: {
      dead: s.dead, dodging, iframe: s.inIFrameWindow(), hurtFlash: s.hitInvulnLeft > t.hit.invulnMs - 160,
      hurt: s.hitInvulnLeft > 0 ? Math.min(1, s.hitInvulnLeft / t.hit.invulnMs) : 0,
      flicker: s.hitInvulnLeft > 0 && Math.floor(s.hitInvulnLeft / 70) % 2 === 0, exhausted: s.exhausted,
      stunned: s.pst.has('stun'), dotFlash: s.dotFlash > 0, spawning: false, flash: false, winding: false, recovering: false, acting: false, phase2: false, crouch: 0,
    },
    statusColor: -1,
    held: s.weaponId,
  });
  for (const e of s.enemies) {
    const locked = e.st === 'wind' || e.st === 'act';
    let crouch = 0;
    if (e.windupLeft > 0) crouch = 1 - e.windupLeft / Math.max(1, e.def.windupMs ?? 300);
    else if (e.st === 'wind' && e.tele) crouch = e.tele.k;
    out.push({
      id: e.id, kind: e.def.behavior === 'guardian' ? 'boss' : 'enemy', type: `enemy:${e.type}`, x: e.x, y: e.y, z: e.z, vx: e.vx, vy: e.vy,
      facing: locked ? Math.atan2(e.dy, e.dx) : Math.atan2(s.py - e.y, s.px - e.x),
      size: { w: e.def.size, h: e.def.size, d: e.def.size }, hp: e.hp, maxHp: e.maxHp, state: e.st, statuses: e.fx.list.map((x) => x.id),
      swing: -1, aim: { x: e.dx, y: e.dy },
      f: {
        dead: false, dodging: false, iframe: false, hurtFlash: e.flashLeft > 0, hurt: 0, flicker: false, exhausted: false, stunned: e.fx.has('stun') || e.stunLeft > 0,
        dotFlash: false, spawning: e.spawnLeft > 0, flash: e.flashLeft > 0, winding: e.windupLeft > 0 || (e.st === 'wind' && Math.floor(e.stT / 90) % 2 === 0),
        recovering: e.st === 'rec', acting: e.st === 'act', phase2: e.phase2, crouch: Math.max(0, Math.min(1, crouch)),
      },
      statusColor: enemyStatusColor(e),
    });
  }
  return out;
}
