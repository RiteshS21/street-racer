# Handoff

*Generated: 2026-12-30 · Repository: `RiteshS21/street-racer` · Branch: `main` (single branch) · Live site: https://riteshs21.github.io/street-racer/*

---

## 1. The Goal

Improve **`street-racer`** (browser-based Three.js `0.188.0` street racing & Free roam game streamed from live OSM/Overture/Mapzen data) across performance, visuals, realism, controls, and character quality:

- Completed milestones: fast startup/externalized `assets/`, 100-iteration audit & fixes across physics/world/UI/people/audio/snatch flow, Free roam deboarding with jump-out exit & animated vehicle snatching, `Quality` selector (`Auto`, `Low`, `Medium`, `High`), GLB animated character loader & hybrid crowd LOD pool, CC0 `Mesh2Motion` animated characters, instanced street prop GLBs, `motorcycle.glb`/`truck.glb` optimization, seamless `Grass004` + optimized WebP PBR maps, and route picker `#plan` short-viewport fix.
- Standing preferences: always commit and deploy verified changes to the **single branch `main`**, keep static downloads small for GitHub Pages, and attribute any new third-party assets in `CREDITS.txt`.

---

## 2. Where we are now

- **Latest code `HEAD` (deployed live):** `8878186` (`Fix route picker #plan collapsing to 0px wide on short viewports`) — pushed to `origin/main` and deployed (`pages/builds/latest`: `status: "built"`, `error: null`, `commit: "887818647b3cc3a2054ada2b8e6a13fd55a3b343"`, `updated_at: "2026-12-30T13:25:14Z"`).
- **This commit:** Documentation-only refresh of `handoff.md` on `main`.
- **Working tree:** Clean apart from this `handoff.md` update.
- **Build & asset footprint:**
  - `index.html`: `1,136,165` bytes (~`1.1M`)
  - `rapier.js`: `4,348,927` bytes (~`4.2M`)
  - `assets/`: `5.5M` total (net **`-1.37 MB`** across the 4 asset milestones)
  - `assets/characters/`: `540K` (`player.glb` `59K`, `npc_0.glb` `55K`, `npc_1.glb` `60K`, `npc_2.glb` `62K`, `npc_3.glb` `59K`, `police.glb` `55K`, shared 9-clip `animations.glb` `177K`)
  - `assets/props/`: `31K` (`bollard.glb` `9.9K`, `bench.glb` `7.0K`, `bus_stop.glb` `9.4K`, `barrier.glb` `4.5K`)
  - `assets/vehicles/`: `motorcycle.glb` `340K` (down from `590K`), `truck.glb` `259K` (down from `483K`)
  - Optimized ground WebPs: `asphalt-n.webp` `125K` (`500K`), `paving.webp` `48K` (`209K`), `paving-n.webp` `29K` (`207K`), `grass.webp` `83K` (`383K`, `Grass004`), `grass-n.webp` `69K` (`514K`, `Grass004`) — `352K` combined (down from `1,814K`, `-81%`)
  - Docs: `ASSET_TOOLS.md` (`19,441` bytes), `CREDITS.txt` (`9,153` bytes)
- **No background tasks or pending code edits.**

---

## 3. Files it's working on

- `people.js` — rigged & animated `.glb` character loader (`CHARACTER_FILES`, `loadCharacter`, `loadCharacters`, `classifyClip`, `indexCharacterClips`, `normalizeCharacterScene`, `createCharacterInstance`, `makeCrowdGltfPool`) wired to `assets/characters/*.glb` with shared `animations.glb` bank and automatic procedural fallback.
- `main.js` — explicit `dt` updates for `avatar`, `ejectedNpc`, and `pedView`, background `loadCharacters()` call inside `makeGear()`, and `?debug` loader hooks (`game.loadCharacter`, `game.loadCharacters`).
- `world.js` — loads, warms up in `samples()`, and scatters `assets/props/{bollard,bench,bus_stop,barrier}.glb` along urban pavements outside the race course (transparent bus-stop glass with `depthWrite: false` and `shaded: true`).
- `models.js` — vehicle/rider GLB loader contract (`makeView`, `buildInstanced`, `FILES`, `RIDERS`), mesh naming (`body`/`glass`/`wheel_fl..rr` for `sports`; `main`/`glass`/`paint`/`wheel_<id>` + `scenes[0].extras.wheels` for fleet).
- `template.html` & `index.html` — start/pause menus (`Quality` selector: `#quality` / `#q-quality`), `#plan` route picker canvas fix (`width: min(94vw, max(200px, 100vh - 260px)); flex-shrink: 0`), bundled game output.
- `test.mjs` — `7` unit tests including binary 2-bone skinned `.glb` loader/normalization/clip/crowd-pool/fallback checks and `CHARACTER_FILES` disk checks.
- `CREDITS.txt` — third-party licenses including CC0 1.0 attributions for `Mesh2Motion` and `ambientCG Grass004`.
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
9. **This commit** — Update `handoff.md` to reflect full verification and live deployment of `8878186`.

