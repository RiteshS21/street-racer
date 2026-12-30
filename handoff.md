# Handoff

*Generated: 2026-12-30 · Repository: `RiteshS21/street-racer` · Branch: `main` (single branch) · Live site: https://riteshs21.github.io/street-racer/*

---

## 1. The Goal

Improve **`street-racer`** (browser-based Three.js `0.188.0` street racing & Free roam game streamed from live OSM/Overture/Mapzen data) across performance, visuals, realism, controls, and character quality:

- Completed milestones: fast startup/externalized `assets/`, 100-iteration audit & fixes across physics/world/UI/people/audio/snatch flow, Free roam deboarding with jump-out exit & animated vehicle snatching, `Quality` selector (`Auto`, `Low`, `Medium`, `High`), GLB animated character loader & hybrid crowd LOD pool, CC0 `Mesh2Motion` animated characters, instanced street prop GLBs, `motorcycle.glb`/`truck.glb` optimization, seamless `Grass004` + optimized WebP PBR maps, and route picker `#plan` short-viewport fix.
- Standing preferences: always commit and deploy verified changes to the **single branch `main`**, keep static downloads small for GitHub Pages, and attribute any new third-party assets in `CREDITS.txt`.

---

## 2. Where we are now

- **Latest code `HEAD` (deployed live):** `eaabffb` (`Optimize car/sedan/bus GLBs and upgrade player.glb with MPFB2 (-379 KB net)`) — pushed to `origin/main` and deployed (`pages/builds/latest`: `status: "built"`, `error: null`, `commit: "eaabffb489ec9816afabc746c1644b42a3d0917a"`, `updated_at: "2026-12-30T14:09:06Z"`).
- **This commit:** Documentation-only refresh of `handoff.md` on `main`.
- **Working tree:** Clean apart from this `handoff.md` update.
- **Build & asset footprint:**
  - `index.html`: `1,136,573` bytes (~`1.1M`)
  - `rapier.js`: `4,348,927` bytes (~`4.1M`)
  - `assets/`: `5.1M` total (down from `5.5M`; `-388,216` bytes / `-379.1 KB` net in `eaabffb`)
  - `assets/car.glb`: `327K` (`334,856` B, down from `586,148` B / `572K`, `-42.9%`, 47,781 → 31,819 tris)
  - `assets/characters/`: `620K` (`player.glb` `142K` / `145,796` B CC0 MPFB2 6,436 tris single 512px WebP atlas, `npc_0.glb` `55K`, `npc_1.glb` `60K`, `npc_2.glb` `62K`, `npc_3.glb` `58K`, `police.glb` `54K`, shared 9-clip `animations.glb` `176K`)
  - `assets/props/`: `31K` (`bollard.glb` `9.9K`, `bench.glb` `6.9K`, `bus_stop.glb` `9.3K`, `barrier.glb` `4.5K`)
  - `assets/vehicles/`: `2.8M` (`sedan.glb` `236K` / `241,344` B down from `350,720` B / `-31.2%`, `bus.glb` `202K` / `206,600` B down from `319,732` B / `-35.4%`, `motorcycle.glb` `339K`, `truck.glb` `259K`)
  - Optimized ground WebPs: `asphalt-n.webp` `124K`, `paving.webp` `47K`, `paving-n.webp` `29K`, `grass.webp` `82K` (`Grass004`), `grass-n.webp` `69K` (`Grass004`) — `352K` combined (down from `1,814K`, `-81%`)
  - Docs: `ASSET_TOOLS.md` (`19,441` bytes), `CREDITS.txt` (`9,561` bytes)
- **No background tasks or pending code edits.**

---

## 3. Files it's working on

