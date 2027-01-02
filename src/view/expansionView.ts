/**
 * M3 4.5 expansion drawing (view only, reads sim state): 借閱櫃台, room-event props, elite paper tags, paper armour bars,
 * 墨跡回流 / 濕墨 pools, 閉館時間 ink tide, 墨雨落頁 circles and the 夜讀 dimmed edges. Papercraft style, off-white paper borders.
 * Decoration never uses red: red stays reserved for attack telegraphs (the tide edge and landing circles ARE telegraphs).
 */
import type Phaser from 'phaser';
import type { GameSim } from '../sim/GameSim';
import { EVENT_NAME, ELITE_NAME } from '../sim/expansion';

type G = Phaser.GameObjects.Graphics;
const PAPER = 0xf3ead2, INK = 0x1d2a4a, WOOD = 0x8a6a45, WOOD_DK = 0x5a4028;

function paperRect(g: G, x: number, y: number, w: number, h: number, fill: number, r = 4): void {
  g.fillStyle(0x000000, 0.18).fillRoundedRect(x - w / 2 + 2, y - h / 2 + 4, w, h, r);
  g.fillStyle(PAPER, 1).fillRoundedRect(x - w / 2 - 3, y - h / 2 - 3, w + 6, h + 6, r + 2);
  g.fillStyle(fill, 1).fillRoundedRect(x - w / 2, y - h / 2, w, h, r);
}

/** 借閱櫃台: a small wooden lending desk with an open book and an ink bottle (top-left of the start room). */
export function drawCounter(g: G, x: number, y: number, unlocked: boolean, near: boolean): void {
  g.fillStyle(0x000000, 0.2).fillEllipse(x + 2, y + 20, 64, 16);
  // desk body with a paper edge
  g.fillStyle(PAPER, 1).fillRoundedRect(x - 32, y - 20, 64, 40, 5);
  g.fillStyle(WOOD, 1).fillRoundedRect(x - 29, y - 17, 58, 34, 4);
  g.fillStyle(WOOD_DK, 1).fillRect(x - 29, y + 8, 58, 9);
  g.lineStyle(1, WOOD_DK, 0.7).lineBetween(x - 10, y - 17, x - 10, y + 8).lineBetween(x + 10, y - 17, x + 10, y + 8);
  // open book on top
  g.fillStyle(PAPER, 1).fillRoundedRect(x - 20, y - 14, 19, 14, 2).fillRoundedRect(x - 1, y - 14, 19, 14, 2);
  g.lineStyle(1, 0x9a8a70, 1).lineBetween(x - 16, y - 10, x - 5, y - 10).lineBetween(x - 16, y - 6, x - 6, y - 6).lineBetween(x + 4, y - 10, x + 15, y - 10).lineBetween(x + 5, y - 6, x + 14, y - 6);
  // ink bottle (deep indigo, not red)
  g.fillStyle(PAPER, 1).fillRoundedRect(x + 14, y - 24, 12, 14, 3);
  g.fillStyle(INK, 1).fillRoundedRect(x + 16, y - 22, 8, 10, 2);
  g.fillStyle(0x3a2a1a, 1).fillRect(x + 17, y - 27, 6, 4);
  if (!unlocked) {   // locked: a small brass padlock on the desk front
    g.fillStyle(0xd8b45a, 1).fillRoundedRect(x - 5, y + 1, 10, 8, 2);
    g.lineStyle(2, 0xd8b45a, 1).strokeCircle(x, y + 1, 4);
  }
  if (near) g.lineStyle(2, 0x7fffd4, 0.9).strokeRoundedRect(x - 36, y - 30, 72, 54, 8);
}