*Note: A transient `"Prepare handoff file now."` message was rewound immediately before any edit or command ran; nothing needed reverting.*

---

## 5. What Failed (and Issues Caught & Resolved)

- **Caught & fixed — `#plan` route picker collapse (`8878186`):** `test-browser.mjs` failed at line 48 (`#begin` stayed disabled) because on `320×180` viewports `width: min(94vw, 100vh - 260px)` became negative and collapsed `#plan` to `0px × 200px`, snapping every tap to the same point. Fixed with `width: min(94vw, max(200px, 100vh - 260px)); flex-shrink: 0;` in `template.html` and rebuilt `index.html`.
- **Caught & fixed during asset creation (before committing):**
  - Initial `animations.glb` build dropped `.setNormalized(outAcc.getNormalized())` on `Int16` quaternion tracks, causing distorted limbs; fixed + dropped non-pelvis translation/scale tracks, verified visually in Chromium.
  - Initial `bus_stop.glb` badge overlapped its pole and `barrier.glb` hazard stripe sat behind its beveled concrete face; offset sign to `z = 0.525` and widened stripe to `0.29`, verified visually.
  - `ambientCG` `Asphalt033` (brownish/flat) and `PavingStones153` (rustic cobblestone) were visually rejected; kept the existing charcoal asphalt and interlocking sidewalk pavers re-encoded to crisp `512px` WebP. Only `Grass004` replaced the muddy original grass.
- **VM tooling limitations:**
  - Blender and Material Maker are not installed in this VM; asset pipelines used `@gltf-transform` (`meshopt`/`quantize`/`simplify`), `sharp`, Three.js `GLTFExporter`, and verified CC0 sources (`Mesh2Motion`, `ambientCG`).
  - Playwright's default `chromium_headless_shell-1243` binary is not installed in this VM, so `test-browser.mjs` was executed via a scratch wrapper pointing `chromium.launch` to the installed `chromium_headless_shell-1255` binary (with SwiftShader WebGL).
  - Under CPU SwiftShader, the first Monaco race pass hit `covers = 5` vs `covers > 5` right at the 4 s mark while sections were still streaming; the follow-up run saw `289 pieces, 7 with manhole covers` and passed. The Free roam suite was run in two slices (water+cones; midnight+police+gamepad+touch+crash) due to CPU SwiftShader speed and passed 100%.
- **Threads post completeness (partial):** Items **#17–#20** do not exist publicly in `@joyus22`'s post, and additional replies are gated behind Threads login.
- **Latest verified test & deploy status (on `8878186`):**
  - `npm run build` — passed.
  - `npm test` — **7/7 passed**.
  - `verify-all.mjs` — `65/65` assets HTTP `200`, `#quality`/`#q-quality` = `["auto","low","medium","high"]`, all 7 avatar poses mapped to CC0 clips, `police.glb` swap verified (`run`), `626` section meshes / `368` instanced / `525` prop instances / `0` bad meshes, `11/11` vehicles valid, quality tiers `1`/`4`/`9` `err: 0` / `black: false` / `calls: 798/521/316`, exit/re-enter passed, `crowdGltf: 9`.
  - `test-browser.mjs` — no-3D/loading, stalled-download backup server, full Monaco race (`289 pieces, 7 with manhole covers`), water mirror (`sunny: 0.655`, `rain: 1.594`), Rapier cones, midnight/lights (`black: false`, `err: 0`, `lights: true`), frost, rain/police catch/escape, gamepad, touch sliding, and crash view (`jerk: 3.69 < 4.5`) all passed.
  - Live site `https://riteshs21.github.io/street-racer/` and sampled assets (`animations.glb`, `player.glb`, `bus_stop.glb`, `motorcycle.glb`, `truck.glb`, `grass.webp`) verified `HTTP/2 200` with live `#plan` fix confirmed.

---

## 6. What comes next

1. **Optional visual/hero polish:** Swap `assets/characters/player.glb` or `npc_*.glb` with higher-detail `MPFB2` + `Mesh2Motion` exports if desired (`~50–150 KB` each, update `CREDITS.txt`).
2. **Optional further optimization / textures:** Audit `assets/vehicles/sedan.glb` (`343K`) and `bus.glb` (`313K`), or author custom seamless facade/kerb `.webp` maps in `RodZill4/material-maker`.
3. **Optional `test-browser.mjs` ergonomics:** Note that `test-browser.mjs` hardcodes Playwright's bundled Chromium version and assumes `covers > 5` after a fixed 4 s wait; only touch if you want CI/SwiftShader robustness.
4. **Optional sky experiment:** Prototype `@takram/three-atmosphere` in an isolated test before altering `nature.js` or `cinema.js` (Beta/Alpha, ongoing WebGPU rewrite).
5. **If checking remaining Threads replies logged in:** Fold any repos from items #17–#20 or hidden replies into `ASSET_TOOLS.md`.
6. **Standing workflow for future changes:** Run `npm run build`, `npm test`, and relevant browser checks, update `CREDITS.txt` for any new third-party assets, and commit & push directly to `main`.
