import Phaser from 'phaser';
import { loadTuning } from '../tuning';

export class BootScene extends Phaser.Scene {
  constructor() {
    super('Boot');
  }

  create(): void {
    loadTuning()
      .then((tuning) => this.scene.start('Game', { tuning }))
      .catch((err) => {
        console.error(err);
        this.add.text(20, 20, 'tuning.json failed to load', { color: '#ff6666' });
      });
  }
}