/** Room-event props. */
export function drawEventProp(g: G, kind: keyof typeof EVENT_NAME, x: number, y: number, used: boolean, near: boolean, t: number): void {
  const dim = used ? 0.55 : 1;
  g.fillStyle(0x000000, 0.18).fillEllipse(x + 2, y + 18, 56, 14);
  if (kind === 'shop') {           // 貓的閱覽桌: reading table with cards and a little cat-ear sign
    paperRect(g, x, y, 52, 30, 0x9a7650);
    g.fillStyle(PAPER, dim).fillRoundedRect(x - 20, y - 10, 14, 18, 2).fillRoundedRect(x - 3, y - 10, 14, 18, 2);
    g.fillStyle(0x4aa3ff, dim).fillRect(x - 17, y - 7, 8, 3); g.fillStyle(0xf4b400, dim).fillRect(x, y - 7, 8, 3);
    g.fillStyle(PAPER, 1).fillTriangle(x + 12, y - 14, x + 16, y - 24, x + 20, y - 14).fillTriangle(x + 20, y - 14, x + 24, y - 24, x + 28, y - 14);
    g.fillStyle(0xe8c9a0, 1).fillCircle(x + 20, y - 12, 8);
    g.fillStyle(INK, 1).fillCircle(x + 17, y - 13, 1.3).fillCircle(x + 23, y - 13, 1.3);
  } else if (kind === 'exchange') { // 失物招領櫃: cabinet with small drawers
    paperRect(g, x, y - 4, 40, 44, 0x6f7f8f, 3);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 2; c++) {
      g.fillStyle(0x8fa0b0, dim).fillRect(x - 16 + c * 17, y - 22 + r * 13, 15, 11);
      g.fillStyle(0xd8b45a, dim).fillRect(x - 10 + c * 17, y - 18 + r * 13, 4, 2);
    }
  } else if (kind === 'sealed') {   // 封印書櫃: bookshelf tied with a pale ribbon and a wax-free paper seal
    paperRect(g, x, y - 4, 42, 46, 0x5a4632, 3);
    const cols = [0x6a8a64, 0xc8b078, 0x4a6a8a, 0xa88a5a, 0x7a8a9a];
    for (let r = 0; r < 2; r++) for (let c = 0; c < 5; c++) g.fillStyle(cols[(c + r) % 5], dim).fillRect(x - 17 + c * 7, y - 22 + r * 19, 5, 16);
    g.lineStyle(3, 0xe8dcc0, dim).lineBetween(x - 21, y - 4, x + 21, y - 4);
    g.fillStyle(0xe8dcc0, dim).fillCircle(x, y - 4, 6);
    g.lineStyle(1.5, 0x6b5a3a, dim).strokeCircle(x, y - 4, 4);
  } else if (kind === 'rain') {     // 落頁之雨: a stack of loose pages with a few drifting pages
    paperRect(g, x, y + 4, 40, 18, 0xd8ccb0, 3);
    g.fillStyle(PAPER, dim).fillRect(x - 16, y - 2, 32, 3);
    for (let i = 0; i < 3; i++) {
      const ph = (t / 1400 + i * 0.33) % 1;
      g.fillStyle(PAPER, dim * (1 - ph) * 0.9).fillRect(x - 18 + i * 14 + Math.sin(ph * 6 + i) * 4, y - 8 - ph * 26, 8, 10);
    }
  } else {                         // 書蟲巢: a paper nest mound with little bookworms
    g.fillStyle(PAPER, 1).fillEllipse(x, y + 2, 58, 34);
    g.fillStyle(0xb8a888, dim).fillEllipse(x, y + 2, 52, 28);
    g.fillStyle(0x3a3028, dim).fillEllipse(x, y + 4, 20, 10);
    for (let i = 0; i < 3; i++) { g.fillStyle(0xd8d0a8, dim).fillEllipse(x - 18 + i * 18, y - 6 + (i % 2) * 12, 12, 5); g.fillStyle(INK, dim).fillCircle(x - 14 + i * 18, y - 6 + (i % 2) * 12, 1.2); }
  }
  if (near && !used) g.lineStyle(2, 0x7fffd4, 0.9).strokeRoundedRect(x - 34, y - 34, 68, 60, 8);
}