- `people.js` — rigged & animated `.glb` character loader (`CHARACTER_FILES`, `loadCharacter`, `loadCharacters`, `classifyClip`, `indexCharacterClips`, `normalizeCharacterScene`, `createCharacterInstance`, `makeCrowdGltfPool`) wired to `assets/characters/*.glb` with shared `animations.glb` bank and automatic procedural fallback.
- `main.js` — explicit `dt` updates for `avatar`, `ejectedNpc`, and `pedView`, background `loadCharacters()` call inside `makeGear()`, and `?debug` loader hooks (`game.loadCharacter`, `game.loadCharacters`).
- `world.js` — loads, warms up in `samples()`, and scatters `assets/props/{bollard,bench,bus_stop,barrier}.glb` along urban pavements outside the race course (transparent bus-stop glass with `depthWrite: false` and `shaded: true`).
- `models.js` — vehicle/rider GLB loader contract (`makeView`, `buildInstanced`, `FILES`, `RIDERS`), mesh naming (`body`/`glass`/`wheel_fl..rr` for `sports`; `main`/`glass`/`paint`/`wheel_<id>` + `scenes[0].extras.wheels` for fleet).
- `template.html` & `index.html` — start/pause menus (`Quality` selector: `#quality` / `#q-quality`), `#plan` route picker canvas fix (`width: min(94vw, max(200px, 100vh - 260px)); flex-shrink: 0`), bundled game output.
- `test.mjs` — `7` unit tests including binary 2-bone skinned `.glb` loader/normalization/clip/crowd-pool/fallback checks and `CHARACTER_FILES` disk checks.
- `CREDITS.txt` — third-party licenses including CC0 1.0 attributions for `MPFB2 / MakeHuman` (`player.glb`), `Mesh2Motion` (`police.glb`, `npc_*.glb`, `animations.glb`), and `ambientCG Grass004`.
- `ASSET_TOOLS.md` — evaluation of 16 external 3D/NPC/asset repos, `models.js` vehicle contract, `people.js` character contract, and completed asset milestones.
- `handoff.md` — this handoff document.

---

## 4. What changed

Recent commits on `main` (oldest → newest):

1. **`247e25a`** — *Add `ASSET_TOOLS.md` evaluating 16 external 3D/NPC/asset repositories*.
2. **`9fc8fdd`** — *Add `handoff.md` summarizing project state and next steps*.
3. **`9d18bf2`** — *Add optional GLB animated character loader and hybrid crowd LOD pool* (`people.js`, `main.js`, `test.mjs`, `index.html`, `ASSET_TOOLS.md`, `handoff.md`).
4. **`7516c21`** — *Add CC0 Mesh2Motion animated GLB characters and shared animation bank* (`assets/characters/*.glb`, `people.js`, `CREDITS.txt`, `test.mjs`, `index.html`).
5. **`21bf296`** — *Add lightweight instanced street prop GLBs (bollard, bench, bus stop, barrier)* (`assets/props/*.glb`, `world.js`, `index.html`).
6. **`5e92355`** — *Optimize `motorcycle.glb` and `truck.glb` (`-475 KB`, preserving `models.js` contract)*.
7. **`2bd7e14`** — *Upgrade grass to CC0 ambientCG `Grass004` and optimize PBR WebP maps (`-1.46 MB`)* (`assets/*.webp`, `CREDITS.txt`, `index.html`, `ASSET_TOOLS.md`, `handoff.md`).
8. **`8878186`** — *Fix route picker `#plan` collapsing to `0px` wide on short viewports* (`template.html`, `index.html`).
9. **`f20df8b`** — *Update `handoff.md` with completed asset milestones, test results, and deployment*.
10. **`eaabffb`** — *Optimize `car.glb`, `sedan.glb`, `bus.glb` and upgrade `player.glb` with CC0 MPFB2 (`-379 KB` net)* (`assets/car.glb`, `assets/vehicles/{sedan,bus}.glb`, `assets/characters/player.glb`, `CREDITS.txt`, `index.html`).
11. **This commit** — Update `handoff.md` to reflect `eaabffb` verification and live deployment.

*Note: A transient `"Prepare handoff file now."` message was rewound immediately before any edit or command ran; nothing needed reverting.*

---

## 5. What Failed (and Issues Caught & Resolved)

- **Caught & fixed — `#plan` route picker collapse (`8878186`):** `test-browser.mjs` failed at line 48 (`#begin` stayed disabled) because on `320×180` viewports `width: min(94vw, 100vh - 260px)` became negative and collapsed `#plan` to `0px × 200px`, snapping every tap to the same point. Fixed with `width: min(94vw, max(200px, 100vh - 260px)); flex-shrink: 0;` in `template.html` and rebuilt `index.html`.
- **Caught & fixed during asset creation (before committing):**
  - Initial `animations.glb` build dropped `.setNormalized(outAcc.getNormalized())` on `Int16` quaternion tracks, causing distorted limbs; fixed + dropped non-pelvis translation/scale tracks, verified visually in Chromium.
  - Initial `bus_stop.glb` badge overlapped its pole and `barrier.glb` hazard stripe sat behind its beveled concrete face; offset sign to `z = 0.525` and widened stripe to `0.29`, verified visually.
  - `ambientCG` `Asphalt033` (brownish/flat) and `PavingStones153` (rustic cobblestone) were visually rejected; kept the existing charcoal asphalt and interlocking sidewalk pavers re-encoded to crisp `512px` WebP. Only `Grass004` replaced the muddy original grass.
