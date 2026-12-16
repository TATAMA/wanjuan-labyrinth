# 萬卷迷城 architecture (M2.10): simulation / presentation split

Goal: the game rules know nothing about how they are drawn, so the 2D Phaser look of today can later be replaced by a
2.5D (billboard sprites in a 3D scene) or full 3D renderer **without touching gameplay**, and tests / bots / balance sims can
run the rules with no renderer at all.

```
                 input (keys / mouse / bot)                     public/art/manifest.json
                           |                                              |
                           v                                              v
  +--------------------- src/sim (no Phaser) -------------------+   +----------- src/view ------------+
  | GameSim       all rules, world units, fixed 60 Hz step()    |   | types.ts      EntityView /      |
  | defs.ts       records: Enemy, Bolt, FloorTrap, Puddle ...   |   |               Renderer contract |
  | snapshot.ts   EntityState[] for views (x,y,z,facing,hitbox, |-->| EntityViews   one view per id,  |
  |               hp, state, statuses, flags)                   |   |               reconciled/frame  |
  | events.ts     EventBus: hit/attack/dodge/death/status...,   |-->| manifest.ts   art / layers /    |
  |               fx (spark, ring, shake, sound), ui (banner,   |   |               pivots / palette  |
  |               roomChanged, choiceOpened ...)                |   | NullRenderer  draws nothing     |
  | scenario.ts   deterministic test route + fingerprint        |   | phaser2d/     Renderer2D,       |
  | headless.ts   Node entry (no DOM)                           |   |               PlayerView2D (hero|
  +-------------------------------------------------------------+   |               puppet), Enemy-   |
                           ^                                         |               View2D, bolts     |
                           |  sim.step(dt) / sim.simulate()          +---------------------------------+
  +-- src/scenes/GameScene.ts (Phaser host) ------------------------------------------------+
  | reads keys -> sim.keyDir, calls sim.step(), then presents: entity views (via a Renderer   |
  | picked by tuning.render.mode / ?render=), room backdrop, traps, pickups, weapon FX,       |
  | damage numbers, HUD, panels; turns bus events into pixels/sound; publishes the test state |
  +-------------------------------------------------------------------------------------------+
```

## The layers

| Layer | Files | Allowed to | Never |
|---|---|---|---|
| **Simulation** | `src/sim/*`, plus the pure helpers it uses (`tuning.ts`, `status.ts`, `cards.ts`, `items.ts`, `feel.ts` types, `dungeon/*`) | change game state; emit events | import Phaser, draw, read the clock, read presentation state |
| **Snapshot** | `src/sim/snapshot.ts` | build a read-only `EntityState` per actor every frame | mutate the sim |
| **Events** | `src/sim/events.ts` | carry one-off moments from the sim to listeners, synchronously, in order | be required for correctness (the sim works with no listener) |
| **View** | `src/view/*` | create / update / destroy visuals per entity from `EntityState` + manifest; react to events | write into the sim |
| **Host** | `src/scenes/GameScene.ts` | own the Phaser game, input, HUD/panels and the 2D world backdrop; drive the sim | contain game rules |

Rules that keep it honest (enforced by `scripts/playtest-m210.mjs`):

* `src/sim/*` has no `phaser` import and no `Phaser.` reference (static scan).
* The sim is bundled and **run in Node** (no Phaser, no DOM) and in a **bare Chromium page** (no Phaser, no canvas).
* The same scenario (`src/sim/scenario.ts`) through the real game with the **2D renderer**, with the **null renderer**
  (`?render=null`) and in the bare page gives **byte-identical** state fingerprints. (Node vs Chromium are compared on
  rooms played/cleared only: the two V8 builds' `Math.sin/cos/atan2/exp` differ by 1 ulp, which a chaotic 60 Hz sim
  amplifies - measured, see the test.)
