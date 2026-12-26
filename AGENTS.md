# AGENTS.md

How to work on Solaris: where things are, the conventions, and the traps already met.
Models, sources and limits are in [docs/TECHNICAL.md](docs/TECHNICAL.md); controls and link
parameters in [docs/CONTROLS.md](docs/CONTROLS.md).

Plain JavaScript and WebGPU/WGSL, bundled into one HTML file with esbuild. Node 22+.
Targets: Chrome/Edge 113+, Safari 26+, Firefox with WebGPU.

## Commands

```sh
cd source
npm ci
npm test
npm run build    # regenerates ../index.html
npm run check    # fails if index.html is stale
npm run wgsl     # validates every WGSL module and variant with naga (cargo install naga-cli)

# Headless screenshots (needs Chrome)
node ../tools/shoot.mjs --url "file://$(pwd)/../index.html?shot=1" --out ../shots \
  --poses saturn,earth,jupiter --w 1600 --h 900 --wait 500

# Any view: add --eval "window.__pose('enceladus',0.9,0.15,0.8)"
# Without a GPU: a software adapter, and the frame read back from the GPU
CHROME_FLAGS="--enable-unsafe-swiftshader --use-webgpu-adapter=swiftshader --enable-features=Vulkan" \
  node ../tools/shoot.mjs --still --url "file://$(pwd)/../index.html?shot=1&dbg=novariant" --out ../shots --poses saturn
# GPU time and images of two builds side by side
node ../tools/bench.mjs --a old.html --b new.html --poses marsclose,earthclose --stills dir
```

## Rules

1. Never edit generated files: `index.html` (`source/build.mjs`), `source/src/landmap.js` (`tools/land.mjs`), `source/src/star-catalog.js` (`tools/stars.mjs`).
2. After every change: `npm test && npm run build && npm run check`. Commit `index.html` when it changes, because the site serves it.
3. No runtime dependencies, fetches, textures or data packs. Everything is computed; lookup tables are generated at startup.
4. Everything is in English. Interface strings live in the `en` dictionary of `source/src/i18n.js`.
5. The repository is public: no local paths, email addresses, credentials or personal notes. Nothing may depend on the machine it was written on: no GPU or computer names, no measured times in docs or comments, no constants tuned to one GPU or display. What depends on speed is measured at runtime, on the viewer's machine.
6. Stay deterministic: `createRandom(seed)`, never `Math.random()`, for belts, stars and rings. The simulation runs on `clock.simDays`, never on `performance.now()`.
7. Cite a source for every physical constant, and cover changes to physical data with an accuracy test.
8. Nothing is allocated in the frame loop: no buffers, textures, `map`, `filter` or `console.log`. `test/frame-alloc.test.mjs` scans the functions that run every frame: list a new one there.
9. Fix every WGSL error and warning that `createShaderModule` logs, and keep `npm run wgsl` clean. A new pipeline goes into `MODULES` in `tools/wgsl.mjs`.
10. Commits are small and in the imperative: `fix(belt): ...`, `perf(post): ...`, `docs: ...`. Commit `f4f4aa8` is the rollback baseline: keep it in the history.

## Map

| Where | What |
| :--- | :--- |
| `source/build.mjs`, `source/template.html` | Bundler; HTML, CSS and HUD markup |
| `quality.js`, `constants.js`, `math.js`, `time.js` | Presets and link switches, constants, maths and seeded random, clock and dates |
| `data.js`, `bodies.js`, `events.js` | Physical data, construction of `BODY[]`, dated phenomena |
| `kepler.js`, `vsop87*.js`, `lunar.js`, `moon-ephemeris.js`, `saturnian.js`, `eclipse.js`, `ephemeris.js` | Orbital theory, positions, rotations, light time |
| `orbits.js`, `belts.js`, `rings.js`, `star-catalog.js`, `stars.js` | Orbit lines, asteroid belts, ring profile, star catalogue and star field |
| `landmap.js`, `land.js` | Earth's land mask (generated) and its distance texture |
| `shader-*.js` | WGSL: `lib` (shared), `bodies` (surfaces, glow, rings), `sun`, `scene` (orbits, belts, markers), `sky`, `post` |
| `surface-bake.js`, `field-bake.js`, `sky.js` | Cubemaps baked at runtime |
| `gpu.js`, `gpu-*.js`, `render-targets.js`, `renderer.js`, `dissolve.js` | Device, GPU resources, render passes, the tour's cross-dissolve |
| `app-state.js`, `scene-instances.js`, `scene-uniforms.js` | Shared state; per-body records and the uniform block |
| `camera.js`, `body-pose.js`, `pointer.js`, `keyboard.js`, `input.js`, `menu.js` | Camera, framing of a world, input |
| `i18n.js`, `dom.js`, `labels.js`, `hud.js`, `panels.js`, `minimap.js`, `actions.js` | Strings, page shell, labels, HUD, panels, minimap, commands |
| `tour.js`, `music.js`, `audio.js` | Cinematic tour, score, ambience |
| `shots.js`, `main.js` | Test hooks (`window.__*`), frame loop |

