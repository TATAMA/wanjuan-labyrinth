// Renderer-agnostic cutout-rig pose maths (no Phaser). A 2D, billboard or 3D view applies the result to its layers:
// every layer rotates about its manifest pivot and is offset in display px relative to the feet anchor.
import type { HeroTuning } from '../tuning';
import type { HeroPose } from '../hero';

export interface RigPose { bodyDy: number; headDy: number; headDeg: number; weaponDeg: number; rootAngle: number }

export function easeOut(x: number): number { const c = Math.max(0, Math.min(1, x)); return 1 - (1 - c) * (1 - c); }

/** Hero puppet pose (M2.9 motion, unchanged): breathing / walk hop, lagging head, weapon swing, dodge tilt, death fall. */
export function heroRigPose(c: HeroTuning, p: HeroPose): RigPose {
  const t = p.nowMs / 1000;
  const walk = p.moving && !p.dead ? Math.max(0.35, p.speedFrac) : 0;
  const ph = t * c.walkHz * Math.PI * 2;
  // body: hop with each step (feet stay planted on the idle pose), tiny sway
  const bodyDy = -Math.abs(Math.sin(ph)) * c.bobPx * walk - p.hurt * 1.2;
  // head: follows with a lag (opposite phase) and a little lean delay -> reads as a separate piece
  const headDy = -Math.sin(ph - 0.9) * c.bobPx * 0.6 * walk + p.hurt * 1.6;
  const headDeg = -p.leanDeg * 0.6 + Math.sin(ph - 0.9) * 1.5 * walk - p.hurt * 6 * p.flip;
  // weapon arm: idle sway, walk swing, tilt toward the aim, and the attack swing (wind back -> sweep -> settle)
  let weaponDeg = Math.sin(t * 1.9) * 1.5 + Math.sin(ph) * c.walkSwingDeg * walk + p.aimY * 12;
  if (p.swing >= 0 && !p.dead) {
    const s = p.swing;
    const back = s < 0.22 ? -c.swingBackDeg * easeOut(s / 0.22) : 0;
    const fwd = s < 0.22 ? 0 : (s < 0.7 ? (c.swingFwdDeg + c.swingBackDeg) * easeOut((s - 0.22) / 0.48) - c.swingBackDeg : c.swingFwdDeg * (1 - easeOut((s - 0.7) / 0.3)));
    weaponDeg += back + fwd;
  }
  if (p.dodging) weaponDeg = -25;
  const dodgeTilt = p.dodging ? 16 * p.dodgeDirX : 0;
  const rootAngle = p.dead ? 82 * p.flip : p.leanDeg + dodgeTilt;
  return { bodyDy, headDy, headDeg, weaponDeg, rootAngle };
}