* Combat randomness (crit / status-proc rolls) uses the sim's own seeded RNG (`GameSim.rand`, reseeded from run seed +
  floor). Before M2.10 it used `Math.random`, which Phaser also consumes (one UUID per `Text` object), so showing a damage
  number could change the next crit. `?simrng=legacy` / `tuning.render.simRng: "legacy"` restores the old dice, and with it
  the refactor is byte-identical to M2.9 (`scripts/sim-equivalence.mjs`, `balance-sim.mjs --det=1 --simrng=legacy`).

## Entity state (what any renderer gets)

`EntityState` (`src/sim/snapshot.ts`), per actor, per frame, world units (32 px = 1 tile, y down on the floor plane):

* `id`, `kind` (player / enemy / boss), `type` (manifest key `player`, `enemy:<type>`)
* `x, y` hitbox centre on the floor, **`z` height** (0 today; `Enemy.z`, `GameSim.pz`), `vx, vy`
* **`facing`** radians (0 = +x / east, PI/2 = +y / toward the 2D camera) - aim or roll direction for the player, locked
  attack direction or toward the player for enemies
* `size {w,h,d}` the unchanged hitbox (d = height for 3D)
* `hp, maxHp, state, statuses[]`, `swing` (attack progress 0..1), `aim`
* flags `f`: dead, dodging, iframe, hurtFlash, hurt (0..1), flicker, exhausted, stunned, dotFlash, spawning, flash,
  winding, recovering, acting, phase2, crouch (wind-up 0..1); `statusColor`

## Events (what any renderer can react to)

Entity: `hit {id, amount, style, squash}`, `attack {angle, weapon}`, `dodge {dx, dy}`, `death`, `statusChanged`, `squash`,
`feelTick {dtMs}` (mid-step tick for springs). FX: `floatText`, `spark`, `burst`, `ring`, `slash`, `fan`, `shake`, `sound`.
UI: `banner`, `roomChanged`, `minimapChanged`, `heartsChanged`, `cardsChanged`, `bagChanged`, `choiceOpened/Closed`,
`panelsClosed`, `runReset`, `entitiesCleared`, `victory`.

## Asset manifest

`public/art/manifest.json` (generated by `art/tools/build_manifest.py`; type in `src/view/manifest.ts`). One entry per entity
type: `art` key, `render` (`puppet` cutout layers / `sprite` / `placeholder`), `texture`, `anchor` (feet / ground contact,
the shared baseline, texture px), `displayH` (world px), `layers[] {name, file, pivot}`, `shadow`, `placeholder` colours,
`palette` (state tints), `states` (per action: layer motion today, `frames/fps/loop` reserved for frame clips) and the
reserved **`billboard {file, pivot, worldH}`** and **`model3d {file, scale, yaw0}`** fields. The 2D view reads art data only
from here (enemy placeholder colours included).

## Render modes

`tuning.render.mode` (`"2d"` default) or `?render=2d|null`.

* `2d` - `Renderer2D` (Phaser): `PlayerView2D` (M2.9 cutout hero over the 20x20 hitbox, contact shadow, tints),
  `EnemyView2D` (M2.11 ink sprite on the shared feet anchor with per-state code motion and boss pose swap, or the placeholder
  square when `render.art` is false), `ProjectileLayer2D` (pooled bolts), `SpritePool` (trap tiles and pickups redrawn per frame).
  Card faces, item icons and trap tiles are manifest entries `card:<id>`, `item:<id>`, `trap:<kind>`; trap entries carry
  `billboard.decal = true` (a 3D renderer lays them on the floor instead of facing the camera).
* `null` - `NullRenderer`: views exist (bookkeeping, event counts) but draw nothing; the host skips world drawing.
* `billboard` / `3d` - reserved names; **not implemented** (no three.js or other 3D dependency was added).

## What a 2.5D (billboard) renderer needs to implement

A 3D scene (e.g. three.js, later) with an orthographic or low-angle perspective camera looking at the floor plane.

