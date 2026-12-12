# Solaris

![WebGPU](https://img.shields.io/badge/WebGPU-Procedural-ffb765?style=flat-square&labelColor=08090c)
![Zero Assets](https://img.shields.io/badge/Assets-Zero_External_Files-6ee7ff?style=flat-square&labelColor=08090c)
![Single File](https://img.shields.io/badge/Build-Single_HTML_(372_kB)-eae6df?style=flat-square&labelColor=08090c)
![License: MIT](https://img.shields.io/badge/License-MIT-9b948a?style=flat-square&labelColor=08090c)

An ultrarealistic, zero-asset procedural solar system rendered in WebGPU and shipped as a single self-contained HTML file ([index.html](index.html)).

Every world, ring system, atmosphere, asteroid belt, galactic Milky Way backdrop, and ambient soundtrack is synthesized directly from mathematics and JPL Keplerian orbital elements — no external textures, 3D meshes, audio files, or runtime dependencies.

Full point-by-point conformance audit: [AUDIT.md](AUDIT.md).

![Saturn in Solaris — procedural Cassini ring optics, shadows, and ringshine](assets/preview.png)

## Gallery

| Earth | Jupiter | Neptune |
| :---: | :---: | :---: |
| ![Earth](assets/earth.png) | ![Jupiter](assets/jupiter.png) | ![Neptune](assets/neptune.png) |
| **Mars** | **Venus** | **Solar System Orrery** |
| ![Mars](assets/mars.png) | ![Venus](assets/venus.png) | ![Solar System Orrery](assets/orrery.png) |

## Quick Start & Deployment

### 1. Run Locally
- **Direct open (Chrome / Edge):** open [index.html](index.html) directly in a WebGPU-capable browser.
- **Local server (recommended for all browsers):**
  ```sh
  python3 -m http.server 8080
  ```
  Then open `http://localhost:8080/`.

### 2. Deploy to GitHub Pages
A ready-to-use GitHub Actions workflow is included at [.github/workflows/pages.yml](.github/workflows/pages.yml). In your GitHub repository **Settings → Pages**, set **Source** to **GitHub Actions** — every push to `main` automatically runs tests, verifies the build, and publishes `index.html` and `assets/preview.png`.

### 3. Browser Support
Solaris requires **WebGPU**:
- **Chrome / Edge 113+** (macOS, Windows, Linux, Android)
- **Safari 26+** (macOS, iOS)
- **Firefox** (with WebGPU enabled)

## Features

- **66 tracked worlds & spacecraft**: The Sun, 8 planets, 5 dwarf planets (Pluto, Ceres, Haumea, Makemake, Eris), 3 main-belt asteroids (Vesta, Pallas, Hygiea), Comet 1P/Halley and the great comets Hale-Bopp (1997) and NEOWISE (2020) (with anti-sunward dust & ion tails, activity scaled by nucleus size), the three interstellar visitors 1I/ʻOumuamua, 2I/Borisov and 3I/ATLAS on their real unbound hyperbolic orbits (JPL SBDB elements, open paths on the map), 38 tracked moons (including the irregular Phoebe, Hyperion, Nereid, Proteus, Caliban, Sycorax and the other Uranian/Neptunian irregulars, with elliptical orbits and the Pluto–Charon external binary barycenter), and 5 historic spacecraft (ISS, Hubble, JWST, Voyager 1 & 2, propagated from JPL Horizons state vectors at 2026-12-04: Earth-centred two-body for the LEO telescopes, a rotating L2 halo anchor for JWST, and linear interstellar tracks for the Voyagers, which before that fly their real 1977–1989 sequence: Earth, Jupiter, Saturn, Uranus and Neptune, each passed at the recorded closest-approach distance on the encounter day). The eight major planets use truncated **VSOP87D** heliocentric series (the coefficients are compiled into the single file, not a texture/data file); the Moon uses ELP2000, the four Galilean moons use the Meeus ch. 44 theory, the seven tracked inner Saturnian moons use the Meeus ch. 46 theory, and the irregular moons use JPL Horizons osculating elements at 2026 propagated with mean periods. Pluto, dwarfs, asteroids and Halley keep JPL J2000 elements, with IAU 3D poles.
- **Analytic ellipsoid impostors & procedural phenomena**: Exact ray–ellipsoid intersection in WGSL (`W_BODY`) with planetary oblateness, irregular small bodies (Phobos, Deimos, Hyperion, Proteus, Halley, Vesta and the small irregular moons) ray-marched as true lumpy shapes with their own silhouette, self-shadowing and ragged terminator, Hyperion's sponge-like pitted surface, Earth 3D parallax clouds, seasonal sea ice with the Arctic decline since 1979 (the September pack ~40 % smaller by 2020, shrinking further after), night-side city lights that follow the era (dark before electrification, metropolises first, towns later), night-side lightning, meteors whose rate follows the IMO shower calendar (Perseids, Geminids …) and peaks on the morning side — the info card names the shower in progress and its ZHR — & polar aurorae (ovals centred on the geomagnetic poles, widening and brightening in geomagnetic storms that come more often near solar maximum), Saturn's north polar hexagon and both polar hurricanes, Jupiter's Oval BA history (three white ovals from 1940, merged by 2000, red since late 2005), the Shoemaker-Levy 9 impact scars on Jupiter (July 1994) and the dark band they left, Jupiter's South Equatorial Belt fading to white and reviving in a dark outbreak (1989–90, 1992–93, 2009–10), Neptune's short-lived dark spots on their observed dates (Voyager's Great Dark Spot 1988–94, NGDS-32, SDS-2015, NDS-2018), Neptune's bright clouds following the solar cycle two years late (almost gone around 2019–2022), Saturn's Great White Spots on their real dates (1876, 1903, 1933, 1960, 1990, 2010: the head erupts, its wake rings the planet in ~2 months and the leftover band fades over years), seasonal colour on the giants (Saturn's winter hemisphere turns azure as Cassini saw it in 2004–2009; Uranus's bright polar hood sits over whichever pole has summer), Jupiter/Saturn differential zonal winds & aurorae, Io's paterae with faint night-side hot spots, real surface geography for Earth, the Moon, Mars, Mercury, Pluto and the Galilean moons (computed from coordinates, no textures), IAU prime meridians and tidally locked moons, Enceladus south-polar cryovolcanic plumes, Titan's blue detached haze layer floating above the orange main haze, Earth's noctilucent clouds (83 km, polar summer twilight), Pluto's layered blue tholin haze (New Horizons), Triton's pinkish southern cap with dark north-east wind streaks and the dimpled cantaloupe terrain of Bubembe Regio (Voyager 2), solar prominences, and a `2048×1024` signed-distance Earth land/bathymetry map.
- **Saturn's ring system as measured optics, not a texture**: `ringDensity` returns the true normal optical depth (`D 0.006–0.04`, `C 0.09–0.23`, `B 1.2–3.2`, Cassini division `0.05–0.08`, `A 0.4–0.8`) from the Cassini UVIS/RSS radial profiles, with the Colombo, Maxwell, Bond, Dawes, Huygens, Encke and Keeler gaps, the Titan/Maxwell/Pan ringlets, A-ring spiral density waves, the braided F ring and transient B-ring spokes. The slab reflectance/transmittance come from a runtime **doubling/adding LUT** (32×64 samples over optical depth and single-scattering albedo, R+T≤1); a second runtime **non-axisymmetric 3D Monte Carlo LUT** (64×24×12×96 backward photons, B-ring spokes, braided F ring, stratified first collisions, all lateral orders) supplies the ring-on-ring shadow at grazing solar elevation. An opposition surge, a forward-scattering lobe and a planet-shine/ring-shine term complete the model, so the C ring stays translucent, the B ring saturates, and the ansae brighten near a ring-plane crossing. Four LOD-faded radial octaves give the banded look at every zoom, and the whole profile is shared with the shadow ray.
- **Ring shadows and ringshine**: the ring shadow on the planet averages *transmittance* over the solar disc with the exact circle-overlap visibility, and is sampled from the same optical-depth profile, so the Cassini division and the Encke/Keeler gaps cut bright arcs through the shadow band; the planet's own ellipsoidal shadow falls on the rings with a solar-disc penumbra. Ring particles are embedded in the local optical depth (self-shadowing from the runtime LUT), the globe occludes the far ring, and the ring edges fade over one pixel. At low solar elevation the finite slab integrates the radial optical depth across the adjacent rings, producing ring-on-ring shadows (see the `saturnequinox` pose). The rings then light the hemisphere that faces them — the night side of a ringed giant is never black — and the light they scatter inside their own shadow band fills it in.
- **Physically based surface scattering**: every world uses a class-appropriate BRDF instead of plain Lambert — airless regolith (Moon, Mercury, Io, asteroids, icy moons) uses Lommel–Seeliger with a Hapke opposition surge, so the full Moon reads flat and a crescent becomes a thin bright arc; gas and ice giants use Lambert with a class-appropriate limb darkening (Saturn's haze deck is the most strongly darkened, as in the Cassini phase curves); clouds forward-scatter. Water keeps a Fresnel sun glint.
- **Rayleigh + Mie atmospheres**: the raymarched atmosphere integrates per-channel extinction derived from each world's tint (`1/lambda^4` scaling gives Earth the real vertical optical depths, ~0.03/0.10/0.30 in R/G/B), with a Henyey–Greenstein aerosol lobe, a Chapman-style airmass on the sun ray (so the terminator reddens from first principles), solar-disc penumbrae, ring shadowing, night-side airglow, and a flux-conserving exponential scale height. Results: a bright blue Earth limb, an orange Titan haze, a thin Mars limb, and no faint haze washing out the day side.
- **A living star**: the Sun is shaded with two-term limb darkening, jittered-cell granulation, and the real activity record (solar cycles 5–25 from the SILSO sunspot series, so 1958 is crowded with spots, the Dalton minimum and 2008–09 are almost bare; the info card gives the sunspot number, and on the giants a Weather row names the dated storms on view) — sunspots appear in active regions, migrate equatorward (butterfly diagram) and vanish at minimum, and the corona and Earth's aurora follow the same record — plus a corona that follows the same cycle: flattened into equatorial wings with polar plumes at minimum, round and brighter at maximum. Planetary cloud decks advect with latitude-dependent zonal winds (Jupiter and Saturn shear, Venus super-rotates retrograde in 4.2 days), and named features such as the Great Red Spot drift relative to System III; the Spot also shrinks with the date, from ~40,000 km in the 1880s and 23,300 km at Voyager to ~14,000 km today, turning from an oval into a circle. Saturn gets its own deck: a latitude profile built from the Cassini belt/zone nomenclature (EB, TZ, TropB, NTB, NPB, NPZ at 10/20/30/38/47/55/65/75°) tinted in true colour, sheared by twenty jets, and textured by three shear-aligned filament layers whose contrast is preserved at every zoom by `fbmC` (a zero-mean filtered fbm that does not bias a faded octave into a flat offset).
- **Physically inspired lighting details**: volumetric raymarched atmospheres with eclipse and ring shadowing, analytical ring planes (Saturn, Uranus, Neptune, Jupiter gossamer) with forward/backscatter — Neptune's four rings at Voyager's radii, with the Adams ring's Fraternité and Égalité arcs co-rotating at 820.1185°/day — directional planetshine & ringshine, a twilight haze that softens the terminator of every giant instead of clipping it to black, class-appropriate limb darkening (Saturn is the most strongly darkened), copper-red lunar eclipse shadows, exposure-aware HDR bloom (`W_PRE`), selectable ACES / AgX / Khronos PBR Neutral tone mapping (`?tone=` or `J`), zodiacal light, and a Milky Way + Deep Sky (Andromeda M31, Orion M42, Pleiades M45) cubemap (`W_SKYBAKE`). The galaxy is baked and mip-filtered entirely in compute shaders into an rgba16float cubemap; the 8,777 naked-eye stars of the Yale Bright Star Catalogue (public domain, packed by `tools/stars.mjs`) moved by their proper motion to the simulated epoch, plus a synthetic sky fainter than V 6.7, are drawn as native-resolution, spectrally coloured PSFs whose glare halo grows with brightness, with diffraction spikes (`W_STARS`). Earth's pole precesses (IAU pole of date), so Polaris drifts off the pole over the centuries.
- **Ring and belt particles**: An instanced Keplerian particle pass (`W_RINGPART`) adds shadowed, lit ring boulders to Saturn, Uranus, Neptune and Jupiter's gossamer rings; the main belt, Jupiter Trojans and Kuiper belt are GPU-solved with spectral-class colours, Kirkwood gaps and collisional families (`W_BELT`). Belt members use inverse-square solar irradiance and flux-conserving sub-pixel splats: the Kuiper belt fades instead of accumulating into a bright rectangular wall. When the system is seen from outside, a sparse sample of grains is also drawn as map ink (like the orbit lines), so the belts read as swarms of separate objects; orbit lines are anti-aliased, colour-coded and brightest just behind their body. The three named asteroids (Vesta, Pallas, Hygiea) are triaxial ellipsoid bodies with real axis ratios, as are Phobos, Deimos, Haumea and Halley; close-up small bodies add a procedural radial displacement that carves the actual silhouette instead of relying on bump mapping alone. Trojan clouds are clustered around L4/L5 and main-belt eccentricities are capped so the swarm stays between Mars and Jupiter. Ring, belt and Kuiper instances are compacted by a compute frustum-culling pass and drawn indirectly.
- **What the eye would see**: light-time correction (each planet's system, moons and spin included, is shown where it was when its light left, t − d/c from the camera: Jupiter seen from Earth lags 35–50 minutes); worlds too small to resolve shine as stars at their true apparent magnitude (geometric albedo, distances, phase law, Saturn's ring term), so from Earth Venus outshines Sirius and the Galilean moons are 5th-magnitude dots; camera and eye glare around the Sun (hexagonal lens ghosts, ciliary corona, lenticular halo).
- **Close approach to small worlds**: the near plane shrinks with the gap to the nearest surface (powers of two below 64 km) and the collision margin scales with the body, so the camera can hover a few kilometres over Phobos, Deimos, a comet nucleus or ʻOumuamua instead of stopping 127 km away.
- **Seasons and weather of other worlds**: Mars has a cloud season, a dust season and the planet-encircling storms of 1971, 1977, 2001, 2007 and 2018 that hide the whole surface: in northern summer (Ls 40–140) the aphelion water-ice cloud belt and afternoon orographic clouds over Olympus Mons and the Tharsis Montes; around perihelion (Ls 180–330) the column dust roughly triples, thickening the limb haze and veiling the dark albedo features in butterscotch. Earth's night lights follow ~125 metropolitan areas and the settled regions between them (dark deserts, rainforest, taiga), switch on at civil dusk and read as a continuous glow from afar; snow cover, sea ice and vegetation follow the date. The Moon librates in latitude by Cassini's laws. The Great Red Spot drifts west in System III at its measured rate (JUPOS). Io shows 24 catalogued volcanoes with their lava, red sulphur and white SO₂ plume rings, and the umbrella plumes of Pele, Tvashtar, Prometheus and Masubi. Saturn's B-ring spokes appear near equinox, dark in backscatter and bright in forward scatter. Halley reaches perihelion on its real dates; its activity rises as r⁻⁴, with a curved dust tail, a streaming ion tail and a green coma. The info card gives each tilted world's season in its northern (IAU) hemisphere and the latitude where the Sun stands overhead (Uranus: northern spring, Sun at 71° N in 2026), the Moon's phase as seen from Earth, and the meteor shower in progress on Earth.
- **Signature craters of the small moons**: Phobos's Stickney (9 km on an 11 km moon) with its bluer floor and broken groove chains, Mimas's Herschel with its central peak, and Vesta's Rheasilvia and Veneneia basins with the Divalia Fossa troughs ringing the equator, at their IAU coordinates (shared `namedBasin()` profile, also used for Ceres's basins).
- **Dwarf planets as their own worlds**: dark Ceres with Occator's Cerealia and Vinalia Faculae, Ahuna Mons, Kerwan/Urvara/Yalode and blue-rayed Haulani at their Dawn coordinates; Eris uniformly frost-white (albedo 0.96); Makemake bright and tholin-tan; Haumea's crystalline ice, dark red spot and its narrow ring at 2,287 km (2017 occultation).
- **Lightning on Earth's night side**: storm cells crowd the ITCZ, which follows the Sun through the year, three times denser over land than sea (LIS/OTD climatology), and their flashes light the cloud tops from below. Jupiter's night side flickers too, mostly poleward of 40° and more in the north, as Juno found.
- **Zodiacal light and gegenschein** integrated along every view ray through the COBE/DIRBE interplanetary dust cloud (Kelsall 1998 density, Hong 1985 phase function) from the camera's true position: a warm cone along the ecliptic toward the Sun from Earth, fading ~400× by Jupiter and gone beyond.
- **Phone-first touch controls**: one finger orbits the selected world, pinch zooms, two fingers look around; in the cinematic tour a swipe skips to the next sight and a tap hands you the controls. The flight pad appears only in free view, and the minimap starts hidden on narrow screens so the clock stays readable.
- **Sonified space instead of arbitrary music**: space carries no sound, so each world plays the voice its spacecraft data really has, fading in as you approach: the Sun's helioseismic p-mode hum, Earth's whistler-mode chorus and whistlers, Jupiter's decametric radio bursts (more frequent at Io's emission phases), Saturn's kilometric radiation pulsing with its rotation, and Voyager's plasma tones beyond the heliopause, over a quiet drone and solar-wind bed.
- **Stable brightness at every range**: exposure is driven only by the focused body's physical incident irradiance, never by whether the Sun happens to be inside the frame. Auto-exposure is the inverse of the inverse-square solar flux, so inner and outer worlds share a usable photographic range without pretending that Neptune receives as much light as Mercury. Sub-pixel ring particles and belt members conserve flux.
- **Zero texture files, stable frame time**: single-sample rendering by default, with anti-aliasing built into body limbs, orbit lines and point sprites (screen-space FXAA with `?fxaa`, 4× MSAA with `?msaa=4`), no runtime image fetches, and a fixed 1600×900 high-quality pixel budget. Dynamic resolution is enabled by default on the high preset (deferred target destruction avoids the old black flash; `?noadaptive` disables it). Saturn's shadow-ray optical depth is a 4096-sample LUT generated in memory at boot, not a texture file.
- **Ephemeris-anchored moons**: the Moon uses a truncated ELP2000-82B/Meeus lunar theory, a true tidally-locked rotation and the real node/perigee regression, so the solar and lunar eclipse bookmarks actually line up; the Galilean moons use the Meeus ch. 44 satellite theory and the seven tracked Saturnian moons use the Meeus ch. 46 theory, converted geometrically from sky-plane coordinates into parent-relative ecliptic offsets. J2000 reference tests against JPL Horizons put the Galileans within ~9,400 km (0.5%), the Saturnians within ~9,800 km (0.3%), and the Uranian moons/Charon within ~1,900 km; Triton is within ~14,000 km after its retrograde node fit. Enceladus' plume peaks at apoapsis; the remaining irregular moons and spacecraft remain illustrative.
- **Besselian-equivalent eclipse predictor**: `eclipse.js` builds the Sun-Moon shadow axis from the geocentric ephemerides, finds greatest eclipse by minimising the axis distance to Earth's centre, and evaluates WGS84 topocentric circumstances (magnitude, obscuration, total/annular, contacts and central duration). It reproduces the 2026 and 2027 NASA greatest-eclipse latitudes/longitudes to under a degree and central durations to a few seconds; `window.__eclipsePredict(iso)` exposes the full result, `window.__eclipsePath(iso)` the complete central-line/limits/width/duration table, and `eclipse27` is a verification pose.
- **Precision-safe close approach**: Planet, ring, atmosphere, shadow-caster and sun uniforms are uploaded in camera-relative space, with the absolute camera origin supplied separately to orbit/belt/marker shaders. This removes float32 quantisation jitter when skimming a planet surface.
- **Planetarium tools, temporal AA & reactive audio**: Searchable 66-world picker (`Tab` / `Ctrl` or `Cmd` + `K`), scientific info card (`I`), astronomical event bookmarks (chronological; some arrive with a view: the Venus and Mercury transits seen from Earth against the Sun, the Voyager flybys facing the planet, the Pale Blue Dot from Voyager 1, Apollo 8's Earthrise over the lunar horizon, eclipses with the Moon's shadow on Earth, Mars at opposition, the edge-on rings of 2025, the great comets from Earth), date jump & reverse time, telescopic variable FOV (`Z`/`X`/`C`), 1:1 true scale mode (`V` or `?scale=true`) with a persistent scale badge, right-drag orbit that coasts on after a flick, a mouse wheel that eases in and zooms toward the point under the cursor, a `G` six-degree-of-freedom free view (no reference world, `Q`/`E` roll), a camera speed limit (Earth to Neptune in about six seconds), curved fly-tos (an arc that leaves the old world and clears the Sun, handing over to an exponential approach whose bearing turns evenly; the view turns by quaternion slerp and arrives at rest), Photo Mode (`F`), PNG snapshot (`K`), one-click shareable view links (`Share`), interactive 2D orrery minimap (`N`), URL `?date=` + `#world` deep-linking, and context-reactive procedural Web Audio ambience with UI confirmation ticks. Optional `?taa=1` adds Halton-jittered temporal supersampling with depth-aware camera reprojection, translation+rotation body, belt-particle and lunar-orbit motion-vector passes, neighbourhood clamping and edge rejection; it forces 4× MSAA so the multisampled depth can be read directly. A skip link, ARIA live status, keyboard shortcuts, focus restore, high-contrast mode and 44 px touch targets cover the main accessibility paths; the cinematic tour announces every shot and the picker/events play confirmation ticks. A default p95-aware detail/resolution ladder trims shader octaves and ring/belt counts, then the internal pixel budget, before a deferred target resize; `?noadaptive` disables it. `?native60` selects the native-resolution 60 fps preset: single-sample rendering instead of 4× MSAA, full detail, and the detail governor (measured whole-frame GPU p95 11.21 ms non-headless / 13.17 ms headless at 1600×900). SSAO is available with `?ssao=1` (depth-reconstructed normals), and bloom is now a compute prefilter/downsample chain; ring optical depth reads the runtime 4096-sample LUT instead of re-evaluating the procedural tau per pixel, and the high preset uses a 12-step atmosphere, 26k ring boulders, 3-level bloom and a half-resolution Hi-Z updated every other frame. Photo mode saves a true 4K still (8K with `?snap8k`), offers Mono/Warm/Cool filters (`U`), velocity-based motion blur, compute-resolved depth-of-field, chromatic aberration and a lens starburst, plus selectable ACES/AgX/PBR Neutral tone mapping; `?histogram=1` enables compute-histogram auto-exposure. Ring boulders get their Keplerian positions from a compute update pass and are frustum-culled into indirect draws; solid bodies add a crater ambient-occlusion term that darkens floors without touching direct sunlight; a half-resolution Hi-Z depth pyramid adds hierarchical occlusion culling for the same instances, reprojected through the previous camera basis.

## Scale & Ephemeris Model

- **Unit scale**: `1` world unit = `1` Earth radius (`6371 km`).
- **Body & moon scale**: Planet radii use triaxial `[equatorial, equatorial, polar]` axes (equatorial for the gas giants), and moon orbital radii are to true relative scale. The Sun is drawn at `0.5×` its true relative radius in cinematic mode so inner orbits remain separable.
- **Cinematic scale**: Heliocentric distances follow `1300 × r_AU^0.6`, compressing outer-system distances to keep the solar system navigable while preserving heliocentric directions, orbital inclinations, axial tilts and planetary phases. This is a navigation mode, not a 1:1 physical view; the HUD says `CINEMATIC`.
- **True scale**: `V` (or `?scale=true`) switches to real heliocentric distances with a `1:1` HUD badge and a true-size Sun. Use the target picker, `Z/X` telescope FOV and right-drag orbit to navigate the real geometry; free flight is much faster in 1:1, ramps up while a movement key is held, and `Ctrl` (or `Alt`) adds a fast boost.
- **Cinematic tour**: chosen from the start screen (or `Y`), one continuous four-minute journey outward from the Sun — Mercury crossing the solar disc, Venus and its backlit atmosphere, Earth with the Moon's shadow on the Sahara, a descent to the ground in Chad for the **total solar eclipse of 20 March 2034** (horizon, tilt up to the corona, diamond ring, rise back to orbit), Earth's city lights, a pull-back to watch the Moon circle it, Earthrise over the lunar horizon, Mars, Jupiter's Great Red Spot with a dolly-zoom arrival, Io, Saturn's sunlit rings, a dive into the A ring where the sheet dissolves into individual boulders and an eclipse behind the planet, Enceladus, Uranus, a crescent Neptune, Pluto and a finale over the whole system. The tour flies at true 1:1 distances (the scale you had is restored afterwards) and, once it ends, returns to the title screen. Worlds are framed at a respectful distance; transitions are vertigo dolly zooms, horizon reveals and orbital pull-backs rather than plain flights. The camera flies curved paths with exponential approach and departure, orientation is blended with quaternions (unwrapped so it never flips) and the pose is log-polar Gaussian filtered, so there are no cuts; the clock is precomputed around the eclipse (features face the camera on arrival, the Moon is at the right phase for Earthrise). A synthesized orchestral score (strings, ostinato, brass swells, choir, timpani, risers on every arrival, hall reverb; no audio files) follows the intensity of the journey and the ambience ducks under it. Buttons at the top set the speed to 0.5×, 1×, 2× or 5× (`1`–`4`); at 5× captions and labels disappear. Captions, letterbox, fades and labels follow the journey; framing adapts to narrow and portrait windows. `←`/`→` jump between worlds, `Esc` or any input ends it.
- **Baked surfaces**: the surface of the focused static world (Mercury, the Moon, Pluto, the icy and rocky moons, dwarfs and asteroids) is evaluated once into a mip-mapped cubemap by a compute pass that runs the very same `surf()`; the body pass samples it while a pixel spans more than a texel (Moon at mid range: 10.2 → 4.2 ms GPU) and hands back to the procedural surface close up. Weather, seasons, volcanism and the giants stay procedural. `?nobake` disables it, `?dbg=bakeview` tints the baked texels.
- **Smooth labels and steady frames**: world labels are re-placed every frame from one shared projection, without reading layout, so they stay glued to moving planets and moons at any time rate; the surface bake is split into row bands that never exceed its per-frame budget, so changing focus does not stutter; shadow rays (eclipse casters, ring shadows) are skipped where their light is multiplied by zero, and Saturn's ring shadow reads only its LUT.

## Controls

| Input | Action |
| :--- | :--- |
| `W` `A` `S` `D` | Fly forward / back / strafe |
| `E` / `Q` | Ascend / descend (roll in free view; `Space`/`Shift` always move up/down) |
| `Shift` / `Ctrl` (`Alt`) | Speed boost / fast flight (holding a key also ramps up to 3×) |
| Mouse / Touch drag | Look around (click canvas on desktop for pointer lock, or drag) |
| Right-drag | Orbit around the focused world |
| Touch fly pad | On coarse pointers: forward/back/left/right and ascend/descend |
| `Scroll` / Two-finger pinch | Dolly toward / away from the focused world |
| `1` – `9`, `0` | Travel to Sun, Mercury … Neptune, Pluto (repeat key to cycle through moons) |
| `Tab` | Open searchable picker for all 66 worlds & spacecraft |
| `[` / `]` | Travel to previous / next world |
| `R` | Recenter camera on focused world |
| `G` | Free view: fly with no reference world, mouse turns about the camera's own axes |
| `Y` | Start / stop the cinematic tour (one continuous journey; `←`/`→` jump between worlds, `1`–`4` speed 0.5×/1×/2×/5×, `Esc` or input ends it) |
| Click label / minimap | Travel to clicked world |
| `\` | Toggle smooth cinematic orbit of focused world |
| `+` / `-` / `,` / `.` / `P` / `T` | Speed up / slow & reverse (up to 10 yr/s) / pause / jump to real-time Now |
| `Z` / `X` / `C` (`Alt+Scroll`) | Telescopic FOV zoom in / out / reset 50° |
| `O` / `L` / `N` / `I` | Toggle orbits / names / orrery minimap / scientific info |
| `F` / `K` / `U` / `J` / `V` | Photo Mode (hide HUD & show capture bar; `K` saves 4K/8K PNG inside Photo Mode) / cycle photo filter / cycle tone mapping / toggle 1:1 true scale |
| `Share` button | Copy a link that reproduces the view: world, camera position and direction, date, time rate, scale, FOV and toggles (the address bar also follows the view) |
| `Ctrl` / `Cmd` + `K` | Open the searchable command palette (world picker) |
| `H` / `M` / `Esc` | Toggle telemetry HUD / mute audio / 1st `Esc` unlocks cursor for HUD menus, 2nd `Esc` opens or resumes Title Screen |
| URL hash (`#saturn`, `#vesta`) | Deep-link directly to any planet, dwarf planet, asteroid, comet, moon, or probe |
| URL query | `?date=2026-08-12T17:47:00Z` simulation date, `cam`/`look`/`speed`/`fov`/`orbits`/`names`/`map`/`info`/`follow` shared-view state, `?q=high` (`medium`, `low`) detail preset, `?scale=true` true 1:1 distances, adaptive resolution (default on high; `?noadaptive` disables), `?perf=1` GPU timestamp telemetry, `?histogram=1` compute auto-exposure, `?tone=agx` (or `pbr`) tone mapping, `?native60` FXAA native-resolution 60 fps preset, `?render=1600x900` forced profiling resolution, `?snap8k` 8K photo snapshot, `?nobake` procedural surfaces only, `?dbg=nosky,nobody,nocaster,…` debug passes, `?shot=1` headless verification mode |

## Repository Structure

The source is intentionally authored as small, single-responsibility files that
share one scope at build time. `build.mjs` concatenates them in dependency order
and emits a classic `<script>`, so the shipped artifact stays a single file that
also works when opened directly from disk (no module loader, no CORS fetch).

```text
index.html             Self-contained production build
LICENSE                MIT license
assets/                Showcase renders and Open Graph preview image
.github/workflows/     CI (tests + staleness check) and GitHub Pages deploy
source/
  build.mjs            Concatenates src/*.js in dependency order into index.html
  package.json         Build, test, check and screenshot scripts
  template.html        HTML shell, UI styles, and HUD markup
  src/
    # Foundations (pure, testable)
    quality.js         Detail presets (?q=high|medium|low) and feature budgets
    constants.js       Earth radius, AU, speed of light
    math.js            Scalars, RNG, 3x3 orientation math, display scale
    time.js            Simulation clock, clamping, date/time parsing & formatting
    kepler.js          Kepler solver, JPL elements, vis-viva speed
    lunar.js           Truncated ELP2000/Meeus lunar theory
    vsop87-data.js     Truncated VSOP87D coefficient tables
    vsop87.js          VSOP87D evaluator
    moon-ephemeris.js  Galilean Meeus theory + sky-plane conversion
    saturnian.js       Meeus Saturnian moon theory
    eclipse.js         Besselian-equivalent solar-eclipse predictor
    data.js            Physical constants, planets, moons, probes, metadata
    events.js          Astronomical event bookmarks
    i18n.js            English UI dictionary
    app-state.js       Camera, view flags, time controls, exposure
    dom.js             DOM shell, loading bar, toast, fatal-error UI
    gpu.js             WebGPU device, shader modules, pipeline factories

    # Simulated world
    landmap.js         Generated RLE Earth land mask (do not edit by hand)
    land.js            Land mask -> signed-distance RGBA texture
    bodies.js          World catalogue (BODY construction)
    ephemeris.js       Per-day positions, rotations, probes
    body-pose.js       Presentation framing for the camera
    orbits.js          Heliocentric and local moon orbit polylines
    belts.js           Main belt, Jupiter Trojans, Kuiper belt
    star-catalog.js    Yale Bright Star Catalogue, packed (generated by tools/stars.mjs)
    stars.js           Catalogue decode, proper motion + synthetic galaxy sky
    rings.js           Ring-boulder instance distributions
    audio.js           Procedural Web Audio ambience
    music.js           Synthesized orchestral score for the tour (Web Audio, lookahead scheduler)

    # GPU resources
    shader-lib.js      Shared WGSL constants/noise/rings/fullscreen quad
    shader-sky.js      Galaxy bake, runtime sky, point stars
    shader-bodies.js   World surfaces, glow, rings, ring particles
    shader-post.js     Bloom prefilter, mip chain, final composite
    shader-scene.js    Orbit lines, belts, markers
    gpu-buffers.js     Scene/orbit/belt/marker buffers
    gpu-textures.js    Earth, galaxy, and star textures
    surface-bake.js    Baked cubemap of the focused static world
    gpu-bindings.js    Bind-group layouts and long-lived bind groups
    gpu-pipelines.js   Every render pipeline + ring groups
    sky.js             One-time cubemap + mip bake

    # Frame loop and interaction
    camera.js          Pose, collision, fly-to, projections
    scene-instances.js Body/marker/caster instance records
    scene-uniforms.js  Uniform block, exposure, sun visibility
    render-targets.js  Textures, bloom chain, adaptive resolution
    renderer.js        Frame encoder (draw order)
    labels.js          Collision-aware world labels
    minimap.js         Interactive 2D orrery
    hud.js             Telemetry, info card, localization application
    panels.js          World picker and events popover
    actions.js         Multi-subsystem user commands (scale, snapshot, share URL, photo)
    tour.js            Cinematic tour: key timeline, flight paths, quaternion turns, eclipse, captions, speed
    keyboard.js        Key commands + HUD button wiring
    pointer.js         Mouse look, drag/pinch, touch pad
    menu.js            Menu shell + pointer-lock lifecycle
    input.js           Installs all input listeners
    shots.js           Headless verification poses + window.__shot API
    main.js            Boot sequence + frame loop only
  test/
    regression.test.mjs  Pure math, ephemeris, i18n, and distribution tests
tools/
  land.mjs             Rebuilds source/src/landmap.js from tools/data/land.geojson
  check.mjs            Fails if index.html is stale relative to source
  shoot.mjs            Headless Chrome CDP screenshot harness for WebGPU verification
```

### Architecture conventions

- **One file = one responsibility.** If a file needs the word "and" to describe it, it is probably two files.
- **Pure first.** `math.js`, `time.js`, `kepler.js`, `events.js`, `i18n.js`, `orbits.js`, `belts.js`, `stars.js`, and `rings.js` have no DOM or WebGPU dependencies, so they can be regression-tested in a VM.
- **GPU resources are explicit.** Buffers, textures, bindings, pipelines, and the sky bake each have an `init*`/`bake*` entry point called by `main.js`.
- **The frame loop is an orchestrator.** `main.js` only sequences modules; the work lives in `camera.js`, `scene-*.js`, `renderer.js`, and `hud.js`.
- **Shared mutable state is centralized.** Camera pose, view flags, time controls, and exposure live in `app-state.js`; everything else receives or reads it explicitly.
- **Names describe intent.** Units appear in the name (`AU_KM`, `KM_TO_EARTH_RADII`), booleans read as predicates, and functions start with a verb.

## Build & Verification

Requires Node.js >= 22 (the screenshot tool uses the global `WebSocket`) and a WebGPU-capable browser (current Chrome or Edge). Opening the file directly works in Chrome; for other browsers/setups, serve the folder over HTTPS or localhost because WebGPU is a secure-context API.

```sh
# Install build tool (esbuild), run tests, and generate the minified single file
cd source
npm ci
npm test
npm run build
npm run check     # fails if index.html is stale

# Optional: unminified debug build
npm run build:readable

# Optional: regenerate Earth land mask from Natural Earth GeoJSON
node ../tools/land.mjs

# Optional: capture WebGPU verification screenshots using headless Chrome
# Set CHROME_PATH if Chrome is not in a standard location.
node ../tools/shoot.mjs --url "file://$(pwd)/../index.html?shot=1" --out ../shots \
  --poses saturn,saturnwide,saturnshadow,earth,jupiter,mars,venus,mercury,sun,moon,uranus,neptune,pluto,vesta,pallas,hygiea,orrery \
  --w 1600 --h 900 --wait 400
```

Poses can carry an optional fifth entry that jumps the clock, so a shot can show a specific season: `saturnwide` and `saturnshadow` evaluate the ring geometry in 2016 and 2029 (the rings near maximum opening, the ring shadow sweeping the northern hemisphere), `saturnequinox` sits at the 2025 ring-plane crossing, while `saturn`, `saturnedge` and `saturnrings` stay at the fixed headless epoch.

## Accuracy & Limitations

- The eight major planets use truncated **VSOP87D** series, accurate to the arcsecond level for **1800–2100**; the UI clamps the clock to that range. Pluto, dwarf planets and asteroids still use JPL approximate elements and are extrapolations; Halley uses its 1986 osculating elements with the mean anomaly anchored to its real perihelion dates (1835–2134). The interstellar objects follow pure two-body hyperbolae from their osculating elements (no non-gravitational forces). The Moon uses a truncated ELP2000 series; the Galilean/Saturnian/Uranian/Neptunian moons are reference-checked at J2000, but their long-term secular evolution is mean-element based.
- Spacecraft tracks are deliberately simplified/illustrative; the irregular moons are not tracked.
- Eclipses, planet shadows and planetshine are analytic: ellipsoid casters with an exact solar-disc overlap (umbra, antumbra, penumbra) for ring shadows and body shadows; the ring slab uses a runtime doubling/adding LUT plus a non-axisymmetric 3D Monte Carlo LUT for ring-on-ring at equinox; variance reduction is stratified-first-collision only, not a full quasi-Monte Carlo production render. The lunar theory is truncated (40/30/30 terms); the Besselian-equivalent predictor and path table are validated on 2026/2027 local circumstances, but not to second precision for arbitrary dates.
- The Moon uses a truncated ELP2000-82B/Meeus series (the largest 40/30/30 longitude/latitude/distance terms): its elongation is good to roughly an arcminute, enough for the eclipse bookmarks to line up, but it is not an eclipse-grade ephemeris. The Galilean/Saturnian moons use the low-accuracy Meeus satellite series (adequate for visual positions, not for eclipse prediction); the remaining irregular moons and spacecraft remain illustrative.
- The asteroid belt is a 26k-instance visualisation. Belt grains are physically far too faint to see from an overview, so the dots of the system map (shown with orbits on, looking down on the plane) are navigation ink, not light. Only the tracked asteroids are actual bodies. Spacecraft are placeholders drawn as markers.
- Heliocentric distances are radially compressed by default; use `V`/`?scale=true` for 1:1 scale. The true-scale mode uses real distances but the same camera-relative float32 pipeline. The galaxy cubemap is deliberately low-resolution and the stars are separate PSF sprites.
- Earth's land mask is Natural Earth 1:110m, so coastlines are approximate at extreme close range; the night-lights and cloud decks are procedural approximations rather than Black Marble/weather data.

## License & Credits

Code: MIT (see [LICENSE](LICENSE)). Land mask derived from Natural Earth 1:110m land (public domain). Truncated VSOP87D and the Galilean/Saturnian satellite series are adapted from the MIT-licensed `astronomia` implementation of Meeus (commenthol/Sonia Keys). No texture files are used at runtime.
