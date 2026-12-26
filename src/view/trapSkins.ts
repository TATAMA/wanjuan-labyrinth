/** M3 themed trap skins (view only). Drawn on a Graphics layer BELOW the trap telegraphs, so the red warn flash / red ring /
 *  red lane always sit on top and read exactly as before. Skins use no red (red is reserved for telegraphs). */
import Phaser from 'phaser';

export function drawTrapSkin(g: Phaser.GameObjects.Graphics, skin: string, x: number, y: number, phase: string, now: number): void {
  const x0 = x - 16, y0 = y - 16;
  const idle = phase === 'idle' || phase === 'rest';
  // layered papercraft tile mount under every themed skin: soft lower-right shadow + off-white cut-paper rim.
  // Idle only for warn-capable traps? No: drawn always but faint, telegraphs (red) are drawn above this layer.
  if (skin && skin !== 'shallow-ink') {
    g.fillStyle(0x07040a, 0.26).fillRoundedRect(x0 + 1 + 2.5, y0 + 1 + 2, 30, 30, 4);
    g.lineStyle(2.2, 0xf4efe2, 0.95).strokeRoundedRect(x0 + 0.6, y0 + 0.6, 30.8, 30.8, 4);   // rim only: the trap art stays visible
    g.lineStyle(1, 0xdcc9a2, 0.9).lineBetween(x0 + 5, y0 + 31.4, x0 + 27, y0 + 31.4);
  }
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

/** Floor 1 shallow ink pool, 2x2 tiles (user 2026-12-17: each pool occupies 4 tiles). One continuous papercraft puddle over the
 *  whole block: a slightly lighter cut-paper rim, calm blue ink, soft ripple lines. Same blue family as every other pool (the
 *  pool's colour is its own tell; no red is used). Drawn on the trap layer, below characters. */
export function drawBigShallowPool(g: Phaser.GameObjects.Graphics, x0: number, y0: number, side: number, now: number): void {
  const cx = x0 + side / 2, cy = y0 + side / 2, w = side - 4, h = side - 6;
  g.fillStyle(0x07040a, 0.22).fillEllipse(cx + 3, cy + 3, w + 10, h + 10);       // soft lower-right shadow of the paper rim
  g.fillStyle(0xf4efe2, 0.9).fillEllipse(cx, cy + 0.5, w + 9, h + 9);            // outer off-white cut-paper rim
  g.fillStyle(0xe9dfc8, 0.85).fillEllipse(cx, cy + 1, w + 4, h + 4);            // inner cut-paper rim
  g.fillStyle(0x16286a, 0.62).fillEllipse(cx, cy, w, h);                         // shallow ink (lighter than deep pools)
  g.fillStyle(0x2a4498, 0.35).fillEllipse(cx - w * 0.08, cy - h * 0.1, w * 0.62, h * 0.5);
  g.lineStyle(2, 0x3a8cff, 0.8).strokeEllipse(cx, cy, w, h);
  const rip = (now / 1400) % 1;
  g.lineStyle(1, 0x9fc8ff, 0.45 * (1 - rip)).strokeEllipse(cx, cy, w * (0.2 + 0.7 * rip), h * (0.2 + 0.7 * rip));
  g.lineStyle(1, 0xcfe0ff, 0.35).beginPath();
  for (let i = 0; i <= 12; i++) { const x = cx - w * 0.28 + (w * 0.56 * i) / 12, y = cy + h * 0.18 + Math.sin(i * 0.9 + now / 400) * 1.5; if (i === 0) g.moveTo(x, y); else g.lineTo(x, y); }
  g.strokePath();
}

/** 2026-12-26 (user: 陷阱都做出4格大小): every floor trap is a 2x2 block. One crisp papercraft mount over the whole block
 *  (soft lower-right shadow, paper-thickness bevel, off-white cut-paper rim) with vector details drawn for the 2x2 size
 *  (never a stretched 1-tile sprite). Skins use no red; the red telegraphs are drawn above this layer. */
export function drawBigTrap(g: Phaser.GameObjects.Graphics, kind: string, skin: string, toxic: boolean, x0: number, y0: number, side: number, phase: string, now: number, dir: number): void {
  const idle = phase === 'idle' || phase === 'rest';
  const cx = x0 + side / 2, cy = y0 + side / 2;
  const ix = x0 + 6, iy = y0 + 6, iw = side - 12, ih = side - 13;   // inner face inside the rim
  // mount: shadow -> thickness (bottom / right edge) -> off-white rim -> inner face
  g.fillStyle(0x07040a, 0.26).fillRoundedRect(x0 + 3 + 3, y0 + 3 + 3.5, side - 6, side - 6, 7);
  g.fillStyle(0xcbb890, 1).fillRoundedRect(x0 + 3, y0 + 3, side - 6, side - 6, 7);
  g.fillStyle(0xf4efe2, 1).fillRoundedRect(x0 + 3, y0 + 2, side - 6, side - 7.5, 7);
  g.lineStyle(1, 0xffffff, 0.55).strokeRoundedRect(x0 + 3.8, y0 + 2.8, side - 7.6, side - 9, 6);
  if (kind === 'pool') {
    const w = side - 14, h = side - 18;
    const deep = toxic ? 0x1c4a1a : 0x16286a, mid = toxic ? 0x3f8a2a : 0x2a4498, edge = toxic ? 0x7ad33a : 0x3a8cff, ripC = toxic ? 0xc8ff9a : 0x9fc8ff;
    g.fillStyle(0xe9dfc8, 0.9).fillEllipse(cx, cy + 1, w + 6, h + 6);
    g.fillStyle(deep, 0.88).fillEllipse(cx, cy, w, h);
    g.fillStyle(mid, 0.35).fillEllipse(cx - w * 0.08, cy - h * 0.1, w * 0.62, h * 0.5);
    g.lineStyle(2, edge, 0.85).strokeEllipse(cx, cy, w, h);
    const rip = (now / 1100) % 1;
    g.lineStyle(1, ripC, 0.5 * (1 - rip)).strokeEllipse(cx, cy, w * (0.2 + 0.7 * rip), h * (0.2 + 0.7 * rip));
    if (skin === 'spilled-ink') {   // tipped ink bottle lying at the rim
      g.fillStyle(0x1a2448, 1).fillRoundedRect(x0 + side - 22, y0 + 7, 15, 10, 3); g.fillStyle(0xe8dcc0, 1).fillRect(x0 + side - 19, y0 + 9, 6, 5);
      g.fillStyle(0x2a3a78, 1).fillRect(x0 + side - 25, y0 + 10, 4, 4);
    } else if (skin === 'star-ink') {
      g.lineStyle(1, 0xe8cc80, 0.7).strokeEllipse(cx, cy, w + 2, h + 2);
      for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2 + 0.4; g.fillStyle(0xf0d080, 0.95).fillCircle(cx + Math.cos(a) * (w / 2 + 1), cy + Math.sin(a) * (h / 2 + 1), 1.8); }
    }
    return;
  }
  if (kind === 'blade') {
    const press = skin === 'press', wax = skin === 'wax-seal', gilt = skin === 'gilt-blade';
    g.fillStyle(press ? 0x2a3048 : wax ? 0x5a3a1e : 0x261c30, 1).fillRoundedRect(ix, iy, iw, ih, 4);
    if (press) { g.lineStyle(2.5, 0x5a6478, 1).strokeRoundedRect(ix, iy, iw, ih, 4); for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) g.fillStyle(0x8a94a8, 1).fillCircle(ix + 4 + a * (iw - 8), iy + 4 + b * (ih - 8), 2.2); }
    else if (gilt) { g.lineStyle(2.5, 0xe8cc80, 1).strokeRoundedRect(ix, iy, iw, ih, 4); g.lineStyle(1, 0xa88a40, 1).strokeRoundedRect(ix + 3, iy + 3, iw - 6, ih - 6, 3); }
    else if (wax) { g.lineStyle(2, 0x8a5a2a, 1).strokeRoundedRect(ix, iy, iw, ih, 4); }
    else g.lineStyle(1.5, 0x6a5a7a, 1).strokeRoundedRect(ix, iy, iw, ih, 4);
    // 4 x 4 grid of slots, one per tile quadrant group; blades rise through them in warn / active (drawn by the telegraph layer)
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      const sx = ix + 6 + (i * (iw - 12)) / 3, sy = iy + 7 + (j * (ih - 14)) / 3;
      if (wax) { g.fillStyle(0x8a5a2a, 1).fillCircle(sx, sy, 4.2); g.lineStyle(1, 0xe8b860, 0.9).strokeCircle(sx, sy, 3); }
      else { g.fillStyle(0x0c0814, 1).fillRoundedRect(sx - 4.5, sy - 1.5, 9, 3, 1.2); }
    }
    return;
  }
  if (kind === 'vent') {
    if (skin === 'candle-jet') {
      g.fillStyle(0x3a2a22, 1).fillRoundedRect(ix, iy, iw, ih, 5);
      g.fillStyle(0x14101c, 1).fillCircle(cx, cy, 11); g.lineStyle(2, 0x8a6a3a, 1).strokeCircle(cx, cy, 11);
      for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + Math.PI / 8, px = cx + Math.cos(a) * 20, py = cy + Math.sin(a) * 19; g.fillStyle(0xf0e0c0, 1).fillRoundedRect(px - 2.5, py - 5, 5, 9, 1.5); g.fillStyle(0xffd080, 0.6 + 0.3 * Math.sin(now / 80 + i)).fillCircle(px, py - 6.5, 2); }
    } else {   // shredder grille: paper strips
      g.fillStyle(0x3a4a3a, 1).fillRoundedRect(ix, iy, iw, ih, 5);
      g.lineStyle(1.5, 0x6a7a62, 1).strokeRoundedRect(ix, iy, iw, ih, 5);
      for (let i = 0; i < 8; i++) g.fillStyle(0x141c14, 1).fillRoundedRect(ix + 5 + i * ((iw - 12) / 7), iy + 7, 3, ih - 14, 1.2);
      if (idle) for (let i = 0; i < 4; i++) g.fillStyle(0xe8dcc0, 0.85).fillRect(ix + 8 + i * 11, iy + ih - 6 + Math.sin(now / 300 + i) * 1.5, 2.5, 8);
    }
    return;
  }
  if (kind === 'plate') {
    const lit = phase === 'warn' || phase === 'active';
    g.fillStyle(phase === 'rest' ? 0x3a3040 : lit ? 0xa8603a : 0x5a5060, 1).fillRoundedRect(ix + 3, iy + 3, iw - 6, ih - 6, 4);
    g.fillStyle(0xffffff, 0.12).fillRoundedRect(ix + 3, iy + 3, iw - 6, (ih - 6) / 2, 4);   // raised paper face
    g.lineStyle(2, lit ? 0xffd0a0 : 0xb89a5a, 1).strokeRoundedRect(ix + 3, iy + 3, iw - 6, ih - 6, 4);
    const col = lit ? 0xffd0a0 : 0xe8dcc0;
    g.fillStyle(col, 0.92).fillTriangle(cx + dir * 16, cy, cx - dir * 4, cy - 12, cx - dir * 4, cy + 12);
    g.fillRect(dir > 0 ? cx - 18 : cx + 4, cy - 3.5, 15, 7);
    g.lineStyle(1, 0x8a7a5a, 0.8).lineBetween(cx - dir * 16, cy, cx + dir * 12, cy);
  }
}
