export interface Tuning {
  player: { size: number; maxHp: number; maxSpeed: number; accel: number; friction: number };
  dodge: { distance: number; durationMs: number; iFrameStartMs: number; iFrameEndMs: number; cooldownMs: number; inputBufferMs: number };
  hit: { invulnMs: number; knockbackSpeed: number; stunMs: number };
  enemy: { size: number; chase: boolean; speed: number; contactDamage: number; knockbackSpeed: number; backoffMs: number; separationPx: number };
}

export async function loadTuning(): Promise<Tuning> {
  const url = `${import.meta.env.BASE_URL}tuning.json?t=${Date.now()}`;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`tuning.json load failed: ${res.status}`);
  return (await res.json()) as Tuning;
}