/** Elite paper tag + thick-paper border, paper-armour bar, all drawn around enemies (no red). */
export function drawEnemyMarks(g: G, sim: GameSim, night: boolean): void {
  for (const e of sim.enemies) {
    const s = e.def.size;
    if (night && e.spawnLeft <= 0) {   // 夜讀: enemies keep a bright outline
      g.lineStyle(3, 0xfff8e0, 0.95).strokeCircle(e.x, e.y, s / 2 + 6);
    }
    if (e.elite) {
      const thick = e.elite === 'thick';
      g.lineStyle(thick ? 5 : 3, PAPER, 0.95).strokeCircle(e.x, e.y, s / 2 + 4);
      if (!thick) g.lineStyle(1.5, 0x4a6aa0, 0.9).strokeCircle(e.x, e.y, s / 2 + 8);   // 濕墨: blue ink ring
      // paper tag above-left
      const tx = e.x - s / 2 - 12, ty = e.y - s / 2 - 8;
      g.fillStyle(PAPER, 1).fillRoundedRect(tx - 11, ty - 7, 22, 14, 3);
      g.lineStyle(1.5, thick ? 0x8a6a45 : 0x4a6aa0, 1).strokeRoundedRect(tx - 11, ty - 7, 22, 14, 3);
    }
    if ((e.shieldHits ?? 0) > 0) {
      // 2027-01-03: shielded regular enemy - a teal / brass papercraft shield badge at the upper right, with one brass pip per hit left
      const bx = e.x + s / 2 + 9, by = e.y - s / 2 - 12, w = 9, K = 1.45;
      const shield = (dx: number, dy: number, k0: number): number[] => { const k = k0 * K; return [bx - w * k + dx, by - 9 * k + dy, bx + w * k + dx, by - 9 * k + dy, bx + w * k + dx, by + 1 * k + dy, bx + dx, by + 10 * k + dy, bx - w * k + dx, by + 1 * k + dy]; };
      const poly = (pts: number[]) => { g.beginPath(); g.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]); g.closePath(); g.fillPath(); };
      g.fillStyle(0x18100a, 0.22); poly(shield(2.5, 3, 1.22));            // soft paper shadow
      g.fillStyle(0xf4efe2, 1); poly(shield(0, 0, 1.22));                 // cream cut-paper border
      g.fillStyle(0x3f8c8a, 1); poly(shield(0, 0, 1));                    // teal paper face
      g.fillStyle(0x62b8b2, 1); g.fillTriangle(bx - w * K + 2, by - 7.5 * K, bx - 0.5, by - 7.5 * K, bx - w * K + 2, by + 0.5);   // fold highlight
      g.lineStyle(2, 0xd8b468, 1).lineBetween(bx, by - 6 * K, bx, by + 6 * K);  // brass crease
      const n = e.shieldMax ?? 3, left = e.shieldHits ?? 0;
      for (let i = 0; i < n; i++) { g.fillStyle(i < left ? 0xe8d08c : 0x6b6258, 1); g.fillCircle(bx + (i - (n - 1) / 2) * 6.5, by + 19, 2.3); }
    }
    if (e.paperArmor && e.paperArmor > 0) {
      const w = 64, f = Math.max(0, e.paperArmor / (e.paperArmorMax ?? 1));
      const y = e.y - s / 2 - 22;
      g.fillStyle(PAPER, 1).fillRoundedRect(e.x - w / 2 - 2, y - 2, w + 4, 8, 2);
      g.fillStyle(0x3a3248, 1).fillRect(e.x - w / 2, y, w, 4);
      g.fillStyle(0xd8c89a, 1).fillRect(e.x - w / 2, y, w * f, 4);
      g.lineStyle(3, PAPER, 0.8).strokeCircle(e.x, e.y, s / 2 + 9);
    }
  }
}

export function eliteLabel(e: { elite?: 'thick' | 'wet' }): string { return e.elite ? ELITE_NAME[e.elite] : ''; }

/** Ink pools left by fallen enemies: pale warning circle first (0.6 s), then blue ink. */
export function drawInkPools(g: G, sim: GameSim, night: boolean): void {
  for (const p of sim.inkPools) {
    if (p.warn > 0) {
      const k = 1 - p.warn / 600;
      g.fillStyle(0xdfe8ff, 0.18 + 0.12 * k).fillCircle(p.x, p.y, p.r);
      g.lineStyle(night ? 4 : 3, 0xf4f0ff, 0.95).strokeCircle(p.x, p.y, p.r);
      g.lineStyle(2, 0x8aa0d8, 0.8).strokeCircle(p.x, p.y, p.r * (0.3 + 0.7 * k));
    } else {
      const a = Math.min(1, p.left / 800);
      g.fillStyle(PAPER, 0.7 * a).fillEllipse(p.x, p.y, p.r * 2 + 6, p.r * 1.5 + 6);
      g.fillStyle(0x22305a, 0.82 * a).fillEllipse(p.x, p.y, p.r * 2, p.r * 1.5);
      g.lineStyle(1.5, 0x6a80c0, 0.6 * a).strokeEllipse(p.x, p.y, p.r * 1.2, p.r * 0.8);
    }
  }
}