1. **Coordinates**: world `(x, y, z)` -> scene `(X = x, Y = z, Z = y)` (floor = XZ plane, up = Y), 1 unit = 1 px or 1/32 tile.
2. **Renderer** implementing `Renderer.createView(state)` and returning an `EntityView` per actor:
   * `update(state, dt, ctx)`: place a camera-facing quad at `(x, z, y)`, bottom-centre at the manifest `anchor`, height
     `displayH` (or `billboard.worldH`); mirror the quad when `cos(facing) < 0`; pick the texture / cutout layers from the
     manifest (`billboard.file` if present, else the 2D layers); apply the `palette` tint for the flags; draw the contact
     shadow as a ground decal of `shadow.w x shadow.h`; sort by camera depth instead of Phaser depth.
   * `tick(state, dt)`: advance squash springs (reuse `src/feel.ts` `Squash`).
   * `playEvent(e)`: hit flash / squash, attack swing, dodge tilt, death, status VFX.
   * The cutout pose maths is already renderer-agnostic (`src/view/rig.ts` `heroRigPose`, no Phaser); reuse it to drive
     quad offsets / rotations around the pivots (each layer = one quad, same pivots).
3. **World view** (today in GameScene, must be re-implemented): room tiles from `sim.grid` / `sim.template` (walls as
   boxes or tall billboards), doors (`sim.roomDoors()`, `sim.doorRect()`), floor traps (`sim.floorTraps` phases),
   pickups (`sim.drops`, `sim.itemDrops`, `sim.groundWeapons`, `sim.pedestalsHere()`), weapon FX data (`sim.puddles`,
   `sim.lobs`, `sim.booms`, `sim.whirlBooks()`, telegraphs `enemy.tele`), and the FX events (`ring`, `slash`, `fan`,
   `spark`, `burst`, `shake`).
4. **Overlay**: damage numbers, intent tags, boss bar, HUD and panels can stay a 2D layer (Phaser or DOM) drawn on top,
   projecting world points with the 3D camera.
5. Register the mode in `GameScene.create()` (where `Renderer2D` / `NullRenderer` are chosen) and add `billboard` art
   paths to the manifest.

Nothing in `src/sim` changes; `playtest-m210` keeps proving outcomes are identical.

## What a full 3D renderer needs on top of that

* `model3d` entries in the manifest (glTF path, scale, `yaw0` model forward offset); rotate models by `facing`, lift by `z`.
* Map `state` / flags to animation clips (idle, walk by speed, wind-up from `f.crouch` / `f.winding`, act, recover, hurt
  from `hit`, death) - the manifest `states` table is the place to name them.
* Hitboxes stay `size {w,h,d}` boxes on the floor plane: art may be bigger (as the hero already is) but collisions don't
  change unless `GameSim` changes.
* Telegraph geometry (lines / circles in `enemy.tele`) becomes ground decals; projectiles become meshes / billboards at
  `z = d/2`.

## M2.12: clips, death ghosts, held items

* **Clips.** A manifest entity's `states.<state>` may carry `frames` (pose keys; all on one canvas with one feet anchor), `fps`,
  `loop`, `ticks` (60 Hz length), `eventsAt {tell, hit}`, `holdMs` and `presentationOnly`. `EnemyView2D` picks the clip from the
  snapshot (`state`, tell flags, `hit`) and from a presentation-side motion estimate (position delta; `vx/vy` is knockback only).
  A 3D renderer maps the same names to skeletal clips.
* **Death ghosts.** The sim removes a dead enemy at once and emits a `death` event. `EntityViews` remembers the id, and when the
  entity disappears it creates a *ghost view* (presentation clock, `dead1..N` frames: ink dissolve, or page tear for guardian / boss).
  Ghosts are destroyed when finished or on `entitiesCleared` (room change). They never feed back into the sim: no input lock, same
  combat timings and outcomes (`scripts/sim-equivalence.mjs` is identical with art on / off, hero off, render null).
