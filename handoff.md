# Handoff

*Generated: 2026-12-30 · Repository: `RiteshS21/street-racer` · Branch: `main` (single branch) · Live site: https://riteshs21.github.io/street-racer/*

---

## 1. The Goal

Improve **`street-racer`** (browser-based Three.js `0.188.0` street racing & Free roam game streamed from live OSM/Overture/Mapzen data) across performance, visuals, realism, controls, and character quality:

- Recent product milestones completed: fast startup/externalized `assets/`, 100-iteration audit & fixes across physics/world/UI/people/audio/snatch flow, Free roam deboarding with jump-out exit & animated vehicle snatching, and a `Quality` selector (`Auto`, `Low`, `Medium`, `High`).
- Immediate focus: replace/upgrade procedural characters (`people.js`), props, vehicles, and PBR textures using lightweight `.glb` / `.webp` assets built with the best open-source tools evaluated from the `@joyus22` Threads post (documented in `ASSET_TOOLS.md`).
- Standing preferences: always commit and deploy verified changes to the **single branch `main`**, keep static downloads small for GitHub Pages, and attribute any new third-party assets in `CREDITS.txt`.

---

## 2. Where we are now

- **Previous `HEAD` before this commit:** `9fc8fdd` (`Add handoff.md summarizing project state and next steps`).
- **Build & artifact sizes:** `index.html` is `1,133,024` bytes (~`1.1M`, `+24K` from `SkeletonUtils` + animation mixer support), `rapier.js` is `4,348,927` bytes (~`4.2M`), `assets/vehicles/` is `3.5M` total, `assets/car.glb` is `573K`, `assets/trees.glb` is `276K`, `assets/parked-car*.glb` are `29K–31K`.
- **No background tasks or pending code edits.**

---

## 3. Files it's working on

### Documentation updated
- `ASSET_TOOLS.md` — full evaluation of the 16 open-source repos from the Threads post plus the `people.js` character asset contract and `models.js` vehicle contract.
- `handoff.md` — this handoff document.

### Core codebase files relevant to the next phase
- `people.js` — optional rigged & animated `.glb` character loader (`CHARACTER_FILES`, `loadCharacter`, `loadCharacters`, `classifyClip`, `indexCharacterClips`, `normalizeCharacterScene`, `createCharacterInstance`, `makeCrowdGltfPool`) with automatic fallback to procedural lofted/FK `InstancedMesh` characters.
- `models.js` — vehicle/rider GLB loader contract (`makeView`, `buildInstanced`, `FILES`, `RIDERS`), mesh naming (`body`/`glass`/`wheel_fl..rr` for `sports`; `main`/`glass`/`paint`/`wheel_<id>` + `userData.wheels` for fleet).
- `CREDITS.txt` — third-party licenses and attribution (must be updated whenever new assets are added).
- `assets/` & `assets/vehicles/` — static `.glb` models and `.webp` PBR textures served via relative URLs (future character `.glb`s go in `assets/characters/`).
- `main.js`, `template.html`, `index.html` — start/pause menus (`Quality` selector added in `8f14c94`), race/Free roam loop, deboarding & snatching flow, explicit `dt` updates for animated character rigs, background `loadCharacters()` hook, and `?debug` loader hooks.
- `nature.js`, `cinema.js` — existing progressive volumetric clouds/sky and HDR/MSAA/SSAO/volumetric-air pipeline (keep unless intentionally experimenting with `@takram/three-atmosphere`).
- `package.json` — depends on `three: 0.188.0`, `@dimforge/rapier3d-compat: ^0.21.0`, `esbuild`, `pmtiles`, `@mapbox/vector-tile`, `pbf`, `playwright`.

---

## 4. What changed

Recent commits on `main` (oldest → newest of the latest 6):

1. **`f144026`** — *Overhaul pedestrians, spectators, and vehicle occupants for realism* (`people.js`, `index.html`).
2. **`c231541`** — *Add Free roam deboarding, walking/sprinting avatar, and vehicle snatching* (`main.js`, `people.js`, `models.js`, `audio.js`, `police.js`, `sim.js`, `template.html`, `world.js`, `README.md`, `index.html`).
3. **`5755c2a`** — *Add jump-out exit and animated vehicle snatching with driver ejection* (`main.js`, `people.js`, `audio.js`, `README.md`, `index.html`).
4. **`bf18eab`** — *Apply 100-iteration fixes across world, rendering, physics, people, audio, UI, and snatch flow* (20 files, `+1442 / -839`; includes unscaled tree fix in `world.js`, mobile `#act-btn` placement in `template.html`, `inPuddle` wet default in `nature.js`/`main.js`, PRNG fix in `makeGrass()`, and primitive guards in `stream.js`).
5. **`8f14c94`** — *Add Quality selector (`Auto`, `Low`, `Medium`, `High`) on start and pause screens* (`main.js`, `template.html`, `index.html`, persisted in `localStorage` under `'quality'`).
6. **`247e25a`** — *Add `ASSET_TOOLS.md` evaluating 16 external 3D/NPC/asset repositories* (`ASSET_TOOLS.md`, 166 lines).
7. **`9fc8fdd`** — *Add `handoff.md` summarizing project state and next steps*.
8. **This commit** — Add optional `.glb` animated character loader, hybrid near-GLB / far-`InstancedMesh` crowd LOD pool, `main.js` delta-time & loader wiring, `ASSET_TOOLS.md` character contract, and unit tests in `test.mjs`.

