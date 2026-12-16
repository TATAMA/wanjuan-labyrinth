import Phaser from 'phaser';
import { BootScene } from './scenes/BootScene';
import { GameScene } from './scenes/GameScene';

new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: 800,
  height: 480,
  backgroundColor: '#14101c',
  // M3 (user 2026-12-16 20:07): not pixel-style any more: smooth papercraft look (linear filtering, antialiasing, no pixel snapping)
  pixelArt: false,
  antialias: true,
  roundPixels: false,
  disableContextMenu: true,
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: [BootScene, GameScene],
});