The files in `source/src` are not ES modules: they are concatenated and share one scope. Their order is
`FILES` in `build.mjs`; put a new file after everything it uses, and avoid duplicate names. A new file also goes
into the map above and the tree in `docs/TECHNICAL.md`.

Each frame: `updateWorld(days)` → `followFocusedBody()` → `updateCamera()` → `updateExposure()` →
`fillSceneBuffers()` and `updateFrameUniforms()` → scene pass → bloom → composite.

## Coordinates

- 1 world unit = 1 Earth radius (6371 km). The frame is the J2000 ecliptic, `z` north.
- Body and marker positions reach the GPU relative to the camera. An absolute position in float32 brings the jitter back; the same goes for moon orbits, whose points are relative to the planet.
- The default view compresses heliocentric distances (`compressHeliocentricRadius`) and halves the Sun. `trueScale` is 1:1, and the tour always runs in it.
- `body.R` is the bounding radius and `body.axes` the three semi-axes. Collision, near plane and zoom use `physicalRadius(body)`: for probes `R` only serves labels and picking.
- `body.flux` is the physical `1/r²`; `computeExposureTarget()` compensates for it. Changing one means recalibrating the other.
- Shadows use the Sun's true angular radius `U.misc.z`, never the display radius `U.sun.w`.
- The near plane moves (`updateNearPlane`): read `U.upv.w`, do not write 0.01. Depth is reversed: larger is closer.
- Surface longitudes are east positive from the IAU meridian. For retrograde Triton `surf()` flips the axes.

## Shaders