/** 閉館時間: warning band (telegraph, red + white edge) then the ink tide creeping in from the room edges. */
export function drawTide(g: G, sim: GameSim, tile: number, cols: number, rows: number): void {
  const td = sim.tide;
  if (td.phase === 'off') return;
  const x0 = tile, y0 = tile, w = (cols - 2) * tile, h = (rows - 2) * tile;
  if (td.phase === 'warn') {
    const k = 0.5 + 0.5 * Math.sin(td.t / 120);
    g.lineStyle(6, 0xff4a3d, 0.45 + 0.4 * k).strokeRect(x0 + 3, y0 + 3, w - 6, h - 6);
    g.lineStyle(2, 0xffffff, 0.9).strokeRect(x0 + 8, y0 + 8, w - 16, h - 16);
    return;
  }
  const d = td.depth;
  if (d <= 0) return;
  g.fillStyle(0x1a2448, 0.72);
  g.fillRect(x0, y0, w, d); g.fillRect(x0, y0 + h - d, w, d); g.fillRect(x0, y0 + d, d, h - 2 * d); g.fillRect(x0 + w - d, y0 + d, d, h - 2 * d);
  g.lineStyle(3, 0xffffff, 0.75);
  g.strokeRect(x0 + d, y0 + d, w - 2 * d, h - 2 * d);
  g.lineStyle(2, 0xff4a3d, 0.8).strokeRect(x0 + d + 2, y0 + d + 2, w - 2 * d - 4, h - 2 * d - 4);
}

/** 館長的新章 墨雨落頁: all locked landing circles while the boss winds up. */
export function drawRain(g: G, sim: GameSim, night: boolean): void {
  for (const e of sim.enemies) {
    if (!e.rain || e.st !== 'wind' || !e.tele) continue;
    const k = Math.min(1, e.tele.k);
    for (const c of e.rain) {
      g.fillStyle(0xff3a2a, 0.12 + 0.28 * k).fillCircle(c.x, c.y, 52 * (0.35 + 0.65 * k));
      g.lineStyle(3, 0xff4a3d, 0.6 + 0.4 * k).strokeCircle(c.x, c.y, 52);
      g.lineStyle(night ? 3 : 1.5, 0xffffff, 0.9).strokeCircle(c.x, c.y, 55);
    }
  }
}

/** 夜讀: dimmed outer edges only (centre stays clear), no full-screen filter. */
export function drawNight(g: G, w: number, h: number): void {
  const steps = 9, band = 110;
  for (let i = 0; i < steps; i++) {
    const o = (i * band) / steps, t = band / steps + 1;
    const a = 0.62 * (1 - i / steps) ** 1.4;
    g.fillStyle(0x05030a, a);
    g.fillRect(o, o, w - 2 * o, t); g.fillRect(o, h - o - t, w - 2 * o, t);
    g.fillRect(o, o, t, h - 2 * o); g.fillRect(w - o - t, o, t, h - 2 * o);
  }
}

/** 2026-12-25: warm parchment summon rings where a defeated exit-room add is about to return (never red: red = attack warning). */
export function drawBossSummons(g: G, sim: GameSim): void {
  for (const q of sim.bossAddPending) {
    const k = 1 - Math.max(0, q.left) / Math.max(1, q.total);
    g.fillStyle(0xf1e3c4, 0.16 + 0.16 * k).fillCircle(q.x, q.y, 26);
    g.lineStyle(3, 0xf4ecd0, 0.95).strokeCircle(q.x, q.y, 26);
    g.lineStyle(2, 0xb08a4a, 0.85).strokeCircle(q.x, q.y, 26 * (0.25 + 0.75 * k));
    // small ink strokes curling inward
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + k * 1.2, rr = 26 + 8 * (1 - k);
      g.lineStyle(2, 0x3a2e4a, 0.55).lineBetween(q.x + Math.cos(a) * rr, q.y + Math.sin(a) * rr, q.x + Math.cos(a + 0.35) * rr, q.y + Math.sin(a + 0.35) * rr);
    }
  }
}
