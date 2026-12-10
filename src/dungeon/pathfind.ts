/**
 * Flow field on the tile grid: BFS distances from the player's tile over walkable tiles,
 * 8-directional without corner cutting. Enemies walk to the neighbour tile with the lowest distance.
 */
export const UNREACHABLE = 1e9;

const N8 = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
] as const;

export class FlowField {
  dist: Float64Array;
  constructor(public cols: number, public rows: number) {
    this.dist = new Float64Array(cols * rows).fill(UNREACHABLE);
  }

  private canStep(solid: (c: number, r: number) => boolean, c: number, r: number, dc: number, dr: number): boolean {
    const nc = c + dc, nr = r + dr;
    if (nc < 0 || nr < 0 || nc >= this.cols || nr >= this.rows || solid(nc, nr)) return false;
    if (dc !== 0 && dr !== 0 && (solid(c + dc, r) || solid(c, r + dr))) return false; // no corner cutting
    return true;
  }

  build(solid: (c: number, r: number) => boolean, tc: number, tr: number): void {
    this.dist.fill(UNREACHABLE);
    if (tc < 0 || tr < 0 || tc >= this.cols || tr >= this.rows) return;
    // Dijkstra-lite: orthogonal = 1, diagonal = 1.414; grid is tiny so a sorted-insert queue is fine.
    const q: Array<[number, number, number]> = [[0, tc, tr]];
    this.dist[tr * this.cols + tc] = 0;
    while (q.length) {
      const [d, c, r] = q.shift()!;
      if (d > this.dist[r * this.cols + c]) continue;
      for (const [dc, dr] of N8) {
        if (!this.canStep(solid, c, r, dc, dr)) continue;
        const nd = d + (dc !== 0 && dr !== 0 ? Math.SQRT2 : 1);
        const i = (r + dr) * this.cols + (c + dc);
        if (nd < this.dist[i]) {
          this.dist[i] = nd;
          let k = q.length;
          while (k > 0 && q[k - 1][0] > nd) k--;
          q.splice(k, 0, [nd, c + dc, r + dr]);
        }
      }
    }
  }

  at(c: number, r: number): number {
    if (c < 0 || r < 0 || c >= this.cols || r >= this.rows) return UNREACHABLE;
    return this.dist[r * this.cols + c];
  }

  /** Best neighbouring tile to step to from (c, r), or null if already at the target / unreachable. */
  next(solid: (c: number, r: number) => boolean, c: number, r: number): { c: number; r: number } | null {
    let best: { c: number; r: number } | null = null;
    let bestD = this.at(c, r);
    for (const [dc, dr] of N8) {
      if (!this.canStep(solid, c, r, dc, dr)) continue;
      const d = this.at(c + dc, r + dr);
      if (d < bestD) { bestD = d; best = { c: c + dc, r: r + dr }; }
    }
    return best;
  }
}