- `Uni` and `Body` are documented where they are declared, in `shader-lib.js`. A new uniform also needs `uniformFloats` (`gpu-buffers.js`) and `updateFrameUniforms()`; a change to the body record needs `writeBodyRecord()`.
- `kind` selects a surface in `surf()`. Read it with `kindOf(b)`: pipelines are specialised per kind (`sceneVariant()`). Bodies that share a kind are told apart by `seed`, so a new seed in `data.js` means a change in the shader.
- `fp` is the pixel footprint in body radii. Detail must fade with it (`fbmL`, `fbmC`, `ridged`); narrow thresholds on a single octave draw the noise grid.
- Light of the air (limb, sunset, dusk) uses `ndlSmooth`, the Sun's height without the relief: with `ndl` the slopes cut it into black patches at the terminator.
- No absolute floors on lengths: one unit is 6371 km, so `1e-4` is wider than a small asteroid. Scale them with the body.
- Compute derivatives before any `discard` or non-uniform branch. No `textureSample` in vertex shaders or inside `surf()`, which also runs in compute.
- Guard `pow` of a negative number, `normalize(0)` and `exp` of a large positive one: a single NaN spreads through the bloom as a black block.
- Do not interpolate `${}` inside a `/*wgsl*/` literal: the minifier stops at the nested backtick. The last line of an array with a `//` comment must close on a new line.
- `vnoise` must keep the order of operations of `hash13`: an algebraically equal form moves the clouds.
- Isolate a problem with `?dbg=`: `nosky`, `nostars`, `nobody`, `noglow`, `noring`, `noringpart`, `noorbit`, `nobelt`, `nopost`, `nobloom`, `noshadow`, `nocaster`, `nocloud`, `nomarker`, `nohiz`, `nobake`, `bakeview`, `nofield`, `novariant`, `face` (the sky cubemap's first face).

### Baked surfaces

- `surface-bake.js` stores static worlds (`BAKEABLE_KINDS`). A surface that depends on time, season, Sun or view must not be baked.
- `field-bake.js` stores slow noise fields (`FIELD_KINDS`). If you change a noise in `surf()`, `earthA()`, `jupiterBands()` or `saturnBands()`, change its twin in `fieldTexel()`; a test compares them.
- A frame never bakes more than `BAKE_TEXELS_PER_FRAME` texels, or a change of focus stutters.

## What each world needs

- **Sun** (`shader-sun.js`): `sunRegion()` is the only table of active regions, so spots, faculae and arches agree. In totality the glare is off and the corona has its true depth. Check `tour:59` after touching the occultation.
- **Sun behind something**: the glare is scaled by bodies and rings on the CPU (`sunGlareScale`) and by the measured disc on the GPU (`W_SUNVIS`).
- **Earth**: climate regions are fixed in latitude and longitude, the weather drifts in the cloud frame. Add fine cloud detail to `field`, not to `cov`. Real relief is in `EARTH_HIGHLANDS_DATA`.
- **Moon**: maria are rows of `MOON_MARIA_DATA`, 32 at most. No domain warp on craters.
- **Jupiter** (`jupiterBands()`): never add noise to the latitude, it folds the belts into zigzag ribbons. Move the clouds with `unwind()` (vortices) and `eddyStep()` (eddies, steps of 0.3 at most), then read their colour from `JUPITER_TINT`; a test measures the folds. The Great Red Spot's longitude (`lonF`) and `TOUR_FEATURES.grs` are the same formula. The footprint `fpa` grows with the shear of the jets: without it thin clouds break into beads.
- **Uranus and Neptune** (`iceBands()`): close-range cloud detail (`deck`, `eddyA`) is reduced; at full strength the surface seems to change on approach.
- **Pluto**: the centre of the heart also appears in `shots.js` and `TOUR_FEATURES.heart`. Keep the relief low.
- **Pluto and Titan haze** (`limbHaze`): a continuous function of height, no shells. Pluto's layers are a ripple of a few percent.
- **Saturn's rings**: the profile is in km in `rings.js`; moving an edge also affects the radii in `W_RING` and `ring` in `data.js`. `W_RING` shades several rays per pixel and averages the light, never the optical depth. The near sheet (`nearA`, `nearC`) and `ringSheetPresence()` are the same formula.
- **Ring particles** live in the body's rotating frame. Spokes use `ang` as it is; Keplerian features subtract their own rate.
- **Irregular bodies**: `bodyShape()` stays inside the ellipsoid. If its largest amplitude changes, update `solidRadius`.
- **Comets**: `perihelia` in `data.js` ties the orbit to real dates. Orbits with e ≥ 1 are open and must not be closed. The tails are sums along their length (`ION_STEPS`, `DUST_PUFFS`): the point of a tail nearest to a ray jumps from one end to the other and cuts dark holes.
- **Orbit lines** are bent onto the body by `anchorPath()`; never draw one without its `pin`. A moon moved by a theory needs the same theory in `moonTheory()`.
- **Heliosphere**: `outerContext()` (shader) and `heliosphereRegion()` (HUD) describe the same shapes.

## Adding a body

1. `data.js`: radius, axes, pole, rotation, elements, seed, metadata; `ATMO` and `ring` if needed. The order of `BODY` matters, some indices are hard-coded.
2. Shaders: `surf()`, then `W_GLOW` and `W_RING` if it has an atmosphere or rings.
3. `i18n.js`, picker group, an entry in `SHOT_POSES`.
4. Tests for elements, pose and names.
5. The number of worlds (and of moons or probes) in `README.md`, `template.html`, `i18n.js`, `docs/TECHNICAL.md` and `docs/CONTROLS.md`; `test/docs.test.mjs` checks them.

## Interface

- Markup and CSS are in `template.html`; buttons are wired with `bindButton()` in `keyboard.js`.
- A new key or link parameter goes into `docs/CONTROLS.md` (and a key into `keys` and `tips` in `i18n.js`), a new `?dbg=` switch into the list under Shaders. `test/docs.test.mjs` compares them with the code.
- Keep the text plain: the name of a thing, a measurement, a verifiable fact. No exclamation marks, punchlines or invitations.
- Never read layout (`clientWidth`, `getBoundingClientRect`) in the frame loop. Sizes come from `viewCssWidth`/`viewCssHeight` and `ResizeObserver`s. Write to the DOM only when something changed (`setText`, `setHtml`).
- Keep `aria-*` attributes, visible focus, 44 px touch targets and `prefers-reduced-motion`.
- The menu, photo mode and the tour fade the HUD out (`hudHidden()`); `applyBodyClass()` also makes it inert, because its buttons take pointer events even when transparent.
- Phone rules apply below 680 px of width or 480 px of height. A new HUD row also moves `.pop`, `#card` and `#map`.
- Outside macOS the texts say `Alt` for fast flight (`BOOST_KEY`), because `Ctrl+W` closes the tab.

## Camera

- Fly-tos (`createTravel`) follow a curve that avoids the Sun and end at rest. `window.__travel(from, to, step)` measures one.
- Wheel and right-drag go through `queueZoom` and `queueOrbit` and are applied in `updateGlide()`.
- Teleports call `settleWorldForTeleport()` first: positions carry the light time of the previous camera, and fast moons would jump on the next frame.

## Tour

- `TOUR_KEYS` is written in musical beats; `buildTourPlan()` computes the clock and hides the waits inside the flights. Something new appears at least every 15 s and the total stays between 170 and 225 s.
- A command that moves the camera or opens a panel calls `stopTour()` before anything else: it restores the user's date and scale.
- `cut: true` is a cross-dissolve. Nothing is averaged across it, and the date may jump.
- The pose filter samples fixed instants (`k · TOUR_GRID`). Samples that follow `t` make the speed ripple.
- In flight the pose is averaged about both worlds, weighted by distance (`tourFlightShare`). `plan.departures` freezes the world left behind but keeps a moon's orbital velocity.
- After a change run `window.__tourPlan(1/60)`: between two frames the rotation must not change by more than about 2 °/s, and it stays below about 70 °/s. It measures rotation only, so also check the position and size of the worlds in view.
- For a flight to a moon of the same planet, `arrive.moon: [id, azimuth]` picks a date on which the camera turns little.
- Coordinates in `TOUR_FEATURES` must match `surf()`, and caption numbers must match what is on screen that day.
- The Sun and Mercury are shown whole. A shot heavier than the others declares `cost`, its GPU time per pixel over that of an ordinary shot: a ratio between two `tour:<t>` poses in `tools/bench.mjs`, never a time. `updateTourResolution()` learns on the viewer's machine how much each cost must be reduced, if at all.
- Resolution changes only under a cut or at mid-flight, and before `renderFrame()`, because resizing clears the canvas.
- Firefox compiles pipelines on the GPU thread and freezes the image. `warmSceneVariants()` compiles the tour's shaders in advance, from the title screen. Test there too, with a cold cache and a real window.

## Performance

- The goal is 60 fps on the viewer's machine; the adaptive controllers in `main.js` hold it from frame pacing and `gpuDrainMs`. Judge a change by the ratio between two builds on the same machine (`tools/bench.mjs`), not by absolute times.
- The GPU clock varies, so compare the minimum over several runs, alternate the two builds, and close other programs that use the GPU.
- Bodies write `frag_depth`, so a hidden world costs as much as a visible one; `occluderDistance()` discards it early.
- Shadows are evaluated only where they matter. Do not move them into `select()`, which evaluates both sides.
- `resizeRenderer(true)` recreates every target: never call it to animate the resolution.
- To lighten a scene reduce the pixels: `perfDetail` saves little.

## Checking a change

- Look at two or more headless poses for a visual change, and at the page in a browser for the interface. `SHOT_POSES` has 100 poses; `tour:<t>` renders the tour at second `t`.
- Useful hooks: `__info()`, `__dbg()`, `__day(iso)`, `__place(id, a, b, c)`, `__look(yaw, pitch, fov, x, y, z)`, `__ring(r, h)`, `__anim(s)`, `__sunVis()`. Call `__day` before `__place`.
- CI runs the tests, the build check and `npm run wgsl`, not the screenshots: its runners have no GPU. naga does not check the uniformity of derivatives in fragment shaders; Tint does.

## Publishing

- A push to `main` runs the tests and deploys `index.html` to GitHub Pages (`pages.yml`), which also makes the link-preview addresses absolute. If those tags change in the template, update its `sed` commands.
- `build.mjs` puts `LICENSE` and `THIRD_PARTY_NOTICES.md` at the top of the page, as the licence of `astronomia` requires, right after `<meta charset>`: the encoding must be declared in the first 1024 bytes. They cannot contain `--` followed by `>`.
- The page carries a Content-Security-Policy with the hashes of its one inline script and stylesheet, computed by `build.mjs`. Nothing else runs or loads: no `eval`, fetches, workers, `style` attributes or inline event handlers (`element.style` is allowed). A test lists what it forbids and replays the `sed` of `pages.yml` on the hashes.
- Gallery photos are `__photo()` shots scaled to 1600×900, taken with `?shot=1&dbg=nohiz` and `__photoMode(true)`. Without `nohiz` the depth of field doubles the subject's edges.
- The README gallery is a one-row table. The `&numsp;` spaces keep the photos wide so that GitHub scrolls it.
