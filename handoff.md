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

- **Previous `HEAD` before this commit:** `5e92355` (`Optimize motorcycle.glb and truck.glb (-475 KB, preserving models.js contract)`).
- **Build & asset footprint:** `assets/characters/` is `540K` (6 rigged CC0 characters + shared 9-clip `animations.glb`), `assets/props/` is `31K` (`bollard`, `bench`, `bus_stop`, `barrier`), `motorcycle.glb` is `340K` (down from `590K`), `truck.glb` is `259K` (down from `483K`), and `asphalt-n`/`paving`/`paving-n`/`grass`/`grass-n` total `352K` (down from `1,814K`). Net asset download change across all four steps: **`-1.37 MB`**.
- **No background tasks or pending code edits.**

---

## 3. Files it's working on

### Documentation updated
- `ASSET_TOOLS.md` — full evaluation of the 16 open-source repos, `models.js` vehicle contract, `people.js` character contract, and completed asset milestones.
- `CREDITS.txt` — updated with CC0 1.0 attributions for `Mesh2Motion` characters/animations and `ambientCG` `Grass004`.
- `handoff.md` — this handoff document.

### Core codebase files relevant to the next phase
- `people.js` — rigged & animated `.glb` character loader (`CHARACTER_FILES` wired to `assets/characters/*.glb` with shared `animations.glb` bank) and automatic procedural fallback.
- `world.js` — loads and scatters `assets/props/{bollard,bench,bus_stop,barrier}.glb` along urban pavements alongside lamps, trees, and parked vehicles.
- `models.js` — vehicle/rider GLB loader contract (`makeView`, `buildInstanced`, `FILES`, `RIDERS`).
- `nature.js`, `cinema.js` — existing progressive volumetric clouds/sky and HDR/MSAA/SSAO/volumetric-air pipeline.

---

## 4. What changed

Recent commits on `main` (oldest → newest of the latest 6):

1. **`9fc8fdd`** — *Add `handoff.md` summarizing project state and next steps*.
2. **`9d18bf2`** — *Add optional GLB animated character loader and hybrid crowd LOD pool* (`people.js`, `main.js`, `test.mjs`, `index.html`, `ASSET_TOOLS.md`, `handoff.md`).
3. **`7516c21`** — *Add CC0 Mesh2Motion animated GLB characters and shared animation bank* (`assets/characters/*.glb`, `people.js`, `CREDITS.txt`, `test.mjs`, `index.html`).
4. **`21bf296`** — *Add lightweight instanced street prop GLBs (bollard, bench, bus stop, barrier)* (`assets/props/*.glb`, `world.js`, `index.html`).
5. **`5e92355`** — *Optimize `motorcycle.glb` and `truck.glb` (`-475 KB`, preserving `models.js` contract)*.
6. **This commit** — Upgrade grass to CC0 ambientCG `Grass004`, re-encode oversized `1024px` `asphalt-n`/`paving`/`paving-n` `.webp` maps (`-1,462 KB`), update `CREDITS.txt`, rebuild `index.html`, and refresh `ASSET_TOOLS.md` + `handoff.md`.

---

## 5. What Failed

- **Threads post completeness (partial):** The root post at `https://www.threads.com/@joyus22/post/DhjtswVkRy1` claims `"20 open-source repos"`, but items **#17–#20** do not exist publicly and additional replies are gated behind login.
- **Browser harness binary mismatch:** Playwright's default `chromium_headless_shell-1243` binary is not installed in this VM, so `npm run test:browser` was not run directly. Live verification used the installed `chromium_headless_shell-1255` binary with SwiftShader WebGL.
- **Texture selection note:** ambientCG `Asphalt033` (brownish/flat) and `PavingStones153` (rustic cobblestone) were visually rejected in favor of keeping the existing neutral charcoal asphalt and modern interlocking sidewalk pavers re-encoded to crisp `512px` WebP. Only `Grass004` replaced the muddy original grass.
- **Verification status:** `npm run build`, `npm test` (`7/7`), and live Monaco Free roam Playwright/SwiftShader WebGL checks passed (`avatarGltf: true`, `avatarClip: "idle"`, `ejectedGltf: true`, `crowdGltf: 4`, `onFoot: true`, `glError: 0`, `black: false`, `calls: 251`, zero 404/console errors).

---

## 6. What comes next

1. **Optional higher-poly hero upgrades:** Replace `assets/characters/player.glb` or `npc_*.glb` with custom `MPFB2` + `Mesh2Motion` exports if desired (keep `~50–150 KB` each and update `CREDITS.txt`).
2. **Optional further vehicle/texture tuning:** Audit `sedan.glb` (`343K`) / `bus.glb` (`313K`), or author custom seamless facade/kerb `.webp` maps in `RodZill4/material-maker`.
3. **Optional sky experiment:** Prototype `@takram/three-atmosphere` in an isolated test before altering `nature.js` or `cinema.js`.
4. **If checking remaining Threads replies logged in:** Fold any repos from items #17–#20 or hidden replies into `ASSET_TOOLS.md`.
5. **For any future changes:** Run `npm run build`, `npm test`, and relevant browser checks, update `CREDITS.txt` for new third-party assets, and commit & push directly to `main`.