- **Caught & fixed during Blender + MPFB2 asset pass (`eaabffb`):**
  - Initial `car.glb` decimate (`glass: 0.45`, `spokes_*: 0.38`) produced a tiny A-pillar spike and jagged spokes; raised `glass` to `0.85` and kept `spokes_*` untouched, then compressed with `quantize (q14/n10)` + `meshopt --level high` (since Blender 5.3's native meshopt exported unquantized FLOAT32 attributes).
  - Initial `sedan.glb` decimate (`paint: 0.58`) left a slight shading crease above the rear wheel arch; raised `paint` to `0.76` with `delimit={'SHARP','SEAM','MATERIAL','UV','NORMAL'}` and verified smooth reflections across angles. Blender printed a non-fatal `Mesh main is not valid` warning during export; `validate()`, Three.js load, and browser tests showed zero issues.
  - First `player_mpfb.glb` export omitted the `Armature` because `hide_viewport = True` caused `use_selection=True` to skip it; kept both armature and mesh visible during export and verified `skins: 1`, `joints: 66`, `JOINTS_0`/`WEIGHTS_0`, and exact `animations.glb` bone match.
  - Blender's `bpy.ops.object.modifier_apply` rejected `MPFB_Body` until shape keys were baked/removed (`shape_key_remove(all=True, apply_mix=True)`), and `animations.glb` previews in Blender via `COPY_ROTATION` tilted in world space, so final deformation was verified side-by-side directly in Three.js `AnimationMixer` (Chrome).
- **Local macOS tooling notes:**
  - Connected via **`mcp-for-blender`** (`blender`, addon v2.12, protocol 23) to **Blender 5.3.0** with **MPFB2** (`bl_ext.blender_org.mpfb`) and all CC0 clothes/hair/skin packs enabled; the separate official Blender Lab MCP (`blender_blender`) timed out and was not running.
  - Material Maker is not installed locally and no new Material Maker `.webp` exports were dropped into `assets/`.
  - Playwright's cached Chromium `1243` binary is missing on this Mac, so `test-browser.mjs` ran via `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` with `--use-gl=angle --use-angle=swiftshader`.
- **Threads post completeness (partial):** Items **#17–#20** do not exist publicly in `@joyus22`'s post, and additional replies are gated behind Threads login.
- **Latest verified test & deploy status (on `eaabffb`):**
  - `npm run build` — passed (`index.html` rebuilt with updated `CREDITS.txt`).
  - `npm test` — **7/7 passed**.
  - `npm run test:browser` — **4/4 passed** (`no 3D graphics, or still loading`, `stalled download backup server`, `Monaco: 899 pieces, 20 with manhole covers`, `free roam, cones, night, lights, rain, police, gamepad and touch`).
  - Blender multi-angle checks (`car.glb`, assembled `sedan.glb`/`bus.glb`, `player.glb`) + side-by-side Three.js/Chrome `AnimationMixer` checks (`idle`, `walk`, `run`, `jump`, `cheer`, 0 console errors) — passed.
  - Live site `https://riteshs21.github.io/street-racer/` (`pages/builds/latest`: `status: "built"`, `commit: "eaabffb489ec9816afabc746c1644b42a3d0917a"`) and all 4 updated GLBs verified `HTTP/2 200` with exact byte-for-byte `content-length` (`car.glb: 334856`, `sedan.glb: 241344`, `bus.glb: 206600`, `player.glb: 145796`).

---

## 6. What comes next

1. **Optional Material Maker PBR textures:** Drop seamless 512px `<name>.webp` / `<name>-n.webp` / `<name>-m.webp` maps (facades, kerbs, concrete, asphalt, paving) into `assets/` and integrate them.
2. **Optional character & vehicle polish:** Upgrade `npc_0..3.glb` or `police.glb` with the same MPFB2 → `game_engine` weights → Mesh2Motion skeleton pipeline (`~90–145 KB` each, credit in `CREDITS.txt`), or audit `assets/vehicles/motorcycle.glb` (`339K`, 101 KB embedded textures).
3. **Optional `test-browser.mjs` ergonomics:** `test-browser.mjs` relies on Playwright's bundled Chromium `1243` (missing locally on this Mac) and a fixed 4 s wait; only touch if you want CI/system-Chrome ergonomics.
4. **Optional sky experiment:** Prototype `@takram/three-atmosphere` in an isolated test before altering `nature.js` or `cinema.js` (Beta/Alpha, ongoing WebGPU rewrite).
5. **If checking remaining Threads replies logged in:** Fold any repos from items #17–#20 or hidden replies into `ASSET_TOOLS.md`.
6. **Standing workflow for future changes:** Run `npm run build`, `npm test`, and relevant browser checks, update `CREDITS.txt` for any new third-party assets, and commit & push directly to `main`.
