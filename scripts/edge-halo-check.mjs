// M2.13 edge check for dark / coloured HALOS and partial-alpha dirt, which the light-pixel check (edge-check.mjs) cannot see.
// A halo pixel = an OUTER pixel (within 3 px of transparency) that is semi-transparent (alpha 8..235), not ink-dark (luma > 40),
// and has a darker ink-dark pixel 1.5-3.5 px INWARD (along the alpha gradient): i.e. a coloured / grey fringe lying OUTSIDE the
// ink outline. Own-colour edges that are the silhouette itself (a flame, a blue hood) have no dark line inside them and are not counted.
// Same definition as halo_stats() in art/tools/inkcut.py.
//   node scripts/edge-halo-check.mjs [--max=12]
import { chromium } from 'playwright';
import { preview } from 'vite';
import { readFileSync } from 'node:fs';
const opt = (k, d) => process.argv.find((x) => x.startsWith(`--${k}=`))?.split('=').slice(1).join('=') ?? d;
const MAX = Number(opt('max', 50));   // M2.12 rim halo scored ~300; current art peaks at 43 (antialiased own-colour details near an edge)
const man = JSON.parse(readFileSync('public/art/manifest.json', 'utf8'));
const files = new Set();
for (const e of Object.values(man.entities)) { for (const l of e.layers ?? []) files.add(l.file); for (const f of Object.values(e.poses ?? {})) files.add(f); for (const p of Object.values(e.props ?? {})) files.add(p.file); }
const server = await preview({ preview: { port: 4252, open: false } });
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(server.resolvedUrls.local[0]);
const res = await page.evaluate(async (files) => {
  const out = [];
  for (const f of files) {
    const img = new Image(); img.src = location.pathname.replace(/[^/]*$/, '') + f;
    try { await img.decode(); } catch { out.push({ f, error: 'decode' }); continue; }
    const P = 4, c = document.createElement('canvas'); c.width = img.width + 2 * P; c.height = img.height + 2 * P;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, P, P);
    const d = g.getImageData(0, 0, c.width, c.height).data, W = c.width, H = c.height;
    const A = (x, y) => d[(y * W + x) * 4 + 3];
    const L = (x, y) => { const i = (y * W + x) * 4; return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; };
    let halo = 0, skirt = 0;
    for (let y = 3; y < H - 3; y++) for (let x = 3; x < W - 3; x++) {
      const a = A(x, y); if (a <= 8) continue;
      if (a <= 90) skirt++;
      if (a >= 235 || L(x, y) > 0 === false || L(x, y) <= 40) continue;
      let near = false;
      for (let dy = -3; dy <= 3 && !near; dy++) for (let dx = -3; dx <= 3; dx++) if (dx * dx + dy * dy <= 9 && A(x + dx, y + dy) <= 8) { near = true; break; }
      if (!near) continue;
      let gx = 0, gy = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { gx += A(x + dx, y + dy) * dx; gy += A(x + dx, y + dy) * dy; }
      const n = Math.hypot(gx, gy); if (n < 1) continue;
      const ix = gx / n, iy = gy / n;
      for (const t of [1.5, 2.5, 3.5]) {
        const xx = Math.round(x + ix * t), yy = Math.round(y + iy * t);
        if (A(xx, yy) > 200 && L(xx, yy) < L(x, y) - 25 && L(xx, yy) < 45) { halo++; break; }
      }
    }
    out.push({ f, halo, skirt });
  }
  return out;
}, [...files]);
await browser.close(); await new Promise((r) => server.httpServer.close(r));
const bad = res.filter((r) => r.error || r.halo > MAX);
for (const r of res.filter((r) => r.halo > 0)) console.log(`${r.halo > MAX ? 'BAD ' : 'note'} ${r.f}  halo ${r.halo}  faint-skirt ${r.skirt}`);
console.log(`${res.length} PNGs; ${bad.length} with a coloured / dark halo outside the ink outline (limit ${MAX} px)`);
process.exit(bad.length ? 1 : 0);
