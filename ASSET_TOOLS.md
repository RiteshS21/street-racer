# External Asset, Scene & NPC Tooling Guide

Evaluation of the **16 open-source GitHub repositories** gathered from [the `@joyus22` Threads post](https://www.threads.com/@joyus22/post/DhjtswVkRy1) *(the root post mentions 20 repos, but items #17–#20 were not present in the thread, and additional comments were gated behind Threads login)* — mapped specifically to **`street-racer`'s architecture, performance budget, and licensing rules**.

*Last verified against GitHub metadata on 2026-12-30.*

---

## Project Context & Constraints

- **Runtime:** Browser-based **Three.js `0.188.0`** (`package.json`) deployed as static files on GitHub Pages.
- **Live world generation:** Streets, buildings, and terrain already stream dynamically at runtime from **OpenStreetMap**, **Overture Maps Foundation**, and **Mapzen Terrain Tiles** (`CREDITS.txt`).
- **Rendering & sky already built in:**
  - `nature.js` (`makeClouds`) renders progressive volumetric clouds, stars, moon, and night sky.
  - `cinema.js` (`makeCinema`) handles the HDR, 4x MSAA, SSAO, motion-blur, and volumetric-air pipeline.
- **Characters today:** `people.js` supports optional rigged/animated `.glb` characters (`CHARACTER_FILES`, `loadCharacter`, `loadCharacters`, hybrid `makeCrowdGltfPool` LOD) with automatic fallback to procedural anatomical lofted geometry, procedural PBR canvas textures, and articulated FK limbs drawn via `InstancedMesh`.
- **Current static asset footprint (`assets/`):**
  - `assets/car.glb`: `573K` (player sports car)
  - `assets/trees.glb`: `276K` (EZ-Tree)
  - `assets/parked-car.glb` / `parked-car_hatchback.glb`: `31K` / `29K`
  - `assets/vehicles/*.glb`: `3.5M` total across vehicles and riders (`motorcycle.glb` `590K`, `truck.glb` `484K`, `sedan.glb` `343K`, `bus.glb` `313K`, `hatchback.glb` `269K`, `van.glb` `250K`, `suv.glb` `226K`, `scooter.glb` `217K`, `minitruck.glb` `176K`, `rickshaw.glb` `176K`, `rider_motorcycle.glb` `125K`, `rider_scooter.glb` `125K`, `rider_rickshaw.glb` `115K`)
  - Seamless `.webp` PBR maps: `asphalt`, `block`, `brick`, `concrete`, `door`, `grass`, `manhole`, `paving`, `plaster`, `slate`, `tiles` (with `-n`/`-m` normal/ORM variants).
- **Hard rules:**
  - Keep `.glb` and `.webp` downloads small and instancing-friendly for GitHub Pages.
  - Document every third-party model/asset license and attribution in `CREDITS.txt`.

---

## Summary Table (All 16 Repositories)

| # | Repository | Stars | License | Category | Tier | Fit for `street-racer` |
|---:|---|---:|---|---|---|---|
| 14 | [makehumancommunity/mpfb2](https://github.com/makehumancommunity/mpfb2) | 1,063 | GPLv3 code · **CC0 assets & output** | Humans / NPCs | **Best pick** | High — realistic CC0 human bases |
| 16 | [Mesh2Motion/mesh2motion-app](https://github.com/Mesh2Motion/mesh2motion-app) | 4,036 | MIT code · **CC0 rigs & animations** | Rigging / animation | **Best pick** | High — browser auto-rig & GLB export |
| 1 | [ahujasid/mcp-for-blender](https://github.com/ahujasid/mcp-for-blender) | 42,571 | GPL-3.0 *(addon/server only)* | Blender AI automation | **Best pick** | High — cleanup, baking, props, GLB export |
| 7 | [RodZill4/material-maker](https://github.com/RodZill4/material-maker) | 6,875 | MIT | Procedural PBR textures | **Best pick** | High — crisp seamless `.webp` maps |
| 10 | [takram-design-engineering/three-geospatial](https://github.com/takram-design-engineering/three-geospatial) | 1,888 | MIT | Three.js sky & atmosphere | **Situational / optional** | Medium — only in-browser runtime option |
| 13 | [azakhary/humanoit](https://github.com/azakhary/humanoit) | 8,958 | MIT | Browser hero character editor | **Situational / optional** | Medium — single hero avatar only |
| 5 | [VAST-AI-Research/TripoSG](https://github.com/VAST-AI-Research/TripoSG) | 2,174 | MIT | Image-to-3D (≥ 8 GB VRAM) | **Situational / optional** | Medium — quick low-face-count props |
| 4 | [microsoft/TRELLIS.2](https://github.com/microsoft/TRELLIS.2) | 14,232 | MIT | Image-to-3D (≥ 24 GB VRAM) | **Situational / optional** | Low–medium — cloud GPU prop generation |
| 6 | [wgsxm/PartCrafter](https://github.com/wgsxm/PartCrafter) | 2,634 | MIT | Multi-part image-to-3D | **Situational / optional** | Low–medium — experimental part separation |
| 15 | [nv-tlabs/kimodo](https://github.com/nv-tlabs/kimodo) | 4,990 | Apache-2.0 code · NVIDIA Open Model weights | Text-to-motion diffusion | **Situational / optional** | Low–medium — bespoke motion retargeting |
| 11 | [google/filament](https://github.com/google/filament) | 21,488 | Apache-2.0 | Rendering engine | **Skip** | None — would replace Three.js |
| 12 | [OpenMoonRay/openmoonray](https://github.com/OpenMoonRay/openmoonray) | 4,823 | Apache-2.0 | Offline path tracer | **Skip** | None — film renderer, not real-time WebGL |
| 3 | [vvoovv/blosm](https://github.com/vvoovv/blosm) | 2,334 | GPL source *(free base / paid Pro)* | Blender OSM / 3D Tiles | **Skip** | None — redundant; 3D Tiles ToS risk |
| 2 | [princeton-vl/infinigen](https://github.com/princeton-vl/infinigen) | 7,919 | BSD-3-Clause | Procedural nature / indoor gen | **Skip** | Very low — heavy CV research tool |
| 8 | [armory3d/armory](https://github.com/armory3d/armory) | 5,650 | Other *(linked as ArmorPaint)* | 3D editor & texture painting | **Skip** | Low — redundant with Blender + Material Maker |
| 9 | [carson-katri/dream-textures](https://github.com/carson-katri/dream-textures) | 8,346 | GPL-3.0 | Stable Diffusion in Blender | **Skip** | Low — weaker tiling than PBR generators |

*(Items #7–#10, #12–#14, and #16 had truncated inline links in the Threads post; the URLs above are verified canonical GitHub repositories.)*

---

## Best picks (use these)

These four repositories are immediately practical and produce compact, web-friendly `.glb` and `.webp` assets with clean licensing.

### 1. [makehumancommunity/mpfb2](https://github.com/makehumancommunity/mpfb2) *(1,063 ★)*
- **What it is:** Free, open-source human generator addon for Blender (successor to MakeHuman).
- **License:** GPLv3 for addon code; **CC0 1.0** for bundled base meshes, textures, clothes, rigs, poses, and expressions — MakeHuman explicitly places no claim on exported outputs.
- **Why it fits:** Fastest path to realistic, diverse drivers, passengers, pedestrians, spectators, and the player avatar without licensing friction.
- **How to use:** Generate 3–5 distinct human bases in Blender, decimate aggressively, bake onto a single texture atlas, and target `~50–150 KB` per `.glb` (matching the existing `assets/vehicles/rider_*.glb` budget of `115K–125K`).

### 2. [Mesh2Motion/mesh2motion-app](https://github.com/Mesh2Motion/mesh2motion-app) *(4,036 ★)*
- **What it is:** Browser-based open-source Mixamo alternative (TypeScript/Vite). Imports `.glb`/`.gltf`, fits a skeleton, attaches animations, and exports `.glb`/`.gltf`.
- **License:** **MIT** for code/platform; **CC0** for 3D models, rigs, and animations.
- **Why it fits:** Ready-made rigging and animation pipeline to move beyond procedural FK limbs in `people.js` — ideal for idle, walk, run, jump/exit, and spectator animations.

### 3. [ahujasid/mcp-for-blender](https://github.com/ahujasid/mcp-for-blender) *(42,571 ★, formerly `blender-mcp`)*
- **What it is:** MCP server + Blender addon connecting LLMs (including Antigravity, Claude Desktop/Code, Codex, Cursor, VS Code) to a live local Blender instance via socket. Supports arbitrary Blender Python, multi-angle/wireframe/X-ray/animation-strip visual verification, and integrations with Poly Haven, Sketchfab, Poly Pizza (low-poly), and AI 3D generators (Meshy, Tripo, Hyper3D Rodin, Hunyuan3D).
- **License:** GPL-3.0 covers only the addon/server code, not exported `.glb` files. **Third-party model licenses (Sketchfab CC BY, Poly Haven CC0, Poly Pizza, AI generator terms) still apply and must be recorded in `CREDITS.txt`.**
- **Why it fits:**
  - **NPCs:** Automate decimating `MPFB2` exports, baking single texture atlases, and validating silhouettes across multiple camera angles.
  - **Vehicles:** Inspect/decimate heavy models (especially `assets/vehicles/motorcycle.glb` `590K` and `assets/vehicles/truck.glb` `484K`), fix wheel pivots, and preserve the exact mesh naming contract in `models.js`.
  - **Props & street furniture:** Create instanced cones, bollards, barriers, benches, bus stops, kiosks, and parked cars around the `~30 KB` budget of `assets/parked-car*.glb`.
- **Caveats:** Requires Blender running **locally on your desktop** (then commit exported `.glb`s into `assets/`). Paid/API/Premium tiers may be required for optional AI services (Meshy, Tripo, Rodin, Nano Banana, MiniMax H3, World Labs Atlas).

### 4. [RodZill4/material-maker](https://github.com/RodZill4/material-maker) *(6,875 ★)*
- **What it is:** Node-based desktop procedural PBR texture authoring and 3D painting tool built on Godot.
- **License:** **MIT**.
- **Why it fits:** Author crisp, seamless albedo, normal, and roughness/ORM maps (weathered asphalt, painted lane markings, kerbs, concrete, brick, rust, roof tiles, shop facades) exported as compact `.webp` files for `assets/` with zero licensing restrictions.

### Recommended Asset Pipeline

```text
MPFB2 (create 3–5 CC0 human bases)
  → mcp-for-blender (decimate + single-atlas bake + multi-angle check, ~50–150 KB each)
  → Mesh2Motion (CC0 skeleton fit + walk/run/idle/jump animations)
  → export .glb into assets/ (+ record attributions in CREDITS.txt)

Material Maker → seamless PBR albedo/normal/roughness .webp maps in assets/
```

---

## Situational / optional

Useful only for targeted experiments, single hero assets, or offline cloud-GPU generation.

### 5. [takram-design-engineering/three-geospatial](https://github.com/takram-design-engineering/three-geospatial) *(1,888 ★ · MIT)*
- **What it is:** Modular Three.js packages (`@takram/three-atmosphere`, `@takram/three-clouds`, `@takram/three-geospatial`, `@takram/three-geospatial-effects`).
- **Notable distinction:** **The only repository in this list that runs inside `street-racer`'s browser runtime.**
- **Why it's optional:** Could improve physical Rayleigh/Mie sunsets via `@takram/three-atmosphere`, **but** `nature.js` already provides volumetric clouds, stars, and moon, and `cinema.js` already runs its own HDR/MSAA/SSAO/volumetric-air pipeline. Its packages are Beta/Alpha and the README warns of a breaking rewrite from shader-chunks toward WebGPU node materials — treat as an experiment, not a default dependency.

### 6. [azakhary/humanoit](https://github.com/azakhary/humanoit) *(8,958 ★ · MIT)*
- **What it is:** Browser-based Three.js 3D character editor (body/face sculpting, strand-based hair, garments, animation) with **GLB and OBJ export**.
- **Why it's optional:** First launch downloads ~83 MB of editor character data (authoring-time only), and its high-detail eyes/strand hair target hero characters rather than lightweight street crowds. Potentially useful for **one hero player avatar** (still decimate/bake in Blender); `MPFB2` is simpler for crowd variety.

### 7. [VAST-AI-Research/TripoSG](https://github.com/VAST-AI-Research/TripoSG) *(2,174 ★ · MIT)*
- **What it is:** Image-to-3D rectified-flow model in Python/CUDA with direct `.glb` output and `--faces` control (e.g., `--faces 5000`).
- **Hardware:** NVIDIA CUDA GPU with **≥ 8 GB VRAM**.
- **Why it's optional:** Most accessible local AI 3D generator in the list for prototyping custom props (kiosks, barriers, bollards, statues, signage) before cleanup in Blender.

### 8. [microsoft/TRELLIS.2](https://github.com/microsoft/TRELLIS.2) *(14,232 ★ · MIT)*
- **What it is:** 4B-parameter image-to-3D generator using sparse O-Voxel representations for sharp geometry and full PBR materials.
- **Hardware:** NVIDIA GPU with **≥ 24 GB VRAM** (verified on A100/H100).
- **Why it's optional:** Only practical if run on a cloud GPU (e.g., A100/H100) to generate high-detail hero props/vehicles, then heavily decimated and baked down for WebGL.

### 9. [wgsxm/PartCrafter](https://github.com/wgsxm/PartCrafter) *(2,634 ★ · MIT)*
- **What it is:** NeurIPS 2025 compositional image-to-3D model generating multiple separate parts/objects from one image.
- **Caveats:** Tested on NVIDIA H20 GPUs; optional auto-part-count and stylization helpers call external VLM APIs (defaulting to Gemini). Interesting for prototyping separable vehicle/prop parts, less reliable than cleaning existing CC0/CC BY GLBs in Blender.

### 10. [nv-tlabs/kimodo](https://github.com/nv-tlabs/kimodo) *(4,990 ★ · Apache-2.0 code)*
- **What it is:** Kinematic text-to-motion diffusion model using the 77-joint SOMA skeleton (`somaskel77`), supporting `TEXT_ENCODER_DEVICE=cpu` for lower VRAM GPUs.
- **License note:** Repository code is Apache-2.0; pretrained model weights on Hugging Face use the **NVIDIA Open Model License**.
- **Why it's optional:** Only worth the Blender retargeting effort if `Mesh2Motion`'s CC0 library lacks a specific custom animation (e.g., dramatic vehicle snatch/driver ejection or jump-out roll).

---

## Skip for `street-racer`

| Repository | Stars / License | Why to skip |
|---|---|---|
| **[google/filament](https://github.com/google/filament)** | 21,488 · Apache-2.0 | Separate C++/WebGL2/WebGPU rendering engine — adopting it would mean rewriting the game off Three.js `0.188.0`. |
| **[OpenMoonRay/openmoonray](https://github.com/OpenMoonRay/openmoonray)** | 4,823 · Apache-2.0 | DreamWorks offline production path tracer — cannot run in real-time browser gameplay (only relevant for offline promotional renders). |
| **[vvoovv/blosm](https://github.com/vvoovv/blosm)** | 2,334 · GPL source *(free base / paid Pro)* | Offline Blender addon importing OSM, Google 3D Tiles, and ~30 m terrain. Redundant with `street-racer`'s live global OSM/Overture/Mapzen streaming. **Legal caution:** do not bake and rehost Google 3D Tiles as static GitHub Pages assets due to Google Maps Platform ToS / redistribution restrictions. |
| **[princeton-vl/infinigen](https://github.com/princeton-vl/infinigen)** | 7,919 · BSD-3-Clause | Heavy Python+Blender research generator for computer vision (Nature, Indoors, Articulated, V2). Exports `obj`/`fbx`/`stl`/`ply`/`usdc` (full scenes `usdc` only, no direct `glb`). Too heavy without aggressive decimation; EZ-Tree (`assets/trees.glb`) and ambientCG/Streets GL textures are much lighter. |
| **[armory3d/armory](https://github.com/armory3d/armory)** | 5,650 · Other *(linked as ArmorPaint in thread)* | Desktop 3D graphics editor and texture painting suite (`/paint`). Redundant alongside Blender + `Material Maker` unless you specifically want standalone hand-painting directly onto car UV meshes. |
| **[carson-katri/dream-textures](https://github.com/carson-katri/dream-textures)** | 8,346 · GPL-3.0 | Stable Diffusion plugin inside Blender. Produces less consistent, less sharp tiling PBR maps than `Material Maker` or ambientCG/Streets GL for asphalt and building facades. |

---

## `street-racer` Asset Contract (`models.js`)

Any vehicle `.glb` built or cleaned with the tools above must preserve the loader contract in `models.js` (`makeView` and `buildInstanced`):

- **Player sports car (`assets/car.glb`):**
  - Named meshes: `body`, `glass`, `wheel_fl`, `wheel_fr`, `wheel_rl`, `wheel_rr`.
- **Traffic & selectable fleet (`assets/vehicles/*.glb`):**
  - Named meshes: `main`, `glass`, `paint`, `wheel_<id>` (plus optional `rider` mesh in `assets/vehicles/rider_<id>.glb`), and `source.userData.wheels` entries `[x, y, z, radius, i]`.
  - Instanced LOD/variant lookups in `buildInstanced` append `kind` suffixes to `main`, `glass`, `paint`, `rider`, and `wheel_<i>`.
- **Target budgets:**
  - Parked props / street furniture: `~20–50 KB` `.glb` (matching `parked-car*.glb` at `29K–31K`).
  - Rigged NPC / rider characters: `~50–150 KB` `.glb`, single baked texture atlas (matching `rider_*.glb` at `115K–125K`).
  - Vehicles: keep well below `300–500 KB` where possible (consider decimating `motorcycle.glb` `590K` and `truck.glb` `484K`).
- **Attribution:** Update `CREDITS.txt` whenever adding CC BY, CC0, or MIT assets.

---

## `street-racer` Character Asset Contract (`people.js`)

`people.js` now includes an opt-in rigged & animated `.glb` character loader with automatic fallback to the procedural rigs whenever assets are unconfigured, loading, or fail to load:

- **Drop-in manifest (`CHARACTER_FILES`):** defaults to `null` / `[]` so zero 404 requests happen until real `.glb` files are placed in `assets/characters/` (e.g., `player.glb`, `driver.glb`, `police.glb`, `crowd: ['assets/characters/npc_0.glb', ...]`).
- **Loader APIs:** `loadCharacter(src, opts)` (accepts URL string, `ArrayBuffer`, or `TypedArray`, cached by URL+opts and evicted on error) and `loadCharacters(manifest, opts)` (loads in parallel with fallback and notifies active rigs/crowd views).
- **Normalization (`normalizeCharacterScene`):** scales uniformly to `targetHeight` (`1.72` m default), shifts `min.y` to `0`, centers X/Z, applies optional `yawOffset` (`+Z` forward matches game yaw), enables shadows, and sets `frustumCulled = false` on `SkinnedMesh`es.
- **Canonical clip names (`classifyClip` / `indexCharacterClips`):** auto-matches `idle`, `walk`, `run`, `jump`, `land`, `grab`, `stumble`, `cheer`, `phone`, and `sit` (stripping prefixes like `Armature|` or `mixamo.com|`, ignoring T-pose/A-pose/bind/rest clips, with `opts.clips` override support and `CLIP_FALLBACKS`).
- **Hybrid crowd LOD (`makeCrowdGltfPool` inside `makePedestrianView`):** renders up to `nearLimit` (`10`) closest non-umbrella pedestrians within `nearDist` (`28` m) using pooled `SkeletonUtils.clone` animated GLB instances, while keeping the 17-draw-call `InstancedMesh` crowd for distant pedestrians and rain umbrellas.
- **Attribution:** Record CC0 / MIT / CC BY credits in `CREDITS.txt` whenever dropping real `MPFB2` + `Mesh2Motion` exports into `assets/characters/`.

---

## Recommended Next Steps

All four immediate asset milestones are now completed on `main`:

1. **CC0 animated characters (`7516c21`):** Bundled `Mesh2Motion` CC0 `player.glb`, `npc_0..3.glb`, `police.glb`, and a shared `animations.glb` (`540 KB` total) wired via `CHARACTER_FILES` in `people.js` and credited in `CREDITS.txt`. *(Swap in `MPFB2` + `Mesh2Motion` exports anytime for higher-poly hero characters.)*
2. **Street props (`21bf296`):** Added lightweight instanced `bollard.glb`, `bench.glb`, `bus_stop.glb`, and `barrier.glb` (`31 KB` total) in `assets/props/`, placed along urban pavements in `world.js`.
3. **Vehicle GLB optimization (`5e92355`):** Simplified and compressed `motorcycle.glb` (`590K -> 340K`) and `truck.glb` (`483K -> 259K`, `-475 KB` total) while preserving `models.js` mesh names and `scenes[0].extras.wheels`.
4. **Seamless WebP PBR textures (this commit):** Upgraded muddy grass to CC0 ambientCG `Grass004` and re-encoded oversized `1024px` `asphalt-n`, `paving`, and `paving-n` maps (`1,814K -> 352K`, `-81%`).
5. **Future optional experiments:**
   - Prototype `@takram/three-atmosphere` in an isolated test before altering `nature.js` or `cinema.js`.
   - Generate additional seamless facade/kerb maps in `RodZill4/material-maker` or decimate `sedan.glb` (`343K`) / `bus.glb` (`313K`) if further size cuts are wanted.

---

## Instagram Post Evaluation (`@simplifyinai`, 2027-01-01)

Evaluated the **10 open-source geospatial repositories** in [`@simplifyinai`'s post](https://www.instagram.com/p/DhqBIo4GY08/) plus the bonus comment repository **[Talentless-Studio/almaty-3d](https://github.com/Talentless-Studio/almaty-3d)** *(185/190 comments & DM links were login-gated on Instagram; all 11 repos were verified via GitHub API)*.

| Repository | Stars | License | Tier | Fit for `street-racer` |
|---|---:|---|---|---|
| [protomaps/PMTiles](https://github.com/protomaps/PMTiles) | 3,366 | BSD-3-Clause | **Already using** | Core runtime dependency (`pmtiles ^4.5.0` in `overture.js`) |
| [Talentless-Studio/almaty-3d](https://github.com/Talentless-Studio/almaty-3d) | 6 | MIT code *(separate `LICENSE-DATA.md`)* | **Best reference** | Adapted `pace.ts` pacer, deterministic signal clock, dry-weather bench sitting, shop/house signage, and `#lat,lon,...` permalinks |
| [anvaka/ngraph.path](https://github.com/anvaka/ngraph.path) | 3,162 | MIT | **Optional later** | `sim.js`'s `shortest()` is sufficient for `RADIUS = 900 m` |
| [OvertureMaps/overturemaps-py](https://github.com/OvertureMaps/overturemaps-py) | 321 | MIT | **Optional later** | Offline Python CLI for inspecting Overture Parquet/PMTiles |
| [maplibre/maplibre-gl-js](https://github.com/maplibre/maplibre-gl-js) | 12,533 | BSD-3-Clause | **Skip** | 2D/extruded slippy map; redundant with Three.js + `overture.js` |
| [Turfjs/turf](https://github.com/Turfjs/turf) | 10,625 | MIT | **Skip** | Heavy geo helper suite; `sim.js` math is tiny & faster |
| [uber/h3-js](https://github.com/uber/h3-js) | 1,129 | Apache-2.0 | **Skip** | Hexagonal spatial indexing not needed for `SegmentGrid` |
| [mapbox/supercluster](https://github.com/mapbox/supercluster) | 2,419 | ISC | **Skip** | Point-marker clustering for 2D maps |
| [JamesLMilner/terra-draw](https://github.com/JamesLMilner/terra-draw) | 1,178 | MIT | **Skip** | Interactive polygon/line drawing UI |
| [visgl/deck.gl](https://github.com/visgl/deck.gl) | 14,986 | MIT | **Skip** | Separate WebGL data-viz framework |
| [visgl/react-map-gl](https://github.com/visgl/react-map-gl) | 8,555 | MIT | **Skip** | React wrapper for MapLibre/Mapbox |

### `almaty-3d` vs `street-racer` Summary

- **NPCs:** `almaty-3d` packs pedestrians/dogs/cyclists in flat `Float32Array`s with seated bench/bus-stop waits (`dry`), children, and side-by-side friends. `street-racer` is already ahead on close-up fidelity via rigged CC0 `Mesh2Motion` `.glb` characters (`assets/characters/`) + articulated FK `InstancedMesh` far crowd + spectator clusters, and now adds dry-weather bench sitting (`mode: 'sit'`) and bus-stop waiting (`mode: 'wait'`) wired to `assets/props/{bench,bus_stop}.glb`.
- **Assets:** `almaty-3d` uses offline prebuilt `ALM1` gzipped containers (7.6 MB full city, 1.1 MB first paint) with procedural vehicles and a dynamic Kazakh/Russian sign atlas. `street-racer` keeps live global Overture/Overpass/Mapzen streaming, higher-detail CC BY textured vehicles, and CC0 street props, and now adds a shared `512×512` `shopSign` canvas atlas (`0 KB` download), optional OSM `name`/`addr:housenumber` plaques (when Overpass supplies them), GPU-driven traffic signal heads, and alpine snow-line peak tinting (`360 m+` above city floor).
- **Driving & camera:** `almaty-3d` uses clean two-axle bicycle kinematics (`drive.ts`), hill slope response, camera wall pull-in, and auto-centering look-back (`aside.heading`). `street-racer` already exceeds it on racing physics (tyre slip angles, load transfer, tyre heat, ABS, drift tail, gears, police chases) and wall pull-in, and now adds spring-back pointer-drag look-around (`camLookYaw`/`camLookPitch`, `1.4 s` auto-center) plus deterministic red-light yielding on arterial intersections (without impatient hooting at red lights).
- **Overall smoothness:** `almaty-3d`'s `pace.ts` interquartile-mean adaptive resolution pacer (with backoff recovery and CPU-bound bailout) and strict NaN/Inf bloom drop are major wins over slow EMA softening. Both are now adopted via `createPacer` (`conditions.js` → `main.js`) and `safe3()` guards (`cinema.js`), alongside staggered `flowAt` cooldowns and exponential damping in `people.js`.

