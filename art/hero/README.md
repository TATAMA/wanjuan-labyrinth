# Hero art

## M3(b): paper cat (shipped)

* `cat-master.jpg`: one GenerateImage master (origami ginger tabby cat on flat green).
* `build_cat.py` turns it into the same four rig layers the game already animates (body, head, weapon, hand). It uses the same canvas, a feet anchor, displayH 42 and a 20 px hitbox. Steps:
  1. Mirror the master so the cat faces right, then key out the background.
  2. Strip the generator's uneven sticker edge.
  3. Redraw ONE even 6 px (texture) warm off-white paper border (`art/tools/paperborder.py`, colour `PAPER`).
  4. Downscale with BOX, premultiplied, so there is no ringing and no stray faint pixels.
  5. Draw the quill as folded indigo paper.
* Check: `node scripts/paper-border-check.mjs` measures the border: contour colour, outer fringe, Euclidean width and evenness.
* Rebuild: `python3 art/hero/build_cat.py && python3 art/tools/build_manifest.py`.

# Hero art (M2.9)

Source of the player sprite. Generated with the free image tool (no paid API); everything else is local Python (Pillow + numpy).

| file | what |
| --- | --- |
| `hero-v3-raw.jpg` | **shipped** — simplified icon-style Book Keeper on flat chroma green (2nd generation) |
| `hero-v2-raw.jpg` | first pass, more detail (satchel + scrolls + open book); kept for reference, builds with `HERO=v2` |
| `chroma_key.py` | colour-key the flat background -> RGBA PNG (border flood fill, soft edge, green despill) |
| `build_hero.py` | cut into 3 layers (body / head / weapon arm), add a thicker ink outline, defringe the outer edge (`art/tools/inkcut.py`: colour un-mix toward the ink, erode semi-transparent edge pixels; no light halo since M2.10), premultiplied downscale, write `public/art/hero/*.png` + `hero.json` (pivots) |

Rebuild: `python3 art/hero/chroma_key.py art/hero/hero-v3-raw.jpg art/hero/hero-v3-keyed.png && python3 art/hero/build_hero.py`
(`HERO=v2`, `TEX_H`, `RING` env vars tweak it; `*-keyed.png` and the preview are git-ignored build products).

## Prompts

**v2 (reference: `wanjuan-art-samples/hero-book-keeper.jpg`)** — "Simplified bold game sprite of the same Book Keeper hero as the reference image (small scribe in a deep indigo-blue hooded robe, brown leather satchel with scrolls at the hip, brown boots, one hand holding a big white feather quill pen with a vermilion-red tip like a sword). Redraw it as a chunky simplified icon-style character for a tiny 48 pixel game sprite: very thick uniform dark black ink outline, few large flat shapes, only 2 to 3 flat tone fills per area ..., NO cross-hatching, NO fine texture, NO tiny details ... Three-quarter top-down view, body facing right, the right arm stretched out forward holding the quill sword pointing up-right, clearly separated from the body ... Background is one perfectly flat solid pure chroma green (#00FF00) with nothing else."

**v3 (reference: v2 output)** — "Even simpler version of the same Book Keeper hero for a tiny 48 pixel game sprite, keep the same character and flat vector style but drastically reduce detail: round hooded head with a dark empty face void, wide bell-shaped deep indigo robe in only two flat blues, one tan trim stripe down the front, a single plain brown satchel (no scrolls, no buckles, no straps), ONE small cream book rectangle at the belt, two stubby brown boots, right arm stretched forward with a round brown glove holding a big cream feather quill sword with a bold vermilion red tip pointing up-right. Very thick uniform black ink outline (about 3 times thicker than the reference), only large flat shapes, no texture, no highlights, no fine lines, no cross-hatching. Chunky chibi proportions ... Background is one perfectly flat solid pure chroma green (#00FF00)."

Layer cuts (source px, 1024 canvas): weapon = glove + quill below the wrist line `(645,600)-(760,490)` plus the feather above y=520; head = everything above the hood's lower outline; each moving layer reaches 16 px into its neighbour so seams never open.

## Readability notes (honest, from the M2.9 shots in `/workspace/wanjuan-labyrinth-shots-m29/`)

- **42-48 px tall (shipped 42): reads clearly.** One unmistakable shape - round indigo hood with a black face void plus a cream feather with a red tip - in a room where every enemy is a flat square. Easy to find at a glance on floors 1 and 3.
- **32 px: still recognisable as "the hooded one with the red feather", but the face void, book and satchel mush together and the quill arm becomes a blob.** Usable minimum, not recommended.
- **64 px: too big** - taller than the 42 px Curator and three times the 20 px hitbox, which would make hits feel unfair.
- The black ink outline alone disappears on the dark purple floor. M2.9 used a thin parchment-cream halo for that; M2.10 removed it (no light fringe on any cut-out) and the game draws a soft dark contact shadow (manifest `shadow`) under the feet instead. `build_hero.py` prints edge stats (light / green partial-alpha border pixels, both 0) and `scripts/edge-check.mjs` re-checks the shipped PNGs.
- The sprite is wider than the hitbox (44 x 42 px art vs 20 x 20 px box): projectiles can visually clip the cape/feather without hurting. That is the generous direction; F3 shows the true box.
- Limits: one side view mirrored left/right (no separate up/down art); the sprite always holds the quill whatever weapon is equipped; the head layer only bobs/leans ~1 px, so it is felt more than seen at this size.
