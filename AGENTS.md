# AGENTS.md — Guida per l'agente che costruisce Solaris

> **Leggi prima `PLAN.md`.** Questo file spiega *come* muoversi nel codice e *come* verificare le modifiche. Il piano spiega *cosa* fare e in che ordine.
>
> Repository: la cartella che contiene questo file; i comandi qui sotto partono da lì.
> Baseline di rollback: commit `f4f4aa8`.
> Stack: JavaScript puro + WebGPU/WGSL, build single-file con esbuild, test con `node:test`.
> Target: Chrome/Edge 113+, Safari 26+, Firefox con WebGPU. Node >= 22.

---

## 1. TL;DR per iniziare

```sh
cd source
npm ci
npm test
npm run build          # rigenera ../index.html
npm run check          # fallisce se index.html è stale

# Screenshot headless (Chrome deve essere installato)
node ../tools/shoot.mjs \
  --url "file://$(pwd)/../index.html?shot=1" \
  --out ../shots \
  --poses saturn,earth,jupiter,belt,neptunenight,orrery \
  --w 1600 --h 900 --wait 500
```

Regole d'oro:

1. **Mai modificare `index.html` a mano.** È un artefatto generato da `source/build.mjs`.
2. **Mai modificare `source/src/landmap.js` e `source/src/star-catalog.js` a mano.** Sono generati da `tools/land.mjs` e `tools/stars.mjs` (BSC5, `tools/data/bsc5.bin`).
3. Dopo ogni modifica: `npm test && npm run build && npm run check`.
4. L'interfaccia è solo in inglese: le stringhe UI vanno nel dizionario `en` di `source/src/i18n.js`.
5. Se aggiungi un corpo, aggiorna catalogo, shader, pose, picker, README e test.
6. Se cambi la scala o i dati fisici, aggiorna `PLAN.md`, `README.md` e i test di accuratezza.
7. Non introdurre dipendenze runtime. Solo `esbuild` è una devDependency.
8. Non fare refactor giganteschi non richiesti: il progetto è deliberatamente a file piccoli.

---

## 2. Mappa del repository

```text
index.html                  build single-file (NON editare)
README.md                   documentazione utente (breve: cosa fa, comandi, build)
docs/TECHNICAL.md           modelli, fonti, tecniche di rendering, limiti
docs/CONTROLS.md            elenco completo dei comandi e dei parametri del link
THIRD_PARTY_NOTICES.md      licenze del codice adattato e dei dati (incluse nella build)
AUDIT.md                    audit puntuale del PLAN
assets/                     immagini di showcase (non runtime)
.github/workflows/ci.yml    test + check a ogni push e pull request
.github/workflows/pages.yml test + check + deploy GitHub Pages (main)
shots/                      screenshot locali (gitignored)
tools/
  shoot.mjs                 harness screenshot headless via CDP
  check.mjs                 verifica staleness di index.html
  bench.mjs                 tempi GPU e immagini di due build a confronto
  land.mjs                  rigenera landmap.js da GeoJSON
  stars.mjs                 rigenera star-catalog.js dal Bright Star Catalogue
  data/land.geojson         sorgente Natural Earth
  data/bsc5.bin             Yale Bright Star Catalogue (BSC5)
source/
  build.mjs                 concatena src/*.js + template.html
  template.html             shell HTML, CSS, markup HUD
  package.json              script build/test/check/shoot
  src/                      moduli (condividono uno scope)
  test/regression.test.mjs  test puri in VM
```

### 2.1 Ordine di build (importante)

`source/build.mjs` concatena i file in questo ordine; ogni file può usare le funzioni/const dichiarate prima:

```text
quality.js → constants.js → math.js → time.js → kepler.js → lunar.js → vsop87-data.js → vsop87.js → moon-ephemeris.js → saturnian.js → eclipse.js → data.js →
events.js → i18n.js → app-state.js → dom.js → gpu.js →
landmap.js → shader-lib.js → shader-sky.js → shader-sun.js → shader-bodies.js →
shader-post.js → shader-scene.js → land.js → bodies.js → ephemeris.js →
body-pose.js → orbits.js → belts.js → star-catalog.js → stars.js → rings.js → audio.js → music.js →
gpu-buffers.js → gpu-textures.js → surface-bake.js → field-bake.js → gpu-bindings.js → gpu-pipelines.js →
sky.js → camera.js → scene-instances.js → scene-uniforms.js →
render-targets.js → dissolve.js → renderer.js → labels.js → minimap.js → hud.js →
panels.js → actions.js → tour.js → keyboard.js → pointer.js → menu.js → input.js →
shots.js → main.js
```

Se aggiungi un file, aggiungilo **nell'ordine giusto** in `FILES` di `build.mjs`. I file non sono moduli ES: condividono lo stesso scope. Evita nomi duplicati e variabili globali inutili.

---

## 3. Flusso dei dati (dove guardare)

```text
data.js (PLANETS/DWARFS/ASTEROIDS/MOONS/PROBES/ATMO)
   ↓ buildBodies() in bodies.js
BODY[] + HELIOS[]
   ↓ updateWorld(days) in ephemeris.js
pos[], mat[], phase, rAU, flux, locked
   ↓ fillSceneBuffers() in scene-instances.js
bodyFloats[], drawOrder, markerFloats, casterFloats
   ↓ updateFrameUniforms() in scene-uniforms.js
uniformFloats[], moonOrbitData[]
   ↓ renderFrame() in renderer.js
scene pass → bloom → composite
```

Frame loop: `main.js:frame()` → `updateWorldIfNeeded()` → `followFocusedBody()` → `updateCamera()` → `updateExposure()` → `renderFrame()` → UI/audio → adaptive resolution.

### 3.1 File chiave

| File | Responsabilità |
|---|---|
| `lunar.js` | teoria lunare ELP2000/Meeus troncata (longitudine/latitudine/distanza) |
| `vsop87-data.js` | coefficienti VSOP87D troncati (otto pianeti), compilati nel file |
| `vsop87.js` | valutatore VSOP87D -> posizione eclittica eliocentrica in AU |
| `moon-ephemeris.js` | teoria Galileiana Meeus ch. 44 + conversione sky-plane → eclittica |
| `saturnian.js` | teoria Saturniana Meeus ch. 46 + conversione sky-plane → eclittica |
| `eclipse.js` | predittore eclissi Besselian-equivalent, circostanze topocentriche |
| `data.js` | costanti, elementi orbitali, poli IAU, radii/assi, metadati, ATMO |
| `bodies.js` | costruzione BODY/HELIOS, gruppi, orbitIdx, tint, assi triassiali |
| `ephemeris.js` | posizioni eliocentriche, lune, sonde, rotazioni IAU, flux `1/r²` |
| `body-pose.js` | posa di presentazione (distanza in R, elevazione, azimuth) |
| `orbits.js` | polilinee orbite eliocentriche e lunari |
| `belts.js` | distribuzioni main belt/Trojan/Kuiper |
| `rings.js` | ring particle data (regioni, gap, size, albedo) |
| `stars.js` | catalogo stelle + cielo sintetico |
| `scene-instances.js` | record GPU per corpo/marker/caster, draw order |
| `scene-uniforms.js` | uniform block, esposizione, sun visibility, moon orbit upload |
| `renderer.js` | ordine dei draw pass |
| `render-targets.js` | HDR/MSAA/depth/bloom, risoluzione adattiva |
| `quality.js` | preset, budget, capability |
| `camera.js` | pose, collisioni, travel, free flight, proiezione |
| `pointer.js` / `keyboard.js` / `menu.js` | input |
| `labels.js` / `minimap.js` / `hud.js` / `panels.js` | UI |
| `actions.js` | comandi multi-sistema (scale, photo, share, snap) |
| `shots.js` | API `window.__shot/__pose/__info/__dbg/__belt/__tour/__tourMix/__tourPlan`; `__shot('tour:<t>')` rende il tour all'istante t, `__tourMix(t)` anche la dissolvenza in corso |
| `dissolve.js` | copia dell'ultimo frame (`captureDissolve`) sfumata sopra l'inquadratura successiva (`setDissolve`, `encodeDissolve`) |
| `music.js` | colonna sonora sintetizzata del tour (archi, ostinato, ottoni, coro, timpani, riser, riverbero a convoluzione), scheduler con lookahead |
| `tour.js` | tour cinematico: `TOUR_KEYS` in battute musicali (run per corpo, dissolvenze `cut`, passaggi radenti `chase`, voli), `buildTourPlan()` (orologio precalcolato, attese nascoste nei voli), Bezier di volo, svolte in quaternioni (`tourTurn`), filtro della posa, `updateTourCamera()` |
| `surface-bake.js` | cubemap cotta della superficie del mondo statico a fuoco (`BAKEABLE_KINDS`) |
| `field-bake.js` | cubemap dei campi di rumore lenti del mondo davanti alla camera (`FIELD_KINDS`: Terra, Luna, Marte, Giove, Saturno) |
| `shader-lib.js` | W_LIB, W_RINGS, W_BIND, W_QUAD |
| `shader-sun.js` | W_SUN (regioni attive), W_SUN_SURFACE (fotosfera), W_SUN_CORONA (cromosfera, protuberanze, archi, corona) |
| `shader-bodies.js` | W_BODY, W_GLOW, W_RING, W_RINGPART |
| `shader-scene.js` | W_ORBIT, W_BELT, W_MARK |
| `shader-sky.js` | bake galassia, sky runtime, stelle |
| `shader-post.js` | bloom, mip, composite |
| `gpu-buffers.js` / `gpu-textures.js` / `gpu-bindings.js` / `gpu-pipelines.js` | risorse GPU |
| `sky.js` | bake cubemap + mip |

---

## 4. Sistemi di coordinate e convenzioni numeriche

- **Unità:** 1 world unit = 1 raggio terrestre = 6371 km. `KM_TO_EARTH_RADII = 1/6371`.
- **Frame eliocentrico:** eclittica J2000, `z` = nord eclittico. Le posizioni planetarie sono in AU, poi compresse in display.
- **Poli IAU:** `iauPoleToEcliptic(raDeg, decDeg)` converte il polo equatoriale in vettore eclittico. `bodyRotationMatrix(pole, spin, out)` produce la matrice body→world.
- **Corpo locale:** unit sphere; l'ellissoide è `p / axes`; il raggio `b.e` è in world units.
- **Camera-relative:** le posizioni dei corpi sono scritte come `body.pos - camera` in float32; la posizione assoluta della camera è `U.origin.xyz` per orbit/belt. Anche i marker (`uploadMarkers`, `W_MARK`) sono camera-relativi e vengono scartati al `NEAR` vivo (`U.upv.w`), non a una costante: una sonda vista da 10 km resta visibile. Non violare questa regola: è ciò che evita il jitter vicino alle superfici.
- **Depth:** `depthOf(t, rd) = NEAR / (t * dot(rd, fwd))`, clamp 0..0.99999; `depthCompare: 'greater'` (valori più grandi = più vicini).
- **Display scale:** `compressHeliocentricRadius(rAU)` (`ORBIT_SCALE * rAU^ORBIT_EXPONENT`, oppure 1:1 con `trueScale`). Le distanze lunari sono in unità reali rispetto al pianeta. Il Sole è `SUN_DISPLAY_SCALE = 0.5` in cinematic, 1 in true scale.
- **Raggi:** attualmente `body.R` è il raggio di bounding/medio e `body.pol` il polare. Il piano R2 introduce `axes = [a,b,c]`; se lo implementi, aggiorna **tutti** i punti che leggono `R`, `pol`, `b.e`, ring shadow, collisioni e marker.
- **Flux:** `body.flux = 1 / rAU²` (fisico, normalizzato a 1 AU), già in `ephemeris.js`. Se lo cambi, ricalibra esposizione e materiali.