* **Held item.** `EntityState.held` = equipped weapon id. The hero view shows `hero-prop-<weapon>` on a procedural hand layer
  (manifest `props`); weapons without a prop (quill, practice) use the original glove + feather layer.

## M3: tilted 3/4 view (rendering only)

The room is still the same 25x15 sim grid; collision, room templates and layouts are untouched (sim-equivalence fingerprint
`53b8ede8d9909f10` is identical before and after). Only the view changed:

- **Interior obstacles** (`WALL` cells not on the room frame) are no longer drawn as tiles. `drawSmoothRoom` paints only a soft
  rounded contact shadow on each cell; the obstacle itself is a papercraft set piece (`floor:N` entity, poses from
  `public/art/floors/`) chosen by `setPieceSlots`. Its **footprint** (bottom edge, x-range) sits on its own wall cells and the art
  may rise up to `PIECE_RISE` (40 px) above them, so tall furniture reads as having height.
- **Outer walls** are one continuous papercraft bookshelf: the top wall is a single shelf face (book widths ignore tile seams, a
  crown moulding, small props and backdrop pieces on the top row); the side and bottom walls are a thin continuous rim. The old
  per-tile bright rim loop is gone, so nothing reads as a square box.
- **Depth / y-sort:** floor (-1..0), top-wall pieces (1), traps (1.9..2), pickups (3), fx (4), enemies (5), hero (6), tall
  interior pieces (5.5). Because the tall pieces are drawn over characters, `GameScene.fadeTallArt()` fades a piece to alpha 0.3
  (eased) whenever the cat, an enemy (inflated by its telegraph length/radius), a bolt, or a pool / warning / active trap
  overlaps its bounds. Characters and telegraphs therefore never disappear behind art.
- `state().decor` exposes `tall`, `tallDepth`, `tallFade` and `piecesOnWallsOnly` (footprint check) for the playtests.

**Upgrade path.** A 2.5D renderer replaces the set-piece images with billboards whose ground anchor is the same footprint
(bottom-centre of the wall rectangle) and sorts by that anchor's y; a 3D renderer extrudes each interior wall rectangle to a box
collider-free mesh at the same cells and uses camera-occlusion fading instead of `fadeTallArt`. Neither needs sim changes.

## Running the sim headless

```js
import { createSim, simApi } from './src/sim/headless';   // bundle with vite (see scripts/playtest-m210.mjs)
const sim = createSim(tuningJson, { seed: 7, weapon: 'quill' });
const api = simApi(sim);
api.setFloor(1); api.god(true); api.bot(true);
api.gotoRoom(sim.layout.rooms.find((r) => r.type === 'combat').id);
api.simulate(60000, 'cleared');
```

## Known limits

* The room backdrop, traps, pickups, weapon FX, damage numbers, intents and HUD are drawn by `GameScene` directly from sim
  state (read-only) rather than through `EntityView`s; a 3D renderer re-implements them (list above).
* Damage-number styling hints (`popNext`, `popColor`, `popTag`) still live on the sim as event metadata.
### Sim-equivalence and the `steps` counter (M2.12 note)

`sim-equivalence.mjs` records `fp.steps` = the cumulative `simSteps` counter. Runs of the **same** build can differ by exactly one
step for a whole weapon/seed run: the offset appears in the run's first recorded room and then stays constant for every later room.
It is a leftover fixed step taken by the real-time loop before the harness parks `requestAnimationFrame`, not a gameplay difference.
Measured: the M2.11 build (58d03c9) run against itself twice (`eq-m211-a` / `eq-m211-b`) already differs this way (24 of 336 rooms,
|diff| = 1, constant offset per run). M2.12 vs the M2.11 baseline shows the same pattern (art on 48, `art=off` 48, `hero=off` 24,
`render=null` 96 rooms). With `steps` ignored, all four M2.12 runs are byte-identical to the M2.11 baseline, and the deterministic
balance-sim tables are identical too.
