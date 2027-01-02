# Handoff

*Generated: 2027-01-02 · Repository: `RiteshS21/street-racer` · Branch: `main` (single branch) · Live site: https://riteshs21.github.io/street-racer/*

---

## 1. The Goal

Improve **`street-racer`** (browser-based Three.js `0.188.0` street racing & Free roam game streamed from live OSM/Overture/Mapzen data) across performance, visuals, realism, controls, and character quality:

- Completed milestones: fast startup/externalized `assets/`, 100-iteration audit & fixes, Free roam deboarding & snatching, `Quality` selector (`Auto`, `Low`, `Medium`, `High`), GLB animated character loader & hybrid crowd LOD pool, CC0 `Mesh2Motion` animated characters, instanced street prop GLBs, `motorcycle.glb`/`truck.glb` optimization, seamless `Grass004` + optimized WebP PBR maps, `#plan` short-viewport fix, and `Talentless-Studio/almaty-3d` comparison + adopted improvements (adaptive resolution pacer, `NaN`/`Inf` bloom guard, synchronized traffic lights, painted shop signs + OSM plaques, alpine snow-line peaks, bench-sitting & bus-stop waiting NPCs, spring-back camera look-around, and `#lat,lon,...` URL permalinks).
- Standing preferences: always commit and deploy verified changes to the **single branch `main`**, keep static downloads small for GitHub Pages, and attribute any third-party assets/code in `CREDITS.txt`.

---

## 2. Where we are now

- **Previous `HEAD`:** `6e0eeeb` (`Update handoff.md with Blender/MPFB2 asset pass and eaabffb deploy`, over deployed `eaabffb`).
- **This commit:** Incorporates the high-ROI `almaty-3d` improvements on top of `eaabffb` (`car.glb`, `sedan.glb`, `bus.glb`, and MPFB2 `player.glb` preserved), updates `ASSET_TOOLS.md` (`@simplifyinai` Instagram post + `almaty-3d` comparison), adds MIT notice for `Talentless Studio` in `CREDITS.txt`, rebuilds `index.html`, adds new unit tests in `test.mjs`, and updates this `handoff.md`.
- **Build & asset footprint:**
  - `index.html`: rebuilt cleanly via `npm run build` (includes merged `CREDITS.txt` + new features, zero new npm dependencies)
  - `rapier.js`: `4,348,927` bytes (~`4.1M`)
  - `assets/`: `5.1M` total (net **`-379.1 KB`** in `eaabffb` after `-1.37 MB` earlier asset pass; zero new asset downloads added in this commit)
  - `assets/car.glb`: `327K` (`334,856` B, 31,819 tris)
  - `assets/characters/`: `620K` (`player.glb` `142K` / `145,796` B CC0 MPFB2, `npc_0..3.glb`, `police.glb`, shared 9-clip `animations.glb` `176K`)
  - `assets/props/`: `31K` (`bollard.glb`, `bench.glb`, `bus_stop.glb`, `barrier.glb`)
  - `assets/vehicles/`: `2.8M` (`sedan.glb` `236K`, `bus.glb` `202K`, `motorcycle.glb` `339K`, `truck.glb` `259K`, etc.)
  - Docs: `ASSET_TOOLS.md` (`23,711` bytes), `CREDITS.txt` (`10,886` bytes)
- **No background tasks or pending code edits.**

---

## 3. Files updated in this milestone