---

## 5. Convenzioni WGSL

### 5.1 Struttura

- I file shader sono stringhe JS `W_*` che vengono concatenate nel build.
- `W_LIB` contiene costanti, hash/noise, `Uni`, funzioni comuni.
- `W_BIND` contiene `Body`, i binding `@group(0)` della scena e `shadowCast`/`ringShadow`.
- Le pipeline usano `createScenePipeline` (layout `scenePipelineLayout`) o `createFullscreenPipeline` (layout auto).
- I nomi degli entry point sono quasi sempre `vs`/`fs`.
- Il quad fullscreen è un triangolo con UV fuori schermo (`W_QUAD`).

### 5.2 Uniform `Uni` (92 float)

| Slot | Contenuto |
|---|---|
| `cam.xyz` | camera assoluta (world) |
| `cam.w` | `clock.animSeconds` |
| `fwd.xyz` | forward |
| `fwd.w` | `tanHalfFov` |
| `rgt.xyz` | right |
| `rgt.w` | `tanX = tanHalfFov * aspect` |
| `upv.xyz` | up |
| `upv.w` | `NEAR` |
| `sun.xyz` | centro Sole (camera-relativo) |
| `sun.w` | angular radius del Sole |
| `sunc.rgb` | colore/irradianza solare |
| `sunc.w` | raggio display del Sole |
| `scr` | width, height, 1/width, 1/height |
| `misc.x` | `simDays` |
| `misc.y` | `OCT` |
| `misc.z` | raggio angolare VERO del Sole (rad) per ombre/penombre; non sovrascriverlo |
| `misc.w` | atmosphere steps |
| `misc2.x` | numero shadow caster |
| `misc2.y` | star brightness |
| `misc2.z` | exposure |
| `misc2.w` | FXAA on/off (solo low quality, dove MSAA è disabilitato) |
| `misc3.xy` | sun screen UV |
| `misc3.z` | sun flare visibility |
| `misc3.w` | trueScale flag |
| `origin.xyz` | camera assoluta in float (per pass assoluti) |
| `origin.w` | debug flags (`noshadow`=1, `nocloud`=2) |
| `taa.xy` | jitter subpixel in NDC (0 se TAA off) |
| `taa.z` | peso della storia (0..0.9) |
| `taa.w` | reset flag |
| `prevFwd` | forward camera del frame precedente + tanHalfFov |
| `prevRgt` | right camera del frame precedente + tanX |
| `prevUp` | up camera del frame precedente + valid flag |
| `prevCam` | camera assoluta del frame precedente |
| `fx` | focus distance, apertura, DOF enable, photo filter id |
| `tone` | x display transform (0 ACES, 1 AgX, 2 PBR Neutral), y Hi-Z valido, z detail, w SSAO |
| `bake` | x slot del record cotto + 1 (0 nessuno), y footprint del texel (raggi), z ultimo mip, w debug `bakeview` |
| `solar` | x attività solare, y fase del ciclo, z attività a −730 d, w `photoPixelScale` |
| `sunx` | x scala del bagliore del Sole (CPU: corpi × anelli), y occultazione dei corpi (CPU), z trasmissione percepita degli anelli, w slot del record + 1 del mondo con campi di rumore cotti (0 nessuno) |
| `sunv` | xyz piano degli anelli di Saturno (normale / distanza camera–piano, 0 se assente), w visibilità del disco solare misurata dalla GPU (`W_SUNVIS`, frame precedente) |
| `occl` | sfera interna al corpo solido che copre più vista: centro camera-relativo, raggio (0 nessuno), usata da `occluderDistance()` |

Se aggiungi un uniform, aggiorna `uniformFloats` in `gpu-buffers.js`, `updateFrameUniforms()` e il commento in `Uni`.

### 5.3 Body record (32 float)

Vedi `writeBodyRecord()` in `scene-instances.js`:

```text
0-3   centro camera-relativo + bounding radius
4-7   ellipsoid radii x,y,z + kind
8-19  matrice body→world 3×3 + seed + parentSlot + phase
20-23 atmosfera thickness, ring inner/outer/opacity
24-27 tint rgb + ring style
28-31 flux, atmo density, plume, ring seed (corpi con anelli) oppure ampiezza della forma irregolare
```

Non cambiare l'ordine senza aggiornare **sia** `writeBodyRecord` **sia** lo struct `Body` in `shader-lib.js` e tutti gli shader che lo leggono.

### 5.4 Kind

| kind | Corpo |
|---|---|
| 0 | Sun |
| 1 | Mercury |
| 2 | Venus |
| 3 | Earth |
| 4 | Moon |
| 5 | Mars |
| 6 | Jupiter |
| 7 | Saturn |
| 8 | Uranus |
| 9 | Neptune |
| 10 | Pluto |
| 11 | Io |
| 12 | Europa |
| 13 | Ganymede |
| 14 | Callisto |
| 15 | Titan |
| 16 | Enceladus |
| 17 | Triton |
| 18 | Charon |
| 21 | Tethys |
| 22 | Iapetus |
| 23 | Titania |
| 24 | Oberon |
| 25 | Ariel |
| 26 | Umbriel |
| 27 | Ceres/Haumea/Makemake/Eris |
| 28 | Phobos/Deimos/Mimas (triaxial) |
| 29 | Halley (triaxial) |
| 30 | Probe |
| 31 | Vesta/Pallas/Hygiea |
| 32 | Phoebe/Nereid/Proteus (dark irregular moons) |
| 33 | Hyperion (spugna, `spongePits`) |

La mappatura è in `data.js`/`shader-bodies.js`. Se aggiungi un corpo, assegna un kind e gestiscilo in `surf()`, `W_GLOW` e, se ha anelli, in `W_RING`.

### 5.5 Ring style

`body.ring[2]` e `b.k.w`: `0` Saturn, `1` Uranus, `2` Neptune, `3` Jupiter. `RING_OCCLUSION_OPACITY = 0.5`: solo Saturn scrive depth.

### 5.6 Blend/depth

- Body: opaque, depth write.
- Glow/atmosfere: additive, `noWrite`.
- Ring thick: premultiplied, depth write.
- Ring thin: premultiplied, `noWrite`.
- Ring particles: additive, `noWrite`.
- Orbit/belt/marker: additive, depth greater, `noWrite` (orbit lines usano `greater`).
- Sky/stars: depth `always`.
- Attenzione: `createFullscreenPipeline` con `ms` usa `AA`; le pipeline del pass scena con MSAA 4 devono dichiarare `ms`/`multisample` coerente.

### 5.7 Errori tipici

- `fwidth`/derivative in control flow non uniforme → risultati undefined. Calcola prima del `discard`.
- Loop con `discard` e derivate: valuta le derivate prima delle branch.
- `textureSample` in fragment va bene; nei vertex usare `textureSampleLevel`.
- `select(a,b,cond)` per booleani; niente `if` con tipi misti.
- Evita `pow(negative, ...)` e `normalize(0)`; usa `max(...,1e-6)`.
- I nomi `g`, `f`, `b` possono collidere con variabili locali; controlla.

---

## 6. Come aggiungere un corpo celeste

Checklist:

1. **Dati** in `data.js`:
   - `PLANETS`/`DWARFS`/`ASTEROIDS`/`MOONS`/`PROBES`;
   - `r`, `axes` (se R2), `pole`, `spin`/W0/Wdot, `el` o `orbit`, `seed`, `meta`;
   - `ATMO[kind]` se ha atmosfera;
   - `ring` se ha anelli;
   - `VIEW_DISTANCE_IN_RADII[kind]` se è una nuova classe.
2. **BODY** in `bodies.js`: l'ordine di inserimento determina gli indici; `buildBodies()` deve restare coerente.
3. **Shader**:
   - `surf()` in `shader-bodies.js` per il nuovo `kind`;
   - `W_GLOW` per atmosfera/plume;
   - `W_RING` per anelli;
   - eventuale `writeBodyRecord` per triaxial.
4. **UI/Picker**: `group` corretto; `i18n` (nome/tipo); `search` placeholder se cambi il conteggio.
5. **Pose**: aggiungi una voce in `SHOT_POSES` (`shots.js`) per test/screenshot.
6. **Test**: elementi, determinismo, pose range, i18n; eventuale accuratezza.
7. **README**: conteggio dei mondi (oggi 66, anche in `template.html` e `i18n.js`), features, limiti (dettagli in `docs/TECHNICAL.md`).
8. **Minimap**: `body.el`/`tint`/`group`.
9. **Audio**: se il corpo è un gigante/ghiacciato, `updateSceneAudio` usa `kind`; verifica.
10. **Performance**: nuovo corpo = nuovo draw/record; resta sotto `MAX_BODIES` (128).

---

## 7. Come modificare la UI

