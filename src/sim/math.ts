/** M2.10: the few Phaser.Math helpers the simulation used, re-implemented so the sim has no Phaser dependency (same formulas). */
export const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));
export const degToRad = (d: number): number => d * (Math.PI / 180);
export const radToDeg = (r: number): number => r * (180 / Math.PI);
export const linear = (a: number, b: number, t: number): number => (b - a) * t + a;
/** Wrap an angle to [-PI, PI) exactly like Phaser.Math.Angle.Wrap. */
export const wrapAngle = (a: number): number => { const min = -Math.PI, range = Math.PI * 2; return min + ((((a - min) % range) + range) % range); };
/** '#rrggbb' -> 0xrrggbb (Phaser.Display.Color.HexStringToColor(...).color for the 6-digit form used in tuning.json). */
export const hexColor = (s: string): number => {
  let h = s.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return parseInt(h.slice(0, 6), 16);
};
