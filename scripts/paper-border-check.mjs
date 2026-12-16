// M3(b) paper-border uniformity check (user picked option a: ONE clean, even-width, warm off-white paper border on papercraft art).
// For every manifest entity with `paperBorder` it composites the listed layers (or each pose frame) in the browser and measures:
//  - contourPaper: share of outer contour pixels that are the paper colour (must be ~all: no dark / coloured / key fringe outside)
//  - fringeBad:    semi-transparent pixels whose (un-premultiplied) colour is NOT paper (dirty / half-transparent fringe), must be ~0
//  - width:        Euclidean distance from each contour pixel to the nearest non-paper (art) pixel; median ~ widthPx and
//                  within ±1.5 px of the median for >= 85% of the contour (convex corners / thin tips make up the rest)
// Usage: import { paperBorderCheck } from './paper-border-check.mjs'; or `node scripts/paper-border-check.mjs` (builds + previews dist).
export async function paperBorderCheck(page, base, manifest) {
  const groups = [];
  for (const [key, e] of Object.entries(manifest.entities ?? {})) {
    const pb = e.paperBorder; if (!pb) continue;
    if (pb.composite && e.layers) groups.push({ key, files: pb.composite.map((n) => e.layers.find((l) => l.name === n)?.file).filter(Boolean), pb });
    else for (const f of [...new Set(Object.entries(e.poses ?? {}).filter(([n]) => !n.startsWith('dead') && !n.startsWith('tex-')).map(([, f]) => f))]) groups.push({ key: `${key}:${f.split('/').pop()}`, files: [f], pb });
  }
  return page.evaluate(async ([base, groups]) => {
    const load = async (f) => { const im = new Image(); im.src = base + f; await im.decode(); return im; };
    const out = [];
    for (const g of groups) {
      let ims;
      try { ims = await Promise.all(g.files.map(load)); } catch { out.push({ key: g.key, error: 'decode' }); continue; }
      const W = Math.max(...ims.map((i) => i.width)), H = Math.max(...ims.map((i) => i.height));
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const x = c.getContext('2d', { willReadFrequently: true });
      for (const im of ims) x.drawImage(im, 0, 0);
      const d = x.getImageData(0, 0, W, H).data;
      const [pr, pg, pbb] = g.pb.color;
      const A = (i, j) => (i < 0 || j < 0 || i >= W || j >= H ? 0 : d[(j * W + i) * 4 + 3]);
      const isPaper = (k, tol) => Math.abs(d[k] - pr) <= tol && Math.abs(d[k + 1] - pg) <= tol && Math.abs(d[k + 2] - pbb) <= tol;
      const core = [], contour = [];
      let semi = 0, fringeBad = 0, contourPaper = 0;
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const k = (j * W + i) * 4, a = d[k + 3];
        if (a > 8 && a < 250) {
          // only the OUTER edge counts (a transparent pixel within 2 px); interior layer seams are not a fringe
          let outer = false;
          for (let v = -2; v <= 2 && !outer; v++) for (let u = -2; u <= 2; u++) if (A(i + u, j + v) <= 8) { outer = true; break; }
          if (outer) { semi++; if (!isPaper(k, 26)) fringeBad++; }
        }
        if (a <= 127) continue;
        if (!isPaper(k, 14)) core.push([i, j]);
        if (A(i - 1, j) <= 127 || A(i + 1, j) <= 127 || A(i, j - 1) <= 127 || A(i, j + 1) <= 127) { contour.push([i, j]); if (isPaper(k, 14)) contourPaper++; }
      }
      // Euclidean distance contour -> nearest core pixel (grid buckets keep it fast)
      const B = 8, grid = new Map();
      for (const [i, j] of core) { const key = `${(i / B) | 0},${(j / B) | 0}`; (grid.get(key) ?? grid.set(key, []).get(key)).push([i, j]); }
      const ws = [];
      for (const [i, j] of contour) {
        let best = 1e9;
        const bi = (i / B) | 0, bj = (j / B) | 0;
        for (let r = 0; r <= 3 && best > r * B; r++) for (let u = bi - r; u <= bi + r; u++) for (let v = bj - r; v <= bj + r; v++) {
          if (Math.max(Math.abs(u - bi), Math.abs(v - bj)) !== r) continue;
          for (const [p, q] of grid.get(`${u},${v}`) ?? []) { const dd = Math.hypot(p - i, q - j); if (dd < best) best = dd; }
        }
        if (best < 1e8) ws.push(best);
      }
      ws.sort((a, b) => a - b);
      const med = ws.length ? ws[ws.length >> 1] : 0;
      const within = ws.length ? ws.filter((w) => Math.abs(w - med) <= 1.5).length / ws.length : 0;
      out.push({ key: g.key, w: W, h: H, contour: contour.length, contourPaper: contour.length ? contourPaper / contour.length : 0, semi, fringeBad,
        widthMedian: +med.toFixed(2), within15: +within.toFixed(3), target: g.pb.widthPx });
    }
    return out;
  }, [base, groups]);
}

/** pass/fail rule shared by the playtests */
export const paperOk = (r) => !r.error && r.contourPaper >= 0.97 && r.fringeBad <= Math.max(2, r.semi * 0.02) && Math.abs(r.widthMedian - r.target) <= 1.5 && r.within15 >= 0.85;

if (import.meta.url === `file://${process.argv[1]}`) {
  const { chromium } = await import('playwright');
  const { preview } = await import('vite');
  const { readFileSync } = await import('node:fs');
  const server = await preview({ preview: { port: 4251, open: false } });
  const base = server.resolvedUrls.local[0];
  const browser = await chromium.launch();
  const page = await browser.newPage(); await page.goto(base);
  const res = await paperBorderCheck(page, base, JSON.parse(readFileSync('public/art/manifest.json', 'utf8')));
  for (const r of res) console.log(`${paperOk(r) ? 'PASS' : 'FAIL'}  ${r.key}`, JSON.stringify(r));
  await browser.close(); server.httpServer.close();
  process.exit(res.length && res.every(paperOk) ? 0 : 1);
}
