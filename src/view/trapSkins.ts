/** M3 themed trap skins (view only). Drawn on a Graphics layer BELOW the trap telegraphs, so the red warn flash / red ring /
 *  red lane always sit on top and read exactly as before. Skins use no red (red is reserved for telegraphs). */
import Phaser from 'phaser';

export function drawTrapSkin(g: Phaser.GameObjects.Graphics, skin: string, x: number, y: number, phase: string, now: number): void {
  const x0 = x - 16, y0 = y - 16;
  const idle = phase === 'idle' || phase === 'rest';
  switch (skin) {
    case 'shallow-ink':   // floor 1: a thin, harmless puddle with a paper-boat ripple
      g.lineStyle(1, 0xc8d8ff, 0.35).strokeEllipse(x, y, 22, 16);
      g.fillStyle(0xf0e6d0, 0.85).fillTriangle(x - 5, y + 1, x + 5, y + 1, x, y - 4).fillRect(x - 6, y + 1, 12, 2);
      break;
    case 'press': {       // floor 2: printing press stamper, iron frame + raised type block
      g.lineStyle(2, 0x5a6478, 1).strokeRect(x0 + 1, y0 + 1, 30, 30);
      g.fillStyle(0x5a6478, 1).fillRect(x0 + 1, y0 + 1, 4, 4).fillRect(x0 + 27, y0 + 1, 4, 4).fillRect(x0 + 1, y0 + 27, 4, 4).fillRect(x0 + 27, y0 + 27, 4, 4);
      if (idle) { g.fillStyle(0x2a3048, 0.9).fillRect(x - 7, y0 - 3, 14, 5); g.lineStyle(1, 0xc8b88a, 0.8).lineBetween(x - 5, y0 - 1, x + 5, y0 - 1); }
      break;
    }
    case 'spilled-ink':   // floor 2: a tipped ink bottle at the puddle's rim
      g.fillStyle(0x1a2448, 1).fillRoundedRect(x + 8, y - 13, 9, 7, 2); g.fillStyle(0xe8dcc0, 1).fillRect(x + 10, y - 12, 4, 3);
      break;
    case 'shredder':      // floor 3: shredder grille with paper strips
      g.fillStyle(0x3a4a3a, 1).fillRoundedRect(x - 13, y - 13, 26, 26, 4);
      for (let i = 0; i < 5; i++) g.fillStyle(0x141c14, 1).fillRect(x - 10 + i * 4.5, y - 9, 2, 18);
      if (idle) for (let i = 0; i < 3; i++) g.fillStyle(0xe8dcc0, 0.8).fillRect(x - 8 + i * 7, y + 8 + Math.sin(now / 300 + i) * 1.5, 2, 6);
      break;
    case 'paper-arrow':   // floor 3: a folded paper arrow printed on the plate
      g.fillStyle(0xe8dcc0, 0.85).fillTriangle(x + 9, y, x - 2, y - 7, x - 2, y + 7).fillRect(x - 10, y - 2, 9, 4);
      g.lineStyle(1, 0x8a7a5a, 0.8).lineBetween(x - 2, y, x + 9, y);
      break;
    case 'wax-seal':      // floor 4: gold-brown wax seal floor stamp
      g.fillStyle(0x8a5a2a, 1).fillCircle(x, y, 13); g.lineStyle(2, 0xe8b860, 0.9).strokeCircle(x, y, 10);
      g.fillStyle(0xe8b860, 0.9).fillTriangle(x - 5, y + 4, x + 5, y + 4, x, y - 6);
      break;
    case 'candle-jet': {  // floor 4: a ring of paper candles around the jet; their wicks glow (not red)
      for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2, cx = x + Math.cos(a) * 15, cy = y + Math.sin(a) * 15; g.fillStyle(0xf0e0c0, 1).fillRect(cx - 2, cy - 4, 4, 7); g.fillStyle(0xffd080, 0.6 + 0.3 * Math.sin(now / 80 + i)).fillCircle(cx, cy - 5, 1.5); }
      break;
    }
    case 'gilt-blade':    // floor 5: gilded frame + gold slots
      g.lineStyle(2, 0xe8cc80, 1).strokeRect(x0 + 1, y0 + 1, 30, 30);
      g.lineStyle(1, 0xa88a40, 1).strokeRect(x0 + 4, y0 + 4, 24, 24);
      break;
    case 'star-ink':      // floor 5: star-chart ring around the pool
      g.lineStyle(1, 0xe8cc80, 0.6).strokeCircle(x, y, 18);
      for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + 0.4; g.fillStyle(0xf0d080, 0.9).fillCircle(x + Math.cos(a) * 18, y + Math.sin(a) * 18, 1.6); }
      break;
    default: break;
  }
}
