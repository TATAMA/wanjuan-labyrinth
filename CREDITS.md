# Credits

## Game DNA — design concepts (M2.8)

M2.8's "game feel" pass borrows **ideas** from [Game DNA](https://github.com/lucemia/game-dna) by lucemia
(MIT License, Copyright (c) 2026 David Chen), a catalogue of reusable game-design elements:

| Game DNA element | What we took (concept only) | Where it lives here |
| --- | --- | --- |
| Card-battle intents | Show each foe's next move before it acts — adapted to real time: a glyph tag + a readiness ring that fills as the attack cools down, red while winding up | `intentOf` / `drawIntents` in `src/scenes/GameScene.ts` |
| Boss telegraphs | Telegraph shapes last at least a minimum time and flash just before they land; a segmented boss bar with phase notches; crossing a notch shows a banner and pauses a beat before the faster phase | `teleMs`, `teleFlash`, `drawBossBar`, phase change in `guardianAi` |
| Draining HP bar | Fill drops at once, a pale loss segment holds, then drains; hits during the hold merge | `DrainBar` in `src/feel.ts` |
| Damage numbers | Bouncing per-hit numbers with styles (normal / big / DoT / player), merging rapid hits, slot offsets so numbers don't overlap | `popDamage` / `renderPops` |
| Squash & stretch | Area-preserving scale about the feet, anticipation crouch on wind-ups, hit squash, idle breathing; hitboxes untouched | `Squash` in `src/feel.ts` |

All code in this repository is our own Phaser 4 / TypeScript implementation written against these descriptions.
No Game DNA source code was copied, installed, or executed. Game DNA's MIT license text:

```
MIT License

Copyright (c) 2026 David Chen

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Art (M2.9)

The hero sprite (`public/art/hero/*`, sources in `art/hero/`) was generated with an image-generation tool from our own text prompts
(see `art/hero/README.md`), then keyed, cut into layers and outlined by our own scripts. No third-party artwork is included.

## Libraries

[Phaser](https://phaser.io/) (MIT), [Vite](https://vite.dev/) (MIT), [TypeScript](https://www.typescriptlang.org/) (Apache-2.0),
[Playwright](https://playwright.dev/) (Apache-2.0). UI font subset built from Noto Sans CJK (SIL OFL 1.1).

## M2.11 art & animation methods (read-only references)

The M2.11 ink art was generated with Grok Bot's free built-in image generator (style reference: our own hero, `art/hero`), then cut out,
outlined and packed by our own scripts (`art/tools/inkcut.py`, `art/enemies/build_enemies.py`, `art/icons/build_icons.py`).
The animation and asset-pipeline **methods** follow three references that were only read (GitHub API / raw files); none of
their code was copied, installed or run:

| Reference | Method adopted |
| --- | --- |
| [Agent Sprite Forge](https://github.com/0x0funky/agent-sprite-forge) (MIT, 0x0funky) | one approved master still per character; per-action poses on one shared canvas with one shared root anchor (never per-frame anchors); clip metadata with loop policy (cycle / hold / oneshot), ticks at 60 Hz and `tell` / `hit` events; enemy tells ≥ 28 ticks; premultiplied downscale; review over light and dark backgrounds; cut-out / hybrid motion as the alternative to frame-by-frame video |
| [awesome-gamedev-agent-skills](https://github.com/gamedev-skills/awesome-gamedev-agent-skills) (Apache-2.0), `create-game-assets` | lock the technical frame first; manifest records state / pivot / collision role / source; normalise deterministically; never trust generated grids (re-slice by connected components onto a fixed canvas with a bottom-centre anchor); pad edges against bleeding |
| [Game DNA](https://github.com/lucemia/game-dna) "Layered cutout characters" (MIT) | feet point at the hitbox bottom-centre, mirror about the feet, soft contact shadow under the feet, hit flash on the character's own layer, art may exceed the hitbox but collisions never change |

## M2.12 additions

Same methods and the same read-only references as M2.11, applied one step further: the ordinary enemies now have drawn frames
(idle2, move1/2, windup, attack, hurt) generated as **pose sheets from the approved master still** with the free built-in image
generator, re-sliced by connected components onto one canvas with one shared feet anchor (`art/enemies/build_enemies.py`); death
animations (ink dissolve, page tear) are our own procedural cut-outs (`art/enemies/build_death.py`); per-weapon prop layers and the
procedural hand are `art/hero/build_props.py` / `build_hero.py`. No paid image-to-video, no extra packages.