- `cinema.js` — `safe3()` `NaN`/`Inf` pixel sanitization in `pickBright`, `smear`, `makeGlare`, `lens`, plus `pow(max(..., 1e-4), ...)` and safe divide guards.
- `conditions.js` — `createPacer` (interquartile-mean adaptive resolution pacer with backoff recovery and CPU-bound bailout, MIT-adapted from `almaty-3d` `pace.ts`) and `readPermalink` / `writePermalink` (`#lat,lon[,mode,weather,hour,vehicle]`).
- `traffic.js` — exported `SIGNAL_CYCLE`, `SIGNAL_HALF`, `SIGNAL_AMBER`, `SIGNAL_ALL_RED`, `isSignalRoad`, `signalAt`, `signalState`; arterial intersection red-light yielding (suppressed in `bothWays` races, no impatient hooting at red lights), `braking` flag, and `flowCd` lookup throttling.
- `sim.js` — optional OSM `name`, `shop`/`amenity`, and `addr:housenumber` pass-through in `parseMap`.
- `world.js` — GPU-synchronized traffic signal poles/lamps (`addSignals`, `mats.signalLamp`), `1024×512` `2×8` (`8:1`) painted `shopSign` canvas atlas (`0 KB` download) + optional Overpass building plaques, `1050–1550 m` distant alpine snow-line tinting in `hazy()`, and `spots` (`bench` / `busStop`) map lifecycle.
- `people.js` — `spots` support for dry-weather bench sitting (`mode: 'sit'`, excluded from GLB pool, grounded at `h + 0.57` with bent hips/knees, cleared when wet/snowy) and bus-stop waiting (`mode: 'wait'`, compatible with GLB `idle`/`phone`), plus exponential `1 - Math.exp(-k * dt)` damping.
- `main.js` & `template.html` — `createPacer` wired into `keepSmooth()`, pointer-drag look-around (`camLookYaw`/`camLookPitch`, `1.4 s` auto-center), `town.traffic.time = clock.value` sync, weather env passed to `peds.fill`/`peds.step`, permalink auto-launch & `syncHash()`, and `#p-share` (`Copy link`) button in `#pause`.
- `test.mjs` — `8` unit tests covering pacer spike rejection/drop/recovery/CPU-bailout, permalink round-trip, signal cycle mutual exclusion, red-light stopping without hooting, OSM building metadata, and bench/bus-stop NPC weather clearing.
- `ASSET_TOOLS.md` & `CREDITS.txt` — Instagram `@simplifyinai` post (10 repos + `almaty-3d`) evaluation table, comparison summary, CC0 `MPFB2` (`player.glb`) credit from `eaabffb`, and MIT License notice for `Talentless Studio`.

---

## 4. Visual issues caught & resolved

- **Previous Blender/MPFB2 pass (`eaabffb`):** Adjusted `car.glb`/`sedan.glb` decimate ratios to preserve A-pillar/spokes/wheel-arch normals, quantized via `meshopt`, exported `player.glb` with visible `Armature` (66 joints, exact `animations.glb` bone match), verified in Three.js/Chrome (`7/7` unit + `4/4` browser tests passed, live on GitHub Pages).
- **This milestone (`almaty-3d` upgrades):**
  - *Shop-sign stretching & night blow-out:* Switched from `512×512` `4×6` to `1024×512` `2×8` (`8:1`) atlas with darker palettes, trimmed backing/sign width to `4.9 m`, lowered night `emissiveIntensity` to `0.04 + 0.34 * ...`.
  - *Monaco hills snow tint:* Raised `hazy()` alpine cap from `360–680 m` to `1050–1550 m` above city elevation so coastal Mediterranean hills stay green in summer.
  - *Seated bench NPC grounding:* Raised seated hip elevation from `0.49 m` to `0.57 m` (`lHip/lKnee = -1.48/1.48`) so shoes rest cleanly on sloped sidewalk pavers.

---

## 5. Verification results

- Re-verified after rebasing onto `eaabffb` / `6e0eeeb` via `npm run build && npm test && node verify-all.mjs` (headless Chromium `chromium_headless_shell-1255`, SwiftShader WebGL) — all `8/8` unit tests and all `verify-all.mjs` checks passed (with the new MPFB2 `player.glb` and optimized `car.glb`/`sedan.glb`/`bus.glb`).
- Earlier this turn (prior to rebase, identical JS sources): `verify-features.mjs` & `verify-closeups.mjs` confirmed `#43.73470,7.42130,free,sunny,day,sedan` auto-launch (`shopMeshes: 116`, `sigLampMeshes: 10`, `spotCounts: { bench: 44, busStop: 4 }`, `pedModes: { walk: 104, sit: 6 }`), rain/night cleared bench sitters (`sitters: 0`, `black: false`), frost `black: false`, zero console/page errors; visually inspected day, night+rain, frost, signal front close-up, `8:1` shop sign close-up, and seated bench close-up.
- *Disclosure:* Playwright's default `chromium_headless_shell-1243` binary is absent in this VM; browser checks used `chromium_headless_shell-1255`.

---

## 6. What comes next

1. Optional Material Maker seamless `512px` PBR `.webp` textures (facades, kerbs, concrete) and/or upgrading `npc_0..3.glb` & `police.glb` via the same MPFB2 → Mesh2Motion pipeline (`~90–145 KB` each).
2. Optional: add a `sit` clip to `animations.glb` so seated bench NPCs can also use the GLB pool.
3. Optional: add Overture `places` / `addresses` preprocessing if real-world shop names and house numbers are wanted on Overture (already rendered automatically when Overpass supplies them).
4. Optional: `almaty-3d` extras not yet ported — e.g., ambient birds/dogs or dynamic crowd density by local hour.
5. Standing workflow: run `npm run build`, `npm test`, and browser checks, attribute any third-party work in `CREDITS.txt`, and commit & push directly to `main`.
