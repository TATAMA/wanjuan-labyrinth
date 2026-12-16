import Phaser from 'phaser';
import { BootScene } from './scenes/BootScene';
import { GameScene } from './scenes/GameScene';
import { CANVAS_H, RES } from './view/res';

new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  // M3 true high-res: the canvas is 2x (1600x960); GameScene zooms its camera 2x so every game coordinate stays 800x480
  width: 800 * RES,
  height: CANVAS_H * RES,   // room 480 + bottom HUD margin strip
  backgroundColor: '#14101c',
  // M3 (user 2026-12-16 20:07): not pixel-style any more: smooth papercraft look (linear filtering, antialiasing, no pixel snapping)
  pixelArt: false,
  antialias: true,
  roundPixels: false,
  disableContextMenu: true,
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: [BootScene, GameScene],
});