*Note: Earlier in the previous session, a transient user message asking for a partial `handoff.md` was rewound before any file or command ran; no changes existed to revert.*

---

## 5. What Failed

- **Threads post completeness (partial):** The root post at `https://www.threads.com/@joyus22/post/DhjtswVkRy1` claims `"20 open-source repos"`, but items **#17–#20** do not exist in `@joyus22`'s continuation thread or profile/replies. Additionally, the post reports **49** total replies, and only **24 top-level comments** (plus 6 sub-replies) were visible without logging in before hitting `"Log in to see more replies"`. Interactive browser sign-in is unavailable in the remote sandbox, so any repos hidden in the remaining replies were not seen.
- **Truncated links in Threads:** Inline links for items `#7–#10`, `#12–#14`, and `#16` were truncated inside Threads' stored link targets; `#8` was labeled `"ArmorPaint"` while linking to `armory3d/armory`. All 16 canonical GitHub URLs were resolved and verified via `gh`.
- **Minor upstream metadata/path quirks:**
  - `armory3d/armorpaint` resolves to `armory3d/armory` (`5,650` stars); root `LICENSE.md`/`license.txt` was absent (GitHub API reports license `"Other"`).
  - Looking up `infinigen/assets/objects` in `princeton-vl/infinigen` returned HTTP 404 (repo uses a `src/` layout); `docs/source/ExportingToExternalFileFormats.md` was read instead.
- **Open visual asset gap:** No real `MPFB2` + `Mesh2Motion` `.glb` files are committed to `assets/characters/` yet (`CHARACTER_FILES` defaults to `null` / `[]` so zero 404s occur until real assets are added).
- **Verification note:** `npm run build` and `npm test` (`7/7`, including a real binary skinned `.glb` test) passed, and a live Monaco Free roam Playwright/SwiftShader WebGL smoke test (`chromium_headless_shell-1255`) verified avatar, ejected driver, and 10 pooled crowd `.glb` instances with `glError: 0`, `black: false`, `calls: 269`, and zero 404/console errors. Playwright's default `chromium_headless_shell-1243` binary was not installed in this VM so `npm run test:browser` was not run directly.

---

## 6. What comes next

1. **Drop in real NPC & player `.glb` characters (highest ROI):**
   - Generate 3–5 diverse CC0 human bases with **`makehumancommunity/mpfb2`** in Blender.
   - Use **`ahujasid/mcp-for-blender`** (local desktop Blender) to decimate, bake a single texture atlas, and keep each `.glb` around `50–150 KB` (matching `assets/vehicles/rider_*.glb` at `115K–125K`).
   - Rig and add CC0 animations (`idle`, `walk`, `run`, `jump`, `land`, `grab`, `stumble`, `cheer`) using **`Mesh2Motion/mesh2motion-app`**.
   - Place exports under `assets/characters/`, set `CHARACTER_FILES` in `people.js`, and record CC0 attributions in `CREDITS.txt`.
2. **Street prop batch:** Build lightweight instanced cones, bollards, barriers, benches, bus stops, kiosks, and parked cars (`~20–50 KB` `.glb`, matching `parked-car*.glb` at `29K–31K`) via `mcp-for-blender` (optionally seeded with `TripoSG` on ≥ 8 GB VRAM GPU or Poly Pizza).
3. **Vehicle cleanup & size optimization:** Inspect/decimate heavier vehicle GLBs in `assets/vehicles/` (especially `motorcycle.glb` `590K` and `truck.glb` `484K`) while preserving the `models.js` mesh naming contract (`main`, `glass`, `paint`, `wheel_<id>`, `userData.wheels`, and `body`/`glass`/`wheel_fl..rr` for `assets/car.glb`).
4. **PBR texture polish:** Author upgraded seamless `.webp` albedo/normal/roughness maps (asphalt, kerbs, concrete, brick, facades) in **`RodZill4/material-maker`**.
5. **Optional sky experiment:** Prototype `@takram/three-atmosphere` from `takram-design-engineering/three-geospatial` in an isolated test before altering `nature.js` or `cinema.js` (note its Beta/Alpha status and ongoing WebGPU rewrite).
6. **If the user checks the remaining Threads replies logged in:** Fold any repos from items #17–#20 or the hidden replies into `ASSET_TOOLS.md`.
7. **For any future code/asset changes:** Run `npm run build`, `npm test`, and relevant browser checks, update `CREDITS.txt` for new third-party assets, and commit & push directly to `main` (keeping a single branch).