- Markup e CSS stanno in `source/template.html`; gli ID sono usati da `dom.js`/`hud.js`/`keyboard.js`.
- Le stringhe vanno in `i18n.js`, dizionario `en` (l'italiano è stato rimosso il 2026-12-11).
- I bottoni HUD hanno `bindButton(id, handler)` in `keyboard.js`; i tooltip in `tips`.
- Il picker è costruito da `panels.js`; i gruppi in `pickerGroups()`.
- La minimappa è `minimap.js` (canvas 2D); non mischiare con il canvas WebGPU.
- La card info è `hud.js`; aggiorna `informationRows` e `renderMoonLinks`.
- Le label sono `labels.js`; collisioni/occlusione e click.
- `template.html` contiene il menu (`#u`), il picker (`#pick`), gli eventi (`#evp`), la card (`#card`), la mappa (`#map`), il touch pad (`#touch`).
- Non usare `innerHTML` con dati non fidati; i nomi dei corpi sono statici, ma resta prudente.
- Accessibilità: `aria-label`, `aria-pressed`, `aria-expanded`, focus visibile, target ≥44 px su touch, `prefers-reduced-motion`.

---

## 8. Come modificare gli shader

1. Individua il pass e il file:
   - superficie: `W_BODY` in `shader-bodies.js`;
   - atmosfere/Sole/cometa: `W_GLOW`;
   - anelli: `W_RING`;
   - particelle anelli: `W_RINGPART`;
   - orbite: `W_ORBIT`;
   - belt/marker: `W_BELT`/`W_MARK`;
   - cielo/stelle: `shader-sky.js`;
   - post: `shader-post.js`.
2. Aggiungi le funzioni in `W_LIB` solo se condivise; altrimenti locali.
3. Se aggiungi un binding: aggiorna layout in `gpu-bindings.js`, bind group, pipeline layout e `sceneBindGroup`.
4. Se aggiungi una pipeline: `initGpuPipelines` e `renderer.js` draw order.
5. Se aggiungi una texture: `gpu-textures.js`, sampler, bind group, `render-targets` se è un target.
6. Se cambi un uniform: `gpu-buffers.js`, `scene-uniforms.js`, `Uni`.
7. Verifica con `?dbg=`:
   - `nosky`, `nostars`, `nobody`, `noglow`, `noring`, `noringpart`, `noorbit`, `nobelt`, `nopost`, `face`, `nobake`, `bakeview`.
8. Controlla il console: `createShaderModule` logga errori/warning. Non ignorare.

### 8.1 LOD e `fp`

- `fp` è il footprint del pixel in unità di raggio del corpo (o in radii per ring).
- `fbmL`/`fbmC`/`ridged` usano `fp` per spegnere le ottave.
- Non inserire `if` che saltano `fwidth`/derivate in modo non uniforme.
- Per i primi piani, aggiungi frequenze più alte **solo** quando `fp` è piccolo, non aumentare il costo a tutti i pixel.
- Per i giganti, il `viewMu` gonfia `fpe` sul lembo; attenzione a non perdere le bande.

---

## 9. Camera, input, navigazione

- Stato camera in `app-state.js` (`camera` yaw/pitch, velocity, look, `followFocus`, `orbitDrag`).
- `camera.js`: `lookAt`, `updateCameraBasis`, `snapPose`, `startTravel`, `pushCameraOutOfBodies`, `updateTravelCamera`, `updateFreeFlightCamera`, `orbitCameraBy`, `project`, `zoomTowardFocus`.
- `pointer.js`: pointer lock, left-drag look, right-drag orbit, two-finger pinch, wheel; `keyboard.js`: comandi, `G` follow/free camera, `Y` tour cinematico (`←/→` salta, `Esc` esce), `Ctrl`/`Alt` volo veloce, `+/-` exposure EV.
- `followFocusedBody()` in `main.js` trasla la camera con il corpo focalizzato solo se `followFocus`; `G` la disaccoppia per il volo libero.
- `travel` è un oggetto transitorio; la durata dipende dalla distanza e il target può essere annullato con input. Non lasciarlo attivo dopo `startTravel`.
- `pushCameraOutOfBodies` usa l'ellissoide (`body.axes`) lungo la radiale e include `body.atmo[0]` come clearance, così non si entra nell'atmosfera; gli anelli non hanno ancora una collisione dedicata.
- `zoomTowardFocus` fa dolly verso il centro del corpo, non lungo il forward.
- `project()` usa CSS pixels; label/minimap usano `clientWidth/Height`.
- `fovDegrees` 1–65; `tanHalfFov` va aggiornato con `setFov`.
- La scala è dichiarata in HUD (`CINEMATIC` / `1:1`); `?scale=true` imposta le distanze reali. `toggleTrueScale` rigenera le orbite all'epoca corrente.

---

## 10. GPU: risorse e pipeline

- Device: `gpu.js`; `HDR_FORMAT = rgba16float`; `DEPTH_FORMAT = depth32float`.
- Target in `render-targets.js`; `resizeRenderer(force)` ricrea texture e pass descriptor.
- `resizeRenderer(true)` è costoso: non chiamarlo ogni frame; il piano P3 chiede una scala a gradini/prealloc.
- Buffer in `gpu-buffers.js`; upload in `scene-uniforms.js`/`scene-instances.js`; bind group in `gpu-bindings.js`; pipeline in `gpu-pipelines.js`.
- `MAX_BODIES=128`, `MAX_SHADOW_CASTERS=8`, `MAX_MARKERS=64`; se aumenti, aggiorna i buffer. I caster ora includono la Luna, i Galileiani e gli asteroidi tracciati: non reintrodurre il vecchio filtro `body.R < 30 R⊕` o le eclissi spariranno.
- `ringGroups` creati una volta per pianeta con anelli; `initRingParticleGroups`.
- `initGpuTextures()` crea anche la **ring LUT** di Saturno (binding 7 texture, 8 sampler), e la **doubling/adding LUT** R/T (binding 9 texture, 10 sampler): sono generate da `buildSaturnRingLut()` e `buildRingDoublingLut()` e non sono file. I binding 11 e 12 sono liberi. Non sostituirle con texture esterne.
- `bakeSkyCubemap()` al boot: facce in compute su `skyTexture` (storage rgba16float, 6 facce) e mip chain compute con un dispatch per livello.
- `gpuQueue.writeBuffer` per frame; evita allocazioni per frame.

---

## 11. Performance e qualità

- Preset: `qualityLevel 0=high, 1=medium, 2=low`; default **AA=1 + FXAA** su tutti i preset, MSAA 4× solo con `?msaa=4` o TAA; `OCT`, `SKY`, `DPRMAX`, `PIXMIN`, `RING_PART_N`, `BLOOM_N`.
- `pixelBudget` in `render-targets.js` parte da 1600×900 high. Sul preset high l'adattività è **default** e usa un controller su p95 GPU: prima riduce detail ladder e pixel budget, con resize differito (i vecchi target vengono distrutti solo dopo `onSubmittedWorkDone`, niente lampo nero). `?noadaptive` disabilita, `?adaptive` forza, `?detail=` fissa il dettaglio. Misura assestata: adaptive p50 2,4 ms a 834×470; il default high FXAA 1× misura GPU p95 **13,76 ms headless** e **10,75 ms non-headless** sull'intero frame (scene + post), quindi il target 16,7 ms è raggiunto. `?msaa=4` è la modalità qualità opzionale (~30 ms).
- TAA è opt-in con `?taa=1`: jitter Halton a 16 campioni, reprojection depth-aware di rotazione e traslazione, **velocity pass** con traslazione/rotazione per-pixel dei corpi, particelle belt/Kuiper e orbite lunari, clamp del vicinato e riduzione del peso sui bordi di profondità. La storia viene invalidata su cambio FOV, resize, focus, teleport e salti di tempo >0,05 d; un normale passo di simulazione la conserva. TAA forza AA 4×.
- Non aggiungere `createTexture`/`createBuffer` nel frame loop.
- Evita `Array.from`, `map`, `filter` per frame su grandi array; usa typed arrays e loop.
- I belt/ring particle sono vertex-heavy; usa LOD/culling prima di aumentare i conteggi.
- Le atmosfere fanno raymarch + shadowCast + ringShadow; riduci step/loop prima di aggiungere altri effetti.
- `BLOOM_N=2` livelli (le foto ne aggiungono in testa, `bloomSkip`); il bloom parte da metà risoluzione; non aggiungere pass full-res senza budget.
- Misura con timestamp GPU (`?perf=1`, `timestampQuerySet`) e con `__info`; non fidarti di rAF in tab in background. Il timestamp richiede il feature `timestamp-query`; `requestDevice` fa fallback se unsupported.

---

## 12. Test e verifica

### 12.1 Test puri

`source/test/regression.test.mjs` carica i file puri in una VM. Se aggiungi un modulo puro, aggiungilo a `pureSources` e esporta le funzioni in `globalThis.__m`.

Copre: tempo, Keplero, effemeridi, i18n, orbite, belt, stelle, ring, eventi, pose.

### 12.2 Screenshot

```sh
node ../tools/shoot.mjs \
  --url "file://$(pwd)/../index.html?shot=1" \
  --out ../shots \
  --poses saturn,earth,jupiter,mars,venus,mercury,sun,moon,uranus,neptune,pluto,vesta,pallas,hygiea,belt,orrery,neptunenight,saturnshadow \
  --w 1600 --h 900 --wait 500
```

`SHOT_POSES` contiene 100 pose. Alcune speciali: `saturnwide`, `saturnshadow`, `saturnequinox`, `earthnight`, `earthlimb`, `neptunenight`, `jupitergrs`, `jupiterpolar`, `ringclose`, `belt`, `beltfield`, `orrery`, `milky`.

Per una posa arbitraria:

```sh
node ../tools/shoot.mjs --url "file://.../index.html?shot=1" --out ../shots \
  --eval "window.__pose('enceladus',0.9,0.15,0.8)" --w 1600 --h 900 --wait 300
```

Debug:

```text
?dbg=nosky,nostars,nobody,noglow,noring,noringpart,noorbit,nobelt,nopost,nobloom,face,noshadow,nocloud,nohiz,nocaster,nomarker,nobake,bakeview
?nobake
?nolighttime
?cam=x,y,z&look=yaw,pitch&speed=1yr/s&names=0   (vista condivisa)
?q=high|medium|low
?taa=1
?msaa=4
?nofxaa
?ssao=1
?histogram=1
?dof=1
?snap8k
?native60
?render=1600x900
?tone=aces|agx|pbr
?perf=1
?adaptive=1   ?noadaptive=1   ?detail=0.5..1
?scale=true
?shot=1
?date=2026-08-12T17:47:00Z
```

`window.__info()` → risoluzione/focus/bodies/lv/aa.
`window.__dbg()` → camera, near, fov, trueScale, counts, exposure, flags.
`window.__belt()` → statistiche belt.

### 12.3 Browser manuale

```sh
python3 -m http.server 8080
# http://localhost:8080/
```

Testa menu, picker (Tab), eventi, info (I), minimap (N), photo (F), share, mobile (DevTools), tastiera, wheel, pointer lock.

### 12.4 CI

`.github/workflows/ci.yml` (ogni push e pull request) e `pages.yml` (deploy da `main`) eseguono `npm ci`, `npm test`, `npm run check` su Ubuntu. Le screenshot WebGPU non sono in CI: se le aggiungi, assicurati che il runner abbia Chrome/WebGPU o degrada a smoke test.

---

## 13. Errori da non fare

1. **Non editare `index.html`.** Il build lo sovrascrive; `check.mjs` confronta e ripristina.
2. **Non rompere il determinismo.** Usa `createRandom(seed)`, non `Math.random()`, per belt/stelle/ring.
3. **Non cambiare l'ordine di `BODY` senza aggiornare gli indici hard-coded** (es. `BODY[5]`, `BODY[6]`, `focus=6`, `focus=9`, `__dbg`).
4. **Non usare `performance.now()` per la simulazione.** Usa `clock.simDays`/`simulationSpeed`.
5. **Non fare `textureSample` in vertex shader.**
6. **Non usare derivate in branch non uniformi.**
7. **Non mischiare camera-relative e world-space.** Se scrivi una posizione assoluta in un body record, il jitter tornerà.
8. **Non introdurre dipendenze runtime** o fetch esterni nella modalità base.
9. **Non cambiare i dati fisici senza test/accuracy**; se lo fai, aggiorna README e badge.
10. **Non lasciare `console.log` nel frame loop.**
11. **Non scrivere stringhe UI fuori da `i18n.js`**: l'interfaccia è solo in inglese, dizionario `en`.
12. **Non ignorare gli errori WGSL**: un warning può diventare un artefatto.
13. **Non usare `resizeRenderer(true)` per animare la risoluzione.**
14. **Non mettere `discard` prima di `fwidth` in shader con derivati.**
15. **Non assumere che `body.R` sia il raggio equatoriale**: è il raggio di bounding (max degli assi); `body.axes` contiene i tre semiassi effettivi. `body.pol` resta solo come fallback.
16. **Non cambiare `body.flux` senza ricalibrare l'esposizione**: ora è `1/r²` fisico e `computeExposureTarget()` lo compensa. Un'esposizione duplicata brucia i giganti o rende Nettuno nero.
17. **Non usare `U.sun.w` per le ombre**: è il raggio del Sole *display*; le ombre usano `U.misc.z`, il raggio angolare vero, altrimenti un'eclissi solare non è più possibile.
18. **Il modello lunare è ELP2000 troncato**: se cambi i termini, aggiorna i test di eclissi; non tornare a `phase + TAU*d/P` senza node/perigee.

---

## 14. Priorità correnti (allineate a PLAN.md)

### P0 — completati in questa passata

- Belt/Kuiper, flusso `1/r²`, tone mapping, Plutone, Venere, frame pacing.
- Effemeridi: VSOP87D, ELP2000, Galileiane/Saturniane con reference JPL J2000, Urano/Nettuno/Caronte con elementi medi verificati, lune irregolari Phoebe/Hyperion/Nereid/Proteus e le 12 Uraniane/Nettuniane con elementi osculanti JPL 2026 e test di drift 2050, sonde con state vector JPL 2026 (LEO/L2/interstellari).
- TAA opt-in, ring doubling/adding LUT/ring-shine, predittore eclissi/path table 2026/2027, tour screen reader, audio picker/eventi, 4K/8K photo, filtri, tone mapping ACES/AgX/PBR Neutral, motion blur/DOF, auto-exposure a istogramma, belt/Kuiper/ring compute culling/indirect con Hi-Z occlusion culling, compute sky bake/mip, label canvas dinamica.
- Accessibilità: skip link, live region, aria-keyshortcuts, focus restore, Ctrl/Cmd+K, high-contrast e target touch 44 px.
- Test (2026-12-22): 94 verdi; tutte le 100 pose di `SHOT_POSES` rese in headless senza errori WGSL. I conteggi nelle note datate più sotto sono quelli del loro giorno.

### P1 — prossimo

- Detail ladder adattiva e raffinamento della stabilità p95 (TAA corpi, belt e orbite lunari coperto).
- Performance high: default FXAA 1× a 1600×900 misura GPU p95 **10,75 ms non-headless** e **13,76 ms headless** sull'intero frame; `?msaa=4` è la modalità qualità (~30 ms). Adaptive a 792×806 misura GPU p95 16,52 ms. Il p95 rAF resta limitato dal compositor (19,3 ms contro un floor di scena vuota 19,5 ms).
- Calibrazione MC/doubling corretta e testata; sky bake e mip chain sono compute (storage rgba16float, un dispatch per livello); Hi-Z occlusion culling half-res per belt/Kuiper/ring con reprojection; update compute delle posizioni ring; crater AO ambientale; SSAO screen-space (`?ssao=1`); compute bloom.
- C4: ACES/AgX/PBR Neutral selezionabili (`?tone=`, tasto J). C5: displacement geometrico radiale small-body in close-up; niente texture array/data pack per vincolo.

### P2/P3

- Data pack reali (escluso dal vincolo), Gaia, tour, photo mode, educational.

---

## 15. Convenzioni di commit e PR

- Un commit = un concetto; messaggio in inglese, imperativo: `fix(belt): ...`, `feat(scale): ...`, `perf(post): ...`, `docs: ...`.
- Prima del commit: `npm test && npm run build && npm run check`.
- Aggiorna `index.html` nel commit **solo** se il build lo cambia (deve essere committato perché il sito serve quello).
- Non committare `shots/`, `verify/`, `node_modules/`, `.DS_Store`.
- Se cambi screenshot di riferimento, spiega perché.
- Se aggiungi un data pack, includi checksum e licenza.
- Mantieni il commit di rollback `f4f4aa8` intatto.

---

## 16. Checklist di fine task

- [ ] Ho letto `PLAN.md` e la sezione pertinente.
- [ ] Ho modificato i sorgenti, non `index.html`.
- [ ] `npm test` passa.
- [ ] `npm run build` e `npm run check` passano.
- [ ] Ho verificato la scena con almeno 2 pose headless e, se UI, nel browser.
- [ ] Nessun errore/warning WGSL nuovo.
- [ ] Nessuna nuova allocazione per frame.
- [ ] Ho aggiornato i18n (`en`), README, AGENTS se serve.
- [ ] Ho aggiunto/aggiornato i test.
- [ ] Ho misurato la performance se ho toccato shader/particelle.
- [ ] Ho aggiornato il piano se ho scoperto un nuovo bug o cambiato una decisione.
- [ ] Il commit è piccolo e descrittivo.

---

## 17. Riferimenti rapidi

- Build: `source/build.mjs`; entry point: `source/src/main.js`.
- Test: `source/test/regression.test.mjs`; screenshot: `tools/shoot.mjs`.
- Debug: `?dbg=...`; performance: `?perf=1` (GPU timestamp) e `?adaptive=1` (dynamic resolution opt-in).
- Fonti dati consigliate: JPL Horizons/DE440, IAU WGCCRE 2015, NASA/GSFC, USGS Astrogeology, Cassini UVIS/RSS, Gaia DR3, Natural Earth, NASA Blue/Black Marble, MOLA/LOLA, ESO Milky Way.
- Baseline: `f4f4aa8`.

> Se qualcosa non è chiaro, **non indovinare**: apri il file, cerca la funzione con `grep`, riproduci con una posa headless, isola con `?dbg=`, e aggiorna il piano.

## Note 2026-12-11

- Longitudini superficiali: est positive, 0 = meridiano IAU (per le lune sincrone: verso il pianeta). Usa `geoDir`/`geoDist` in `shader-bodies.js`.
- Non reintrodurre il pass di polvere della fascia: oscurava il cielo. Orbite e puntini della fascia sono inchiostro di navigazione (divisi per l'esposizione).
- Forme irregolari: `bodyShape(dir, seed, amp)` in `shader-bodies.js` resta ≤ 1 (dentro l'ellissoide); ampiezza `shape` in `data.js`. Le texture coordinate di un corpo irregolare sono la direzione radiale (`shapeDir`), non la normale.
- Superfici cotte: se aggiungi un `kind` statico, aggiungilo a `BAKEABLE_KINDS`; un `kind` che dipende da tempo, stagione, sole o vista (`U.cam.w`, `U.misc.x`, `sunObj`, `vObj`) non va cotto. Il bake usa la stessa `surf()`: non mettere derivate o `textureSample` dentro `surf()`.
- `camera.roll` esiste solo per il tour (`level`); `stopTour()` lo azzera.
- Tour: `window.__tourPlan(1/60)` restituisce la traccia [t, svolta °/s, zoom log/s, rotazione °/s] e le attese; dopo ogni modifica a `TOUR_KEYS` verifica che non ci siano scatti (rotazione < ~110 °/s, nessun salto tra campioni). Le coordinate di `TOUR_FEATURES` (lon/lat in radianti, est positive) devono coincidere con quelle di `surf()`. L'adattività di dettaglio/risoluzione cambia solo a metà dei voli (`tourAdaptWindow`), così non si vedono salti di qualità.

## Note 2026-12-12

- Stelle: Yale Bright Star Catalogue (`star-catalog.js`, generato da `tools/stars.mjs`); moto proprio applicato all'epoca, riscritto da `refreshStarEpoch()` ogni 182 giorni. La coda del buffer stelle (`PLANET_POINTS` = 40 slot) contiene i corpi non risolti scritti da `uploadPlanetPoints()` alla loro magnitudine apparente (`apparentMagnitude()` in `math.js`, testata).
- Tempo luce: `updateWorld(days, camera)` valuta ogni sistema planetario a t − d/c (`lightDelay`, `observerPositionAU()` in `ephemeris.js`); senza osservatore è geometrico. `?nolighttime` lo disattiva. Un corpo visitato ha ritardo ~0.
- Comete (Halley, Hale-Bopp, NEOWISE): `cometScale` in `data.js` moltiplica l'attività e sposta l'innesco oltre 5,5 AU; dentro la chioma la luce diffusa si spegne vicino al nucleo (`inside` in `W_GLOW`). `perihelia` in `data.js` ancora l'anomalia media alle date reali; `updateCometState()` calcola attività (r⁻⁴), lunghezza della coda in unità display e direzione di moto, passata nei record negli slot degli anelli (21-22, codificati perché i test anello restino falsi) e 29-30.
- GRS: la longitudine (`lonF` in `surf()`) e `TOUR_FEATURES.grs` devono restare la stessa formula.
- Io: `IO_VENTS`/`IO_RINGS` (W_BODY) e `IO_PLUMES` (W_GLOW); in WGSL l'ultima riga di un array con commento `//` deve chiudere `);` su una riga nuova (il minificatore toglie i commenti fino a fine riga).
- Hook di debug: `__look`, `__lookAt(id, fov, dyaw, dpitch)`, `__day(iso)`, `__light()`, `__mags()`, `__body(id)`.

## Note 2026-12-12 (seconda parte)

- Cielo: `zodiacalLight()` in `shader-sky.js` integra lungo il raggio la nube di polvere Kelsall/Hong dalla posizione VERA della camera (`displayToAU`); `outerContext()` disegna eliopausa/termination shock (>22 AU) e la nube di Oort (>250 AU). Le stesse forme sono in `heliosphereRegion()` (`hud.js`): se cambi l'una, cambia l'altra.
- `flightSpeedLimit(trueScale, sunDistance)` (`math.js`) cresce con la distanza dal Sole, altrimenti l'eliosfera è irraggiungibile.
- Audio: niente note casuali. `createSonification()`/`scheduleSonificationEvents()` in `audio.js` suonano le "voci" reali (p-mode solari, chorus/whistler terrestri, burst decametrici gioviani modulati da Io, SKR di Saturno, plasma interstellare); i pesi di prossimità vengono da `sonificationWeights()` in `main.js`.
- Touch: `touchDevice` (`dom.js`). Un dito orbita (`orbitCameraBy`), pinch zoom, due dita guardano; nel tour swipe = `skipTourShot`, tap = `stopTour`. La classe `fv` sul body mostra il pad di volo solo in free view; `applyBodyClass()` va chiamata quando cambia `freeView`.
- Urano è una foschia quasi uniforme: in `gasBands()` il dettaglio ravvicinato (`deck`, `eddyA`) è ridotto per i giganti ghiacciati. A piena forza compariva avvicinandosi, come se la superficie cambiasse.
- Terra: i fulmini (`boltEmit` in `earthA`) dipendono da `U.cam.w` e dalla ITCZ stagionale; l'emissione è compensata per il fattore `(1 - 0.75*cloud)` applicato a `s.emis`.
- `NEAR` non è più costante: `updateNearPlane()` (`scene-uniforms.js`) lo porta a una potenza di due sotto il 30% della distanza dalla superficie più vicina (max `NEAR_MAX` = 0.01). Tutti i pass leggono `U.upv.w`: non cablare 0.01 negli shader. Il margine di collisione in `pushCameraOutOfBodies` è `min(0.02, R·0.1)`.
- Orbite iperboliche: per `el[1] >= 1` gli slot sono `[q, e, i, giorno del perielio da J2000, ϖ, Ω]` (`hyperbolicPosition` in `kepler.js`); i percorsi sono aperti fino a 60 AU e non vanno chiusi (`closeSampledLoop`).
- Crateri con nome: `namedBasin(p, lat, lonE, raggio°, profondità, picco)` in `shader-bodies.js` (Ceres, Stickney, Herschel, Rheasilvia/Veneneia). I corpi che condividono un `kind` (27, 28, 31) si distinguono per `seed` (`abs(seed - x) < 0.05`): se cambi un seed in `data.js`, aggiorna lo shader.

## Note 2026-12-12 (terza parte)

- Particelle degli anelli: vivono nel frame del corpo, che ruota con il pianeta. L'angolo avanza a `segno(wdot)·n(r) − wdot` (`RPU.w.x` = spin rad/giorno, `RPU.w.y` = segno, `RPU.w.z` = tempo avvolto a 64 giorni). Anche `ang` in `W_RING`/`ringDensity` è nel frame del corpo: un fenomeno che co-ruota con il campo magnetico (spoke) usa `ang` così com'è; uno kepleriano (archi di Adams, 283,81 °/giorno relativi) sottrae `fract(U.misc.x · rate)`.
- `ringDensity` è in `W_RINGS` (sempre incluso con `W_BIND`), quindi può leggere `U`.
- Colori stagionali dei giganti: `sunObj.z` in `surf()` è il seno della latitudine subsolare (Saturno blu nell'emisfero d'inverno, cappuccio di Urano sul polo estivo).
- Sciami meteorici: tabella unica `METEOR_SHOWERS` in `events.js` (λ☉ J2000, ZHR, semilarghezza). `W_BODY` la riceve come costante WGSL generata (`W_METEOR_TABLE`, stringa normale): non interpolare `${}` dentro un letterale `/*wgsl*/`, il minificatore di `build.mjs` si ferma al primo backtick annidato e lascia lo shader non minificato (+55 kB).
- Card info: righe calcolate in `hud.js` (`meteorRow`, `lunarPhaseRow`, `seasonRow`) con helper puri testati (`meteorShowerActivity`, `lunarPhase`, `planetSeason` in `events.js`/`math.js`). `planetSeason` misura l'obliquità rispetto alla normale dell'orbita (`el[2]`, `el[5]`), non all'eclittica.
- Aurora terrestre: centrata sul dipolo IGRF 2025; Kp per finestre di 1,5 giorni da hash, tempeste più frequenti al massimo solare. Macchie, corona e aurora leggono `solarActivity(t)` (W_LIB), generata da `SOLAR_CYCLES` in `math.js` (`W_SOLAR_TABLE`): stessa tabella per JS (testata, card del Sole) e WGSL.
- GRS: dimensione funzione della data (record Simon 2018/JUPOS), tenuta al valore 2025 dopo; il tour (aprile 2031) la mostra a ~13 700 km.


## Note 2026-12-12 (quarta parte)

- Fenomeni datati: tabelle JS in `events.js` (`SATURN_STORMS`, `NEPTUNE_SPOTS`, `SEB_FADES`, `SL9_IMPACTS`), compilate in WGSL da `W_DATED_TABLES` (`GWS_TABLE`, `NDS_TABLE`, `SEB_TABLE`, `SL9_TABLE`) e lette da `datedWeather()` per la riga "Weather" della card; altre in JS (`MARS_DUST_STORMS`/`globalDustStorm()` in `events.js`, `SOLAR_CYCLES`/`solarActivity()` in `math.js`). Giorni da J2000; fuori dagli anni osservati, Nettuno usa epoche da hash e il Sole cicli medi.
- WGSL: `pow(x, y)` con `x < 0` è indefinito per specifica (con esponente costante 2.0 su Metal funziona, ma non contarci): nel codice nuovo scrivi `q * q`. Se poche macchie solari sembrano un bug, è statistica: i gruppi vivono 24 giorni e metà sono sul lato nascosto, confronta più date.
- Lune retrograde (Tritone): l'asse del corpo è la normale all'orbita, quindi punta al sud IAU. In `surf()` Tritone usa `pI = (p.x, -p.y, -p.z)` per lat/lon IAU e riporta il gradiente con lo stesso segno.
- `__pose` non aggiorna le label DOM: nelle shot headless possono restare quelle della posa precedente.
- Pose: `jupitersl9` (1994-07-25) e `neptunegds` (sorvolo Voyager 1989) hanno una data propria.

## Note 2026-12-12 (quinta parte)

- Eventi: `EVENTS` accetta un quinto campo opzionale `{ look, fov, limb, rise }` (`limb`/`rise`: camera bassa sulla superficie del corpo a fuoco, `eventViewPose()` in `camera.js`, usata da Earthrise); l'esposizione segue il corpo guardato finché resta nell'inquadratura (`exposureSubject()`); `startTravel(index, instant, view)` lo applica sia nel volo animato sia nello snap con `prefers-reduced-motion` (Chrome headless e questo Mac lo hanno attivo: senza il ramo snap la vista verrebbe ignorata).
- Voyager: `flybys` in `data.js` (pianeta, istante del massimo avvicinamento, distanza dal centro in km). `flybyCruisePosition()` (`vsop87.js`, testata) interpola raggio e direzione tra i waypoint; `placeProbeAtEncounter()` (`ephemeris.js`) entro ±40 giorni disegna la sonda rispetto al pianeta, sul lato illuminato, alla distanza vera. Quattro anni dopo l'ultimo incontro riprende la traccia rettilinea.
- Le shot headless con `?shot=1` non animano i voli: per provare un evento apri la pagina senza `shot=1`, clicca il pulsante e attendi.

## Note 2026-12-12 (sesta parte: fluidità)

- Etichette: `updateLabels()` gira **a ogni frame** (non più a 30 Hz, che le faceva rincorrere i pianeti). Ogni corpo è proiettato una sola volta in `labelScreen` con `projectTo(out, x, y, z)` (senza allocazioni); il DOM non viene mai letto nel ciclo e un elemento è scritto solo se cambiano stato, posizione (>0,05 px) o opacità. Non reintrodurre letture di `clientWidth`/`getBoundingClientRect` nel frame loop: usa `viewCssWidth`/`viewCssHeight` (aggiornati in `resizeRenderer`). Le etichette visibili hanno `will-change: transform`; un'isteresi (gap 2 px invece di 6, distanza dal primario 10 invece di 12) evita lo sfarfallio.
- HUD: `setText()`/`setHtml()` in `hud.js` scrivono solo se il contenuto cambia; non scrivere `textContent`/`innerHTML` incondizionati in `updateHud()` (gira 4 volte al secondo). La live region `#sr` resta esclusa di proposito.
- Bake della superficie: `BAKE_JOBS` divide ogni faccia in bande di righe da al massimo `BAKE_TEXELS_PER_FRAME` texel (`BK.b.y`/`BK.b.z` = prima/ultima riga); un dispatch non deve mai superare il budget, o il cambio di focus torna a scattare.
- Ombre: nel body shader `shadowCast`/`ringShadow` sono valutati solo dove `ndl > -max(termWidth, 0.02)`; nell'atmosfera solo per i campioni con `sunSide > 0`. Altrove il loro contributo è moltiplicato per zero. Non riportarli dentro `select()`, che valuta entrambi i rami.
- Misure GPU su questo Mac: il clock della GPU cambia (stessa posa a 6 ms o a 30 ms). Confronta il **minimo** di `__gpuTotalHistory()` su più ripetizioni, e controlla che non ci siano Chrome headless orfani (`pgrep -fl remote-debugging-port`) prima di misurare.

## Note 2026-12-12 (settima parte: tour 2034)

- Il tour è ancorato all'eclissi totale del 20 marzo 2034 (Ciad, `findGreatestEclipse`, cache in `tourGreatestEclipse()`). La chiave d'arrivo `arrive: { eclipse: 'totality', lead }` risolve il giorno di partenza; il frame `'site'` (`tourFrame`) è il punto della linea centrale nel frame della Terra, `ground: true` disattiva la collisione con la Terra (`pushCameraOutOfBodies(…, skipIndex)`).
- In scala cinematica il Sole è 2,4° visto dalla Terra: per l'eclissi `sunRadiusScale` (`ephemeris.js`) lo riduce al diametro angolare vero (`tourTrueSunScale()`); `stopTour()` lo riporta a 1. Le ombre usano già `U.misc.z`.
- Velocità: `TOUR_SPEEDS` [0.5, 1, 2, 5], `setTourSpeed()`; a 5× la classe `tq` sul body nasconde didascalie ed etichette. Musica: `startMusic`/`stopMusic`/`updateMusic(intensità, bloom, dt)`/`playMusicCue` in `music.js`; il parametro `music` delle chiavi è l'intensità; `ambienceGain` (`audio.js`) abbassa l'ambiente durante il tour.
- Le corse con anelli illuminati da sud (Saturno 2034) usano `run.south` (alto = −z eclittico), esteso alle lune che seguono, altrimenti la camera si capovolge.
- Anelli di Saturno vicini: il foglio di `W_RING` sfuma in distanza logaritmica 0,022–0,17 R con rumore a grumi, lascia un pavimento traslucido scuro (`nearC`/`nearA`) e non sfuma se la camera è oltre 0,045 R dal piano. Quando è assottigliato scrive la profondità appena davanti al pianeta (`planetHit`), non 1e-9: altrimenti il test di profondità lo taglia davanti al globo. I frammenti di `W_RINGNEAR` hanno la tinta regionale e un'uscita sfalsata nell'ultima cascata.

## Note 2026-12-12 (ottava parte: navigazione)

- Fly-to (`createTravel`/`travelPath` in `camera.js`): arco di Bézier che parte dal mondo lasciato (`travelOrigin`) e si stacca dal Sole, passato (in distanza logaritmica e direzione attorno alla destinazione, `hand`) a un arrivo log-polare: la distanza cala dello stesso fattore a ogni istante e il rilevamento ruota uniforme, così il mondo davanti non scivola di lato. `travelLift()` alza il tratto log-polare fuori dall'eclittica se passerebbe a meno di 4 R dal Sole. Lo sguardo è uno slerp di quaternioni da `q0` al bersaglio (segno tenuto continuo, `travel.qt`) sul primo `TRAVEL_TURN` del viaggio; la durata cresce con l'angolo da girare (picco ~120 °/s). L'easing è una smootherstep piena: si arriva fermi.
- `window.__travel(da, a, passo, frames, until)` traccia un fly-to anche con reduced motion: velocità di svolta massima, distanza minima dalle superfici, campioni; con `until` lascia la camera a metà volo per una shot. Misure: svolta di picco 46–218 °/s (prima 78–1248), nessun passaggio nel Sole (prima Marte→Giove e Terra→Venere a 0,12 R).
- Input: rotella e orbita col tasto destro passano da `queueZoom`/`queueOrbit` e sono applicate in `updateGlide(dt)` (zoom in log dell'altitudine, ~11/s; orbita ~26/s); al rilascio un'orbita ancora in moto prosegue e rallenta (`releaseOrbit`, decadimento 2,4/s), si ferma con un clic, un viaggio, il tour o la spinta. Lo zoom in avanti segue il raggio sotto il cursore (`zoomTowardFocus(fraction, ndcX, ndcY)`): il punto sotto il cursore resta fermo. Il pinch touch resta diretto. In headless "Free explore" prende il pointer lock, che disattiva il trascinamento: nei test chiama `document.exitPointerLock()`.

## Note 2026-12-12 (nona parte: tour 1:1)

- Il tour gira sempre in scala 1:1: `startTour()` salva `trueScale` e chiama `setTrueScale(true)` (`actions.js`, ricostruisce orbite e posizioni senza toccare la camera); `stopTour()` ripristina la scala dell'utente tenendo la camera allo stesso offset dal corpo a fuoco (posa standard se l'offset è oltre 200 R). Se il tour finisce (`stopTour(true)`, anche saltando oltre l'ultimo capitolo) torna alla schermata del titolo: focus iniziale, `experienceBegun = false` (orbita lenta del menu), dissolvenza dal nero.
- Le pose del tour vanno pensate in 1:1: il Sole visto da Mercurio è largo ~0,7°, per questo il transito usa d 380–700 R e un obiettivo di 2,6–3,4°.
- `updateTourCamera` non limita il pitch: un limite a ±86° creava uno scatto quando una svolta passava vicino allo zenit (volo Encelado→Urano).

## Note 2026-12-12 (decima parte: sonde, tempo-luce, piccoli fix)

- Sonde: `R = 0.012` (~76 km) serve solo a etichette e picking. Collisione, piano `NEAR`, zoom (`innerRadius`) e distanze HUD usano `physicalRadius(body)` (`body-pose.js`, ~100 m per le sonde): con `R` la camera veniva respinta a 84 km e l'inquadratura a 2 km di `viewDistanceFor` non era mai raggiunta.
- `body.mode` non esiste: il modo orbitale di una sonda è `body.probe.mode` (il ramo LEO di `__shot` non girava mai).
- Teletrasporti: `snapPose()` e `__shot` chiamano prima `settleWorldForTeleport()`, che riporta le posizioni a quelle geometriche (ciò che vede un osservatore accanto alla destinazione). Senza, le posizioni restano ritardate per la camera di partenza (anche ore luce) e un'ISS o una luna veloce salta di gran parte dell'orbita al frame successivo.
- Marker (`W_MARK`): centri camera-relativi, scartati a `U.upv.w`, non a 0.01.
- `Now`/`T` riportano anche la velocità al tempo reale (`jumpToNow()`).
- Minimappa: la dimensione CSS arriva da un `ResizeObserver` (`mapCssSize`), mai da `clientWidth` nel frame loop.
- Posa `iapetus`: guarda dritto (sunBias 0) a −0,75 rad, dentro l'emisfero scuro vicino al confine; con sunBias 0,5 la camera scivolava sul lato chiaro e il disco era tutto bianco.

## Note 2026-12-13 (anelli di Saturno Cassini)

- Profilo radiale di Saturno (`rings.js` / `gpu-textures.js`): LUT `8192×1` `rgba16float` con 14 livelli mipmap (`buildSaturnRingMipChain`, media pesata su `tau + 0.01` per `albedo`, `warmth`, `dust`). Copre anello D, C con plateau e ringlets di Titano/Maxwell, B1–B4 (nucleo opaco B3), Divisione di Cassini (Huygens, Laplace, tripla banda), A (Encke/Pan, Keeler), Divisione di Roche e anello F.
- Shading degli anelli (`shader-lib.js` / `shader-bodies.js`): trasferimento radiativo a due facce (riflessione + trasmissione diffusa di Chandrasekhar senza singolarità, attenuazione del nucleo B3 in controluce, doppia funzione di fase macro/Mie con opposition surge e forward-scatter), onde di densità spirali Lin-Shu + bending wave Mimas 5:3, self-gravity wakes a 22°, asimmetria quadrupolare dell'anello A, anello F multi-filamento intrecciato, ombre con penombra solare e frangia di rifrazione atmosferica, `ringSelfShadow` normalizzato sul doubling locale.
- `W_RINGNEAR`: frammenti di ghiaccio d'acqua sfaccettati con specular GGX, traslucenza ai bordi e Saturnshine dorato direzionale; `bodyPose()` inquadra i mondi con anelli spessi dal lato illuminato di default (override tramite parametro `side`).
- Test: 81 verdi.

## Note 2026-12-13 (decima parte: cascate persistenti & LOD impostor 2-pass)

- `W_RINGNEAR` (8 cascate su `RING_NEAR_GRID`, high 56 → ~0.90 `R_S` = ~54,000 km) e `W_BELTNEAR` (6 cascate 12×12×10, `BELT_NEAR_INSTANCES = 8640`): rimosso il fade interno (`if (level > 0u)`) così i massi restano persistenti fino al near-clip senza spawn casuali; rimosso il pop di profondità (`select(1e-9, ..., alpha > 0.5)`); aggiunto wrapping azimutale periodico `slotsPerRev` e culling frustum/globo nel vertex shader.
- Pipeline 2-pass per massi/asteroidi (`gpu-pipelines.js` / `renderer.js`): `ringNearFarPipeline` e `beltNearFarPipeline` (`vsFar`/`fsFar`, `noWrite: true`, impostore ellissoidale analitico per `pix < 4.2 px`) seguiti da `ringNearPipeline` e `beltNearPipeline` (SDF raymarched adattivo per `pix >= 2.8 px`), con attivazione EU 3D continua `distanceToRing()` (`math.js`) per Saturno e `axial < 0.44 R`.
- `W_RING`: dissoluzione vicina estesa (`log2(0.042)..log2(0.42)`, `smoothstep(0.06, 0.25, |ro.z|/R)`), wakes 22° spezzate via phase-warp organico + straw masking, e soppressione massi nelle bande polverose D/F (`lut.a`).
- Test: 82 verdi (`regression.test.mjs`).

## Note 2026-12-17 (marker fisici, foto)

- Marker (`uploadMarkers`): la luminosità e la dimensione seguono `markerVisibility(magnitudine, separazione dal Sole, raggio del Sole)` (`math.js`, testata) e si spengono nel bagliore solare. In 1:1, con i nomi spenti o in modalità foto restano solo i punti fisici (`uploadPlanetPoints`); le sonde e il corpo a fuoco tengono il marker, tranne in foto.
- Foto (`captureStill` in `actions.js`): rende 2× la risoluzione d'uscita (7680×4320 per il 4K) a dettaglio pieno e la riduce in un canvas 2D **nello stesso task** (`drawImage` del canvas WebGPU prima della presentazione): niente frame di rAF o resize adattivo in mezzo. `photoPixelScale` (`U.solar.w`) = pixel renderizzati per pixel di schermo: allarga la PSF delle stelle, misura i punti dei pianeti in pixel di schermo e aggiunge livelli in testa alla catena bloom, così stelle e alone hanno nella foto la stessa dimensione angolare che a schermo. Uscire dalla modalità foto azzera `photoFilter`.
- Hook: `__photoMode(on)`, `__photoFilter(i)`, `__photo()` (PNG base64 dello scatto).
- Ombra degli anelli sul globo (`ringShadow` in `shader-lib.js`): il footprint passato è l'ampiezza radiale sul piano degli anelli coperta dal pixel, cioè `fwidth(ringShadowRadius(...))` calcolata in flusso uniforme prima del ramo `lightable` (`ringFp`); il filtro è mezzo pixel. Una stima isotropa 1/tan(elevazione) sfocava le righe in bande arrotondate che sembravano in rilievo; il footprint del globo da solo le faceva puntinate. L'atmosfera passa `ds * 0.5 * ringStretch`. L'elevazione minima per la profondità ottica obliqua è 0,035. Hook `__place(id, a, b, c, lookId, fov, dyaw, dpitch)`: camera nel frame del corpo allineato al Sole, in raggi; `__day(iso)` prima di `__place` per una data (la modalità shot la fissa).
- Sole dietro gli anelli: la fotosfera è ~1e5-1e6 volte più luminosa del ghiaccio illuminato, quindi `sunThroughRing(T)` (`math.js`, `SUN_RING_CONTRAST`) satura finché T > ~1e-5. `W_RING` aggiunge al disco la parte mancante (`seen - tView`); `ringLineTransmission()` (`rings.js`, puro) dà T lungo la linea camera–Sole come la disegna `W_RING` (compreso il dissolvimento vicino). Il bagliore lontano del Sole in `W_GLOW` (`far > 0.98`) scrive profondità 1.0 e non viene tagliato da anelli o pianeti: lo scala `U.sunx.x` = `sunGlareScale` (occultazione dei corpi × visibilità attraverso gli anelli), che moltiplica anche il flare (`sunVisible`). `Uni` ora ha 84 float (`sunx`).
- La visibilità del Sole attraverso gli anelli è la media della trasmissione su 5 punti del disco (`SUN_DISC_SAMPLES`): proiettato sul piano degli anelli a Sole basso, il disco copre ~±0,06 R di anellini. Con `far > 0.98` il bagliore copre anche il disco stesso (un Sole coperto per metà resta una macchia di luce). Hook `__sunRing()`: raggio di attraversamento della linea camera–Sole e `sunGlareScale`.
- Foschia di Saturno in `W_GLOW`: scala d'altezza 0,0016 R (~100 km) e lobo di Mie in avanti ×1,3 (gli altri corpi ×2,6). Prima il bordo in controluce era un arco bianco-azzurro spesso, visibile anche attraverso gli anelli.

## Note 2026-12-18 (Sole coperto dai massi, LOD in foto, polvere di Marte)

- Visibilità del Sole sulla GPU: `W_SUNVIS` (`shader-post.js`) legge 52 punti del disco nel depth risolto, dopo il pass di scena; un punto è nascosto se c'è una superficie solida davanti alla faccia vicina del Sole, tranne il foglio degli anelli di Saturno (riconosciuto confrontando la profondità con il piano `U.sunv.xyz`), la cui trasmissione è già nel termine CPU `U.sunx.z`. Il risultato (`sunVisBuffer`) è copiato in `U.sunv.w` all'inizio del frame successivo con `copyBufferToBuffer`, dopo l'upload degli uniform. Il bagliore lontano e il flare usano `min(occultazione CPU, GPU) × anelli`: così un masso, un asteroide o una luna irregolare davanti al disco lo spengono. Il nucleo stretto del bagliore scala con il cubo della parte solida visibile, le ali linearmente: altrimenti sul masso restava il disco del Sole o un anello simmetrico (una finta eclissi). Il depth resolve gira ogni frame in cui il Sole è davanti (`sunMeasureThisFrame`), la Hi-Z resta a frame alterni. Hook `__sunVis()`.
- Massi degli anelli e della fascia (`W_RINGNEAR`, `W_BELTNEAR`): `pix` è in pixel dello SCHERMO (diviso per `U.solar.w`), così una foto 2× a 4K sceglie gli stessi livelli (impostore/raymarch) dello schermo; prima i sassi piccoli passavano da puntini luminosi a ellissoidi scuri. Solo il numero di passi del raymarch usa i pixel renderizzati.
- Atmosfera di Marte (`W_GLOW`, `marsDust`): estinzione quasi grigia, lobo in avanti g≈0,68 e albedo di singolo scattering (0,97, 0,80, 0,60): la luce diffusa dalla polvere è color caramello. Con l'estinzione colorata come Rayleigh e un lobo bianco, a fase alta la falce diventava crema e poi bianco-azzurra e nascondeva la superficie.

## Note 2026-12-21 (Terra, corona in totalità)

- Nuvole della Terra (`W_BODY_EARTH`): `earthWeather(q)` lavora nel frame delle nuvole (`cp`, che deriva verso est) e restituisce le coordinate avvolte attorno ai cicloni, il fronte e la lingua secca. La climatologia (`EARTH_CLIMATE_DATA`: aridi, umidi, stratocumuli, in quest'ordine) è invece fissa in lat/lon: se aggiungi una regione aggiorna i conteggi e il limite del ciclo (c'è un test). La copertura è `smoothstep` di `field`: il dettaglio fine va sommato a `field`, non a `cov`, altrimenti i bordi tornano sfocati. `fpc = fp * 0.55` vale solo per le nuvole.
- Rilievo della Terra: il canale G di `tLand` è solo la distanza dalla costa. Le montagne vere sono in `EARTH_HIGHLANDS_DATA`; senza quella maschera pianure e deserti tornano bitorzoluti.
- Velo atmosferico: con fasi normalizzate sulla sfera il guadagno fisico è π; sul disco della Terra si usa quello, sul bordo 6,6. Valori più alti sul disco rendono rosa l'Australia e pallidi gli oceani.
- Sole lontano in `W_GLOW`: il bagliore copre anche il disco (`x < 1`), quindi ogni `exp(-(x - 1) * k)` va limitato con `max(x - 1.0, 0.0)`, altrimenti inf · 0 = NaN (buco nero nel Sole). In totalità (`U.sunx.y` ~ 0) il bagliore è spento e `totality` disegna la corona con la sua profondità vera, così la taglia il bordo della Luna: controlla `tour:59` dopo ogni modifica all'occultazione.
- Hook `__anim(secondi)`: fissa l'orologio dell'animazione, fermo in modalità shot, per vedere fulmini, aurore e meteore.

## Note 2026-12-21 (Plutone, Titano)

- Plutone (`kind == 10u` in `W_BODY`): geografia in lat/lon IAU dalla mappa New Horizons. `dW` è la distanza con segno dalla riva di Sputnik Planitia (> 0 dentro); montagne, margini e celle derivano da lì. Il centro del cuore compare anche in `shots.js` e in `TOUR_FEATURES.heart`: un test controlla che coincidano. Il rilievo resta basso di proposito: con crateri deformati e bump forte il globo sembra una pallina da golf.
- `cellBorder()` (W_BODY) disegna celle poligonali (27 hash): usala solo dietro un controllo sul footprint.
- Foschia di Plutone e Titano (`limbHaze` in `W_GLOW`): funzione continua dell'altezza a cui la linea di vista sfiora il bordo, senza raymarch né gusci discreti. Per Titano il bordo visibile è la foschia principale (~220 km sopra la superficie); fuori dal disco è pesata con `1 - disc` per l'anti-aliasing. Il guadagno è π.
- Orbite delle lune (`buildMoonOrbitPaths`): punti relativi al pianeta, mai assoluti. In float32 assoluto a 35 UA in scala 1:1 il passo è ~400 km e la linea di Caronte usciva seghettata. L'ancora camera-relativa (`Ink.anchor`, `PV.anchor`) è calcolata in doppia precisione in `scene-uniforms.js`.

## Note 2026-12-21 (Giove, Luna)

- `fbmC` divide per il peso delle ottave sopravvissute: la dissolvenza finale (`smoothstep(1.0, 0.55, fp * 3.4)`) è ciò che impedisce alla prima ottava di apparire di colpo a pieno contrasto (disco di grana dal bordo netto al centro dello schermo). Non usare soglie strette (`smoothstep`) su `fbmC` a una sola ottava visibile: disegnano la griglia del rumore (trattini della Luna, quadratini di Callisto).
- Giove: la geometria della GRS (`gdx`, `gdy`, `ge`) è calcolata prima delle bande e segue la latitudine vera, non `latW`; `latW` viene compresso attorno alla macchia, così i getti la aggirano. Gli ovali piccoli si spengono con `clear`. La posa `jupitergrs` usa un `sunBias` basso: con 0,5 la macchia finiva fuori quadro.
- Luna: `MOON_MARIA_DATA` è [lat, lon, semiasse E-O, semiasse N-S, peso], al massimo 32 righe (maschera u32). I mari si uniscono con un'unione morbida esponenziale; il cutoff della griglia (1,75) deve restare oltre la soglia della riva più il rumore (c'è un test). Niente `warpP` sui crateri: li deforma in vermi.

## Note 2026-12-21 (prestazioni vicino ai pianeti)

- Misura sempre con `node tools/bench.mjs --a vecchia.html --b nuova.html --poses marsclose,earthclose --stills dir` (massimo due build; `--passes` per il costo di ogni pass). Una posa può essere una chiamata JS come `__place('mars',0.99,0.3,0.05)`. Nelle viste leggere la GPU abbassa il clock: lì i millisecondi non sono confrontabili.
- Campi cotti (`field-bake.js`): maschere, warp e ottave basse dei rumori sono valutati una volta in un cubemap 512² (12,6 MB per livello) e letti con `fbmLF`/`fbmCF(base, K, p, oct, fp)`, che calcolano solo le ottave da K in su. Se cambi coordinate, scala, offset o seed di un rumore in `surf()`, `earthA()`, `gasBands()` o `saturnBands()`, cambia anche la riga gemella in `fieldTexel()`: un test confronta le due. `?nofield` li disattiva; `__info()` mostra `field=<corpo>`. I campi valgono solo con `fp < FIELD_MAX_FP`; un campo che dipende da tempo, stagione o Sole non va cotto.
- Varianti (`sceneVariant()` in `gpu-pipelines.js`): gli shader dei corpi e del bagliore sono specializzati per `kind` con le costanti `override` `KIND`, `RINGLESS`, `REGULAR`, compilati in modo asincrono; fino ad allora disegna la pipeline generica. Leggi il kind con `kindOf(b)`, mai da `b.e.w`. `?dbg=novariant` le disattiva.
- Notte (`nightIsBlack()` in `shader-lib.js`): oltre il terminatore, senza pianeta genitore e con ACES, resta solo il chiaro di stelle, sotto mezzo livello di display: la superficie non viene calcolata. Una nuova luce notturna deve entrare in quella condizione (sulla Terra: città, aurora, temporali decidono se servono le nuvole; le meteore non ne dipendono).
- `vnoise` deve conservare l'ordine delle operazioni di `hash13`: `fract()` di un prodotto vicino a 20000 amplifica gli arrotondamenti e una forma algebricamente uguale sposta le nuvole di ~12 px. `ridgedStep()` dà valore e tre differenze finite condividendo gli hash.

## Note 2026-12-21 (anelli di Saturno)

- Il profilo è scritto in km (`SATURN_GAPS_KM`, `SATURN_RINGLETS_KM`, `SATURN_RADIUS_KM = 60268` in `rings.js`): bordi e lacune dalla tabella PDS Ring-Moon Systems Node. Sono approssimati i plateau dell'anello C, sintetica la struttura fine. Se sposti un bordo, controlla anche i raggi scritti in `W_RING` (risonanze, F, Encke) e `ring` in `data.js`.
- Queste note sostituiscono quelle del 12 e 13 dicembre su `ringSelfShadow`, dissolvenza del foglio e LUT ring-on-ring. La LUT Monte Carlo è stata tolta: all'equinozio disegnava macchie che non esistono.
- `W_RING` ombreggia più raggi per pixel (`RING_TAPS` in `quality.js`: 5/3/2) e media il risultato. La luce non è lineare in tau: mediare tau e poi ombreggiare lava via le bande e spezza le lacune in perline. Un dettaglio nuovo va dentro il ciclo e deve spegnersi con l'impronta del pixel (`fr` radiale, `fa` asse lungo).
- Foglio vicino: `nearA`/`nearC` in `W_RING` e `ringSheetPresence()` in `rings.js` sono la stessa formula (la seconda decide quanto Sole passa); cambiale insieme. Lo stesso vale per la soglia `smoothstep(2.0, 3.7, tau)` del fascio diretto.
- `updateNearPlane` conta anche la distanza dagli anelli, altrimenti il piano vicino taglia i frammenti di `W_RINGNEAR`.
- Ombre delle lune sugli anelli (`ringMoonShadow`): solo con il Sole basso sul piano (`abs(sd.z) < 0.14`). Date utili: 2025-05-21T18Z Teti, 2025-05-24T18Z Mimas.
- Hook `__ring(r, h, dr, da, dh, fov, angle)`: camera ravvicinata sugli anelli, in raggi di Saturno. `__place` ha l'alto sull'eclittica e da vicino li manca.

## Note 2026-12-21 (Sole, orbite)

- Linee delle orbite: i punti campionati sono solo un'approssimazione (epoca passata, corde, float32). `anchorPath()` (`orbits.js`) trova il punto della linea più vicino al corpo e lo scarto; `Ink.pin` lo porta in `W_ORBIT`, che lo applica pieno sul segmento del corpo e lo sfuma nel 4% del percorso. Non disegnare una linea senza il suo `pin`. Per le orbite kepleriane la frazione viene dall'anomalia vera (`keplerPathFraction`), non dalla ricerca: su una cometa molto eccentrica la ricerca può prendere il ramo sbagliato.
- Una luna mossa da una teoria (`updateMoonBodies`) deve avere la stessa teoria in `moonTheory()`. Le linee delle lune si ricostruiscono ogni 30 giorni simulati, non a ogni frame. Gli elementi osculanti in `data.js` per Galileiane e Saturniane non descrivono la loro posizione.
- Sole (`shader-sun.js`): lunghezze in raggi solari. `sunRegion()` è l'unica tabella delle regioni attive: macchie, facole e archi la leggono tutti, così ciò che sta sul bordo corrisponde a ciò che ruota sul disco. Il numero di regioni segue `U.solar.x`.
- `sunSheet()` interseca il raggio con un foglio verticale: protuberanze e archi restano fermi nello spazio mentre la camera gira. Di taglio si spengono (`smoothstep(0.04, 0.45, abs(den))`), altrimenti diventano fasci di luce.
- I raggi della corona si campionano sul piano del cielo attorno all'asse camera-Sole, non nel punto di massimo avvicinamento: quello ruota con `x` e da vicino li trasforma in nuvole.
- Il bianco del disco è voluto. Il contrasto (`pow(tone, 0.95)`) agisce sulla luminanza, non per canale: per canale il bordo diventa verde oliva. `net`, `frag` e granuli si spengono con `fpe`, il footprint allungato verso il bordo.

## Note 2026-12-21 (tour: regia a stacchi)

- Le durate di `TOUR_KEYS` sono in battiti (`beats`, interi, `TOUR_BEAT` = 60/72 s): gli stacchi cadono sul tempo della musica. Una chiave con `cut: true` inizia una nuova inquadratura e la chiave precedente ha `beats: 0`; un test lo controlla, insieme alla durata totale (170-225 s) e a una novità almeno ogni 15 s.
- Attraverso uno stacco nulla viene mediato: la finestra del filtro usa solo i campioni della stessa inquadratura (`plan.cuts`), le posizioni tornano geometriche e l'esposizione scatta al valore giusto (`tourCrossCut`). La data può saltare (`arrive.date`, `arrive.phase`, `arrive.facing`).
- `arrive.phase` è la fase del pianeta visto dalla sua luna (gradi, 0 = pieno); con `toward: 'jupiter'` e az vicino a PI la luna è davanti al pianeta.
- `chase: true`: lo sguardo segue la traccia; `tilt` 0 = in basso, 1 = orizzonte. `bank` e `shake` in radianti; `shake` è nullo con reduced motion.
- `system: true` usa un riferimento fisso tra le stelle. Con la direzione della Terra, a 36 giorni/s, la camera girava con lei a 36 °/s.
- Le linee delle orbite seguono `tour.ink` (voli e finale). `updateTourOdometer()` mostra tempo-luce, UA e multipli di c reali.
- In `__tourPlan(1/60)` i salti di rotazione sono ammessi solo agli stacchi; altrove il massimo è ~100 °/s.
- Le sonde sono disegnate come punti: non danno un'inquadratura ravvicinata.
- Valles Marineris (`shader-bodies.js`): da vicino (`vmNear`) ha fondo piatto e pareti scure; da lontano resta la linea morbida di prima.

## Note 2026-12-22 (fluidità del tour)

- Cotture: mai più di `BAKE_TEXELS_PER_FRAME` texel per frame (2^16; 2^15 nel tour, 2^17 per i campi di rumore). Fette più grandi superavano il frame sui mondi costosi e accodavano fino a 58 ms di lavoro sulla GPU, proprio agli stacchi.
- Nel tour `pickTourBakeTarget()` prepara la superficie del mondo successivo durante l'inquadratura precedente. Un mondo che arriva prima che la cottura possa finire resta procedurale.
- Compilazione degli shader: in Firefox `createRenderPipelineAsync` gira sul thread che esegue la coda GPU, quindi ogni pipeline nuova ferma l'immagine per 0,3-0,5 s (la prima volta: poi risponde la cache di sistema). `trackCompile()` lo misura (`compilesStall`: `null` finché non si è vista una compilazione vera, perché quelle in cache non dicono nulla). `warmSceneVariants()` compila uno alla volta gli shader e le cotture di campi del tour già dalla schermata del titolo (`warmTourFromTitle`); `prepareTour()` tiene l'orologio fermo sul nero finché servono, solo dove la compilazione blocca. Durante il tour `sceneVariant()` non compila mai a richiesta: un corpo nuovo in `TOUR_KEYS` viene preparato da solo, uno sullo sfondo usa lo shader generico.
- Prova il tour anche in Firefox e con la cache fredda: cambia una costante in uno shader, altrimenti la seconda esecuzione nasconde i blocchi. Firefox headless non ha WebGPU, serve una finestra vera.
- `displayPeriod` (`main.js`) è il 20° percentile degli intervalli recenti, non il minimo: dopo un blocco arrivano alcuni frame ravvicinati e con il minimo tutti i successivi sembravano in ritardo, così la risoluzione scendeva a metà.
- Sole e Mercurio si vedono interi, senza passaggi radenti (richiesta dell'utente, 2026-12-22): un test limita quanto riempiono l'inquadratura.
- Ogni corpo scrive `frag_depth`, quindi il test di profondità arriva dopo lo shading: un mondo nascosto costa come uno visibile. `occluderDistance(rd)` scarta subito ciò che sta dietro la sfera interna (`solidRadius`) del corpo più grande in vista. Se cambi l'ampiezza massima di `bodyShape()` (1,44 × `shape`), aggiorna `solidRadius`.
- Risoluzione del tour: `updateTourResolution()` (`main.js`), attiva a tutti i livelli di qualità (`tourAdaptive`). Le inquadrature che costano più di ~11 ms a 1600×900 dichiarano `px` in `TOUR_KEYS` (quota dei pixel), applicata sotto uno stacco o a metà di un volo. Se la coda della GPU supera 2,5 refresh (`probeGpuBacklog`) o oltre il 5% dei frame è in ritardo (`trackFramePacing`), la risoluzione scende subito e risale un passo alla volta agli stacchi. La media degli fps non basta: con 1 frame perso su 10 resta sopra i 50.
- Per alleggerire una scena agisci sui pixel, non su `perfDetail`: al 60% fa risparmiare circa il 5%, metà dei pixel circa metà del costo. `?noadaptive` disattiva anche `px`.
- Misure: prima controlla `ioreg -r -c IOAccelerator -d 1 | grep Utilization`. Con altri programmi sulla GPU i tempi triplicano: confronta due build solo alternandole.

## Note 2026-12-22 (pubblicazione)

- Documentazione: il `README.md` è breve e per chi arriva da fuori; modelli, fonti e limiti stanno in `docs/TECHNICAL.md`, tutti i comandi e i parametri del link in `docs/CONTROLS.md`. Aggiorna quello giusto, non tutti.
- `build.mjs` mette in testa alla pagina i testi di `LICENSE` e `THIRD_PARTY_NOTICES.md` (la pagina viaggia da sola e la licenza MIT di `astronomia` lo richiede): non possono contenere `--`+`>`.
- `og:image` e `twitter:image` nel template sono relativi; `pages.yml` li rende assoluti e aggiunge `canonical` e `og:url` con il `base_url` del deploy. Se cambi quei tag, aggiorna i `sed` (c'è un test).
- `BOOST_KEY` (`i18n.js`): fuori da macOS i testi indicano `Alt`, perché `Ctrl+W` chiude la scheda e nessuna pagina può impedirlo. I due tasti funzionano ovunque.
- Etichette e HUD: `overlapsHud()` in `labels.js` toglie i nomi sotto l'orologio e la barra dei pulsanti; le misure arrivano da un `ResizeObserver` (`watchHudBars`), mai dal frame loop.
- Telefono: le regole strette valgono sotto 680 px di larghezza o 480 px di altezza (telefono in orizzontale). Se aggiungi una riga all'HUD, sposta anche `.pop`, `#card` e `#map`.
- Galleria: `assets/*.jpg` sono scatti 4K di `__photo()` ridotti a 1600×900; `preview.jpg` è 1200×630. Lo scatto va fatto con `?shot=1&dbg=nohiz` e `__photoMode(true)`: senza `nohiz` la profondità di campo della modalità foto sdoppia i bordi del soggetto quando dietro c'è un pianeta.
- Coppie luna-pianeta: prima `__place(luna, 5, 0, 0)` e di nuovo `__day(iso)`, perché il tempo-luce sposta la luna quando la camera si avvicina; poi `__look(yaw, pitch, fov, x, y, z)`. Con la camera lontana dalla luna e un obiettivo stretto il pianeta riempie lo sfondo.
- La galleria del README è una tabella a una riga: GitHub la fa scorrere in orizzontale, ma restringe le immagini finché può. Gli spazi `&numsp;` (non vanno a capo) tengono larga ogni cella; `width` da solo non basta.

## Note 2026-12-22 (tour: movimento continuo, didascalie)

- Queste note prevalgono su quelle del 21 dicembre dove parlano di stacchi netti. Un `cut` è una dissolvenza incrociata di `TOUR_DISSOLVE` secondi: `tourCrossCut()` copia l'ultimo frame con `captureDissolve()`, e `trackTourFlow()` lo fa scorrere con il moto che aveva la camera. Rimpicciolirlo scoprirebbe i bordi: lo zoom negativo è limitato. Se due inquadrature hanno lo stesso soggetto (Sole e transito di Mercurio) falle combaciare per dimensione e posizione.
- Filtro della posa: i campioni stanno a istanti fissi (`k · TOUR_GRID`) e cambiano solo i pesi. Con campioni che seguono `t` la velocità ondeggia a ogni frame.
- `tourFlightPace()` dà quasi tutto il tempo ai primi e ultimi e-fold della distanza, dove i mondi si vedono, e raccorda la velocità con le inquadrature ai due lati. Non aggiungere rallentamenti alle chiavi di fine o inizio run.
- `plan.departures` congela al decollo ciò che il volo lascia: durante il salto di data una luna continua a girare e trascinerebbe la camera. La camera conserva però la velocità orbitale della luna (`drift`): ferma rispetto al pianeta, Encelado le sfrecciava accanto.
- In volo la posa è mediata attorno ai due mondi e `tourFlightShare()` pesa le due medie con le distanze. Una sfumatura sul solo tempo dà al mondo lontano un millesimo di peso all'arrivo, cioè decine di raggi: Urano e Nettuno attraversavano l'inquadratura in un decimo di secondo. `__tourPlan()` misura solo la rotazione e non lo vede: controlla anche direzione e dimensione dei mondi in vista, frame per frame.
- Volo verso una luna dello stesso sistema: `arrive.moon: [id, azimut]` sulla chiave del pianeta sceglie una data in cui la camera deve girare poco. Leggi `flights` in `__tourPlan()` (svolta, rollio, azimut della luna) e prova altri azimut: con Phobos a 93° la svolta era 163° e in mezzo si vedeva solo cielo, a −63° è 12° e Marte resta in quadro.
- `__tourPlan(1/60).trace`: `[t, svolta °/s, zoom, rotazione °/s, moto attorno al corpo °/s, raggio angolare °, fov, quota in raggi, corpo più vicino, corpo a fuoco]`. Tra due frame la rotazione non deve cambiare di più di ~2 °/s, e il massimo resta sotto ~70 °/s.
- Il canvas si svuota quando cambia dimensione: `updateTourResolution()` e `updateAdaptiveResolution()` vanno chiamate prima di `renderFrame()`.
- Didascalie: `t` è il nome di ciò che si vede, `k` una misura, `p` un fatto verificabile in una o due frasi. Niente tono da trailer: esclamativi, frasi a effetto, maiuscole, inviti allo spettatore (richiesta dell'utente, un test lo controlla). I numeri devono coincidere con ciò che mostra il simulatore a quella data.
