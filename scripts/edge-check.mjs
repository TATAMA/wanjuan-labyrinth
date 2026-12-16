// M2.10 automated "no light fringe" check for cut-out art (user rule: no white / cream / light edge on any sprite).
// Decodes each PNG in the browser (canvas, un-premultiplied), finds BORDER pixels (visible, touching a transparent pixel) and counts
// the light ones (luma > 170) and key-green ones. Same definition as art/tools/inkcut.py edge_stats().
export async function edgeCheck(page, base, files) {
  return page.evaluate(async ([base, files]) => {
    const out = [];
    for (const f of files) {
      const img = new Image();
      img.src = base + f;
      try { await img.decode(); } catch { out.push({ f, error: 'decode' }); continue; }
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
      const d = g.getImageData(0, 0, c.width, c.height).data, W = c.width, H = c.height;
      const A = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : d[(y * W + x) * 4 + 3]);
      let border = 0, light = 0, green = 0, magenta = 0, partialLight = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4, a = d[i + 3];
        if (a <= 8) continue;
        if (!(A(x - 1, y) <= 8 || A(x + 1, y) <= 8 || A(x, y - 1) <= 8 || A(x, y + 1) <= 8)) continue;
        border++;
        const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        if (lum > 170) { light++; if (a < 250) partialLight++; }
        if (d[i + 1] > d[i] + 40 && d[i + 1] > d[i + 2] + 40) green++;
        if (d[i] > d[i + 1] + 60 && d[i + 2] > d[i + 1] + 60) magenta++;   // M2.11: magenta-keyed sheets
      }
      out.push({ f, w: W, h: H, border, light, partialLight, green, magenta, lightFrac: border ? light / border : 0 });
    }
    return out;
  }, [base, files]);
}

/** Every PNG the manifest references (layers, sprites, frames, billboard files). */
export function manifestFiles(m) {
  const s = new Set();
  for (const e of Object.values(m.entities ?? {})) {
    for (const l of e.layers ?? []) s.add(l.file);
    for (const f of Object.values(e.poses ?? {})) s.add(f);
    if (e.sprite) s.add(e.sprite);
    for (const pr of Object.values(e.props ?? {})) s.add(pr.file);                       // M2.12 held-weapon props
    for (const st of Object.values(e.states ?? {})) for (const fr of st.frames ?? []) if (fr.includes('/')) s.add(fr);   // frames = pose keys (files are in `poses`)
  }
  return [...s];
}

/** M3(b): files of papercraft entities (manifest `paperBorder`). They carry an intentional, even off-white paper border (user
 * option a), so the no-light-fringe rule does not apply to them; scripts/paper-border-check.mjs checks them instead. */
export function paperFiles(m) {
  const s = new Set();
  for (const e of Object.values(m.entities ?? {})) {
    if (!e.paperBorder) continue;
    for (const l of e.layers ?? []) s.add(l.file);
    for (const f of Object.values(e.poses ?? {})) s.add(f);
    if (e.sprite) s.add(e.sprite);
  }
  return s;
}
