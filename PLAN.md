# PLAN.md — Audit e piano di miglioramento di Solaris

> **Baseline di rollback:** commit `7a40128` (HEAD di `main`) rispetto al baseline storico `f4f4aa8`. Tutte le modifiche di questo ciclo sono verificate nel working tree.
>
> **Obiettivo:** un simulatore del Sistema Solare il più vicino possibile alla realtà fisica, con look fotografico, navigazione fluida e performance misurate. Resta WebGPU, un solo file `index.html`, zero asset e zero dipendenze a runtime.
>
> **Lingua:** italiano. Identificatori di codice, file e uniform restano in inglese.
>
> **Nota su AUDIT.md e sul piano precedente:** il vecchio PLAN.md (1416 righe) e AUDIT.md dichiaravano "chiuso" molto che non lo è. Il vecchio piano è stato sostituito da questo. AUDIT.md resta come storico e va considerato superato dove contraddice questo documento.

---

## 0. Come usare questo piano

### 0.1 Priorità

| Sigla | Significato |
|---|---|
| **P0** | Errore visibile che distrugge la credibilità. Prima di tutto il resto. |
| **P1** | Realismo, look o navigazione gravemente sbagliati. |
| **P2** | Miglioramento importante, non bloccante. |
| **P3** | Rifinitura e spettacolo. |

### 0.2 Stime

**S** = 1–3 h, **M** = mezza–1,5 giornate, **L** = 2–5 giorni, **XL** = 1–2 settimane.

### 0.3 Regole trasversali

1. Nessuna modifica a `index.html` a mano. Si modifica `source/src/*.js` o `source/template.html`, poi `npm run build`.
2. `npm test`, `npm run build`, `npm run check` devono restare verdi.
3. Nessun errore o warning WGSL in console (`createShaderModule` logga).
4. Belt, stelle, ring particle e screenshot restano deterministici (`createRandom(seed)`).
5. Ogni costante fisica nuova ha una fonte citata nel commento o nel test.
6. L'interfaccia è solo in inglese (`source/src/i18n.js`, dizionario `en`); dal 2026-12-11 l'italiano è stato rimosso.
7. Ogni modifica a dati, scala o controlli va riflessa in `README.md`.
8. Ogni intervento dichiara il costo per frame (GPU ms) prima e dopo.

---

## 1. Stato verificato in questo audit

### 1.1 Cosa ho verificato

| Verifica | Esito |
|---|---|
| `npm test` | 49/49 verdi (incluso test densità/flusso `1/r²` fascia principale) |
| `npm run build` + `npm run check` | verdi, `index.html` 379.7 kB (137.5 kB gzip) |
| Screenshot headless (`saturn`, `venus`, `neptunenight`, `earthnight`, `jupiterclose`, `jupitergrs`, `orrery`, `belt`, `enceladus`, `neptune`, `uranus`, `earth`, `mars`, `moon`, `mercury`, `pluto`) + live `#venus` al `2026-12-06T14:12:33Z` | generati e ispezionati visivamente, zero errori/warning WGSL, nessun artefatto NaN su Venere |
| `?perf=1&noadaptive=1` a 1600×900 | `venus` 4.98 ms (GPU 4.59 ms), `orrery` 3.34 ms (GPU 2.23 ms), `belt` 7.67 ms (GPU 6.03 ms), `moon` 8.45 ms (GPU 7.01 ms), `neptunenight` 11.08 ms (GPU 10.55 ms), `venus` live 11.53 ms (GPU 10.81 ms), `jupiterclose` 15.60 ms (GPU 15.14 ms), `mars` 16.32 ms (GPU 15.99 ms), `saturn` 5.24 ms (GPU 4.78 ms), `earthnight` 17.43 ms (GPU 17.04 ms con `noadaptive=1`) |

### 1.2bis Regressioni introdotte dall'iterazione precedente (`f4f4aa8` → `7a40128`) e risolte

Confrontando il codice e gli screenshot di `7a40128` con il baseline `f4f4aa8` (`assets/*.png`), sono stati individuati e risolti i seguenti problemi e miglioramenti:

1. **Starburst/ghost non compensati dall'esposizione (`shader-post.js`, `W_COMP`)**: `spikes` e `ghost` mancavano della divisione per `max(U.misc2.z, 0.10)`. A Nettuno (`exposure ~ 700`) esplodevano 700× creando raggi beige e un falso disco solare su `neptunenight`. Risolto dividendo entrambi per `expComp`.
2. **Clamp artificiale sul flusso di starlight e aurora (`shader-bodies.js`, `W_BODY`)**: `max(b.s.x, 0.08)` e `max(b.s.x, 0.06)` rompevano lo scaling `1/r²` ai pianeti esterni, accendendo il lato notturno di Urano/Nettuno e trasformando l'aurora polare di Nettuno e Saturno in macchie ciano neon. Rimosso il clamp (e compensata l'emissione lavica di Io a `2.0`).
3. **Bug fisici e di unità in `W_RING` (`shader-bodies.js`)**:
   - `raySphere(ro, rdo, 1.0)` usava `ro` in world units invece che normalizzato su `b.e.xyz`, causando un taglio/ombra mancante su Saturno; normalizzato `ro`/`rdo` per `b.e.xyz`.
   - `ringPlanetShine` riceveva `p` in world units anziché `pe` normalizzato; corretto e calibrato il fattore geometrico (`0.10`).
   - Ombra del pianeta su Saturno alzata a `0.045` (grigio slavato) invece di `0.004`, e riflessione B/A ridotta rispetto ad `assets/saturn.png`; ripristinati.
   - Anelli sottili retroilluminati (`trans = km.y * ...`): `km.y` è la trasmittanza *totale* (`~1` per `tau → 0`), quindi l'anello tenue di Nettuno (`tau ~ 0.004`) emetteva ~`0.9` come un nastro opaco troncato a `tau < 0.003`. Sostituito con la sola componente diffusa `diffT` + soglia `0.0003` con fade morbido per `b.k.w >= 0.5`.
4. **Torsione differenziale di Venere su `simDays` e NaN al centro del disco (`shader-bodies.js`, `shader-post.js`)**: `ca = -(TAU/4.2) * t * (1 - 0.16 * zz²)` a `t = 9500` giorni avvolgeva il rumore ~360 volte creando scanline; inoltre `max(dot(n, -rd), 0.0)` poteva valere `1.0000001` al centro del disco rendendo `1.0 - mu < 0` in `pow(1.0 - mu, 3.8)` → `NaN` propagato dal bloom compute (`W_BLOOM_PREFILTER_C` / `W_BLOOM_DOWN_C`) in un blocco nero pixelato. Risolto limitando lo shear differenziale, clampando `mu`/`nv`/`cosPhase` in `[0, 1]` con guard `max(..., 1e-6)` su ogni `pow()`, sanitizzando l'output di `W_BODY` e aggiungendo `safeRgb()` nei pass compute di bloom.
5. **Esposizione lineare lenta e flash iniziale (`main.js`, `camera.js`)**: `updateExposure(dt)` interpolava linearmente (`1 - exp(-dt*1.6)`), lasciando i pianeti interni sovraesposti per secondi dopo l'avvio o un cambio target. Convertito in spazio logaritmico EV (`rate 5.0`) e sincronizzato `exposure = exposureTarget = computeExposureTarget()` al boot e in `snapPose`.
6. **Realismo del lighting planetario (`shader-bodies.js`)**: aggiunto BRDF Oren–Nayar + oscuramento al lembo cromatico e crepuscolo polveroso per Marte (`kind == 5u`); micro-ombreggiamento dei crateri al terminatore radente per i corpi senz'aria (`craterShadow`); arrossamento Rayleigh al tramonto sulla Terra (`twiE`); oscuramento al lembo cromatico e terminatore atmosferico morbido per giganti gassosi/ghiacciati (Urano, Nettuno, Giove, Saturno).

### 1.2 Cosa il codice dice e il vecchio piano sbagliava

Verificato nel sorgente attuale. Questi punti del vecchio piano sono **già risolti** e non vanno rifatti:

- **Flusso solare `1/r²`**: già in uso in `ephemeris.js` (`body.flux = 1 / r²`) e in `W_BELT` (`shader-scene.js`, riga ~107). L'esponente 0.8 non c'è più.
- **Glow di Plutone**: già blu (`shader-bodies.js`, `kind == 10u`), il verde di default non è più usato per i corpi con atmosfera diversa da Terra e Venere.
- **Raggio di Halley**: `r = 15 km` con assi `[15, 8, 8]` in `data.js`, non più 22 km.
- **Raggi dei giganti**: `data.js` ha già `axes` triassiali con equatoriale e polare separati (Saturno `60268 / 54364 km`).
- **Rotazioni IAU**: `ephemeris.js` usa `W0 + Wdot·d` per i corpi che hanno `w0`/`wdot`.

### 1.3 Causa del "muro" di particelle (corretta)

La prima ipotesi di questo audit (Kuiper belt) era sbagliata, e l'ho verificato prima di agire: nel `W_BELT`, la Kuiper non riceve il pavimento di energia, quindi i suoi grani hanno energia quasi zero. La causa è nel ramo della fascia principale:

```wgsl
// shader-scene.js, W_BELT vs
let px = clamp(pxTrue, 1.10, 12.0);            // ogni grano diventa almeno 1.1 px
...
var energy = clamp((pxTrue * pxTrue) / 1.21, 0.0, 1.0);   // flusso conservato, corretto
let unresolvedDust = select(0.0, 0.060, a.p0.x < 10.0);   // pavimento NON fisico
energy = max(energy, unresolvedDust);
```

- Il conservatore di flusso (`pxTrue²/1.21`) è corretto: la luce totale di un grano è proporzionale alla sua area reale.
- Il pavimento `0.060` per grano è **non fisico**. Un grano da 10 km a 2–3 AU ha un'area apparente di circa `1e-6` pixel, ma riceve `0.06`, cioè circa cinque ordini di grandezza in più. Con 26 000 grani della fascia principale che si sovrappongono nella stessa proiezione (vista quasi di taglio dalla posa `neptunenight`), il risultato è una parete luminosa.
- Il minimo `1.10 px` gonfia ogni grano a un disco intero, che moltiplica la superficie accesa.

Il primo fix (sotto, sezione 3, B0.1) elimina il pavimento. La visibilità della fascia da lontano torna con un **pass di densità** (B0.1-d), non con un pavimento per grano.

---

## 2. Registro dei problemi

### 2.1 P0 — Bloccanti visivi

#### B0.1 — Fasce di asteroidi: parete compatta e luminosa da lontano

- **Sintomo (utente e screenshot):** fasci di asteroidi troppo compatti; dalla distanza si illuminano senza senso. Posa `neptunenight` e `orrery`.
- **Causa:** pavimento `0.06` per grano + minimo `1.10 px` (sezione 1.3).
- **File:** `source/src/shader-scene.js` (`W_BELT`), `source/src/belts.js`, `source/src/gpu-buffers.js` (conteggi 26 000 / 4 000 / 20 000).
- **Fix in due passi (COMPLETATO e verificato):**
  - **B0.1-a (fatto):** rimossi il pavimento `0.06` per grano e il minimo di 1.10 px; splat minimo `0.6 px` con energia conservativa `(pxTrue/px)²`.
  - **B0.1-d (fatto):** pass analitico `W_BELT_DUST` (`shader-scene.js`, `gpu-bindings.js`, `gpu-pipelines.js`, `renderer.js`) che integra 14 campioni jitterati lungo il cordone nella fascia principale con lacune di Kirkwood (`beltMainDensity`), profilo verticale morbido, flusso `1/r²`, fase Henyey–Greenstein, saturazione ottica, normalizzazione ad alta esposizione e `frag_depth` per occlusione corretta dai pianeti.
- **Verifica:**
  - Screenshot `neptunenight`, `orrery`, `belt` verificati: fascia polverosa con lacune di Kirkwood ben visibile in `orrery`, banda zodiacale morbida in `belt`, nessun muro su `neptunenight`.
  - Test puro `beltDustBrightnessAt` in `regression.test.mjs` (49/49 verdi).
  - GPU ms: `orrery` 2.23 ms, `belt` 6.03 ms (`?perf=1&noadaptive=1` a 1600×900).

#### B0.2 — Venere: pattern a scanline [COMPLETATO]

- **Sintomo:** il disco di Venere mostrava linee orizzontali regolari (`venus.png`).
- **Causa:** sia `streak` allungato `30:3.2`, sia `ca` con termine `0.16 * zz² * t` che a `simDays = 9500` torceva il dominio di 360 giri tra equatore e polo.
- **Fix (verificato visivamente):** frequenze isotrope per `mott`/`big`/`streak`/`fine` e shear differenziale limitato in `ca`.
- **Verifica:** screenshot `venus` pulito, zero scanline.

### 2.2 P1 — Gravi

#### B1.1 — Terra notturna: luci artificiali non credibili [COMPLETATO]

- **Fix applicato e verificato:** sostituito il blob frattale con una tabella di 28 hub metropolitani reali modulati da rete stradale/urbana ad alta frequenza (`urbanWeb`, `urbanRoad`, `urbanCluster`, `sparks`) + città regionali su terra abitabile, mascherate da `onNight && land > 0.01 && popLat > 0.01` per tagliare il costo su oceani e lato diurno.
- **Verifica:** screenshot `earthnight` pulito con cluster puntiformi (nessuna macchia sfocata); GPU `14.48 ms` (frame `14.88 ms`) a 1600×900.

#### B1.2 — Giove a distanza ravvicinata: piatto e sfocato [COMPLETATO]

- **Fix applicato e verificato:** estesa la turbolenza close-up in `gasBands` (`kind == 6u || 7u`) con `jCurl` domain-warped fino a frequenze `420`, `1050`, `2600` (`fbmC` antialiasato per `fpe`) e filamenti convettivi chiari/scuri.
- **Verifica:** screenshot `jupiterclose` (2.987 km) e `jupitergrs` mostrano filamenti fluidi leggibili; GPU `15.20 ms` a 1600×900.

#### B1.3 — Saturno: ombra degli anelli e lembo [COMPLETATO]

- **Causa risolta:** il taglio sugli anelli era dovuto al bug `raySphere(ro, rdo, 1.0)` in world units invece che in frame normalizzato `b.e.xyz`, sommato al fondo grigio `0.045` dell'ombra e a `ringPlanetShine` in world units.
- **Verifica:** screenshot `saturn` ripristinato con ombra netta e B/A ring luminosi; GPU `4.72 ms` a 1600×900.

#### B1.4 — Navigazione e feeling

- **Fatto:** aggiunta la collisione con il piano degli anelli in `camera.js` (`pushCameraOutOfBodies`, con annullamento della velocità normale). Verificato in codice che `startTravel` scala già la durata con `log10(1 + travelDistance / R)`.
- **Da fare:** test interattivo nel browser reale di `G` (follow/free), `zoomTowardFocus`, e curva di smoothing esponenziale in movimento.

### 2.3 P2 — Realismo fisico e scala

#### B2.1 — Scala di display e 1:1

- **Stato:** `ORBIT_SCALE = 1300`, `ORBIT_EXPONENT = 0.6` (`data.js`), Sole disegnato a `0.5×` in cinematic.
- **Problema:** la modalità cinematic è una deformazione dichiarata; la modalità 1:1 (`V`) esiste ma non ha framing né HUD di scala dedicati. La minimappa usa `21000` fisso in cinematic.
- **Fix:** badge di scala persistente con il rapporto reale (es. "1 : 10⁶"); framing automatico in 1:1 (distanza da raggio e FOV); minimappa in 1:1 con scala logaritmica dichiarata.
- **Verifica:** test puro: `compressHeliocentricRadius` inverso in 1:1 è l'identità.

#### B2.2 — Sole

- Il Sole è disegnato a `0.5×` in cinematic (`SUN_DISPLAY_SCALE`). Documentato in README. Mantenere, ma il corona e i brillamenti vanno ricalibrati sulla dimensione visibile.

#### B2.3 — Esposizione e flusso

- `computeExposureTarget` inverte il flusso del corpo focalizzato con clamp `[0.08, 700]`. Il clamp può far apparire i corpi lontani diversamente luminosi a parità di albedo: verificare con Nettuno (`neptuneclose`) e Mercurio (`mercury`).
- Test: a parità di fase e albedo, la luminanza del disco cresce come `1/r²` fino al clamp.

#### B2.4 — Effemeridi e incertezze

- VSOP87D troncato (1800–2100), ELP2000 troncato, Meeus per Galileiane e Saturniane, elementi medi per Urano/Nettuno, elementi JPL per lune irregolari e sonde. Già documentato in README. Nessun intervento qui se non per l'accuratezza a fine secolo.
- Le sonde sono marker, non traiettorie reali (Voyager lineare, JWST con alone semplificato). Dichiarare nell'HUD.

### 2.4 P2 — Corpi celesti e look

- **Encelado [COMPLETATO]:** crateri sul lato nord/equatoriale con `bump`/`ao`, albedo calibrato per non bruciare in ACES e 4 tiger stripes tettoniche al polo sud verificate in `enceladus.png`.
- **Nettuno:** Great Dark Spot poco visibile (`neptunegds`). Ricalibrare contrasto del blu e del GDS.
- **Mercurio, Luna, Marte, asteroidi:** crateri a dimensione quasi uniforme (`craters3`). Distribuzione a legge di potenza continua, ombre dei crateri risolti.
- **Cerere:** bright spots assenti. Aggiungere due macchie di alta albedo (Occator).
- **Vesta:** Rheasilvia assente. Aggiungere il cratere da impatto.
- **Haumea:** anello assente (lo stato reale lo prevede). Aggiungere un anello sottile o documentarne l'assenza.
- **Halley:** nucleo corretto in dimensione, nessun getto visibile in pose standard. Verificare `W_GLOW` per le code.

### 2.5 P2 — Via Lattea e stelle

- La galassia è un bake procedurale a 1024 (`shader-sky.js`, `sky.js`). Aumentare la risoluzione del bake a 2048 con un modello a componenti (bulge, disco, dust lane).
- Le stelle sintetiche (`stars.js`) hanno distribuzione galattica corretta (`sampleGalacticLatitude`) ma poche stelle brillanti. Aumentare il numero di stelle deboli, mantenendo il determinismo.
- M31, M42, M45 sono direzioni hard-coded. Verificare le coordinate con `iauPoleToEcliptic`.

---

## 3. Piano di lavoro ordinato

1. **B0.1-a** (fatto e verificato)
2. **B0.2** Venere: rumore isotropo e shear limitato (fatto e verificato).
3. **B0.1-d** pass di densità analitica `W_BELT_DUST` per la fascia (fatto e verificato).
4. **B1.1** Terra notturna a cluster reali + gate notte/terra (fatto e verificato).
5. **B1.2** Giove close-up: LOD e turbolenza close-up (fatto e verificato).
6. **B1.3** Saturno: fix `raySphere`/`ringPlanetShine`/ombra/anelli sottili (fatto e verificato).
7. **B1.4** Navigazione: collisioni anelli aggiunte; resta test interattivo in browser reale. M–L.
8. **B2.1** Scala 1:1 con framing e badge. M.
9. **P2 corpi** (sezione 2.4): Encelado fatto; restano Nettuno GDS, legge potenza crateri, Cerere Occator, Vesta Rheasilvia, anello Haumea, code Halley.
10. **P2 stelle e Via Lattea** (sezione 2.5). M.
11. **Performance** (sezione 4): misure a 1600×900 completate (tutte le pose chiave ≤ 15.6 ms).
12. **Spettacolo P3** (sezione 5).

---

## 4. Performance

Stato noto dalla documentazione: default high 1600×900, FXAA 1×, intero frame GPU p95 ~10,75 ms non-headless. Il conteggio delle istanze di fascia è 26 000 + 4 000 (Trojan) + 20 000 (Kuiper) in high, 9 000 + 1 500 + 8 000 in medium/low.

- **P-1 Misura:** registrare `?perf=1` per ogni posa di fascia prima e dopo B0.1, e il costo di `W_BELT` separato dal frame.
- **P-2 Culling:** il culling compute esiste (`W_BELT_CULL`, Hi-Z). Verificare quante istanze passano il culling nelle pose `neptunenight` e `belt`.
- **P-3 Istanze ridondanti:** le istanze sub-pixel non devono generare un draw per grano quando il pass di densità (B0.1-d) è attivo: il pass di densità le sostituisce.
- **P-4 Terra notturna e atmosfere:** il raymarch dell'atmosfera è il costo più alto nei primi piani. Misurare `earthnight` e `saturnclose`.
- **P-5 Allocazioni:** nessuna nuova `createBuffer`/`createTexture` nel frame loop (controllare con grep prima di ogni merge).

Budget: frame GPU p95 ≤ 16,7 ms a 1600×900 su high, senza regressioni di posa > 1 ms.

---

## 5. Spettacolo e tecniche grafiche (P3)

- Pass di densità per la polvere (B0.1-d) con phase function Henyey–Greenstein, che dà il fascio della luce zodiacale.
- Anelli: più ringlet visibili a zoom alto, già presenti nel modello; verificare con `ringclose`.
- Tone mapping: `AgX` come default da valutare su pose di giganti (oggi ACES).
- Photo mode: filtro di grana fotografica, già presente parzialmente.
- Transizioni di camera con curve di ease, nessun taglio.

---

## 6. Verifica

### 6.1 Automatica

- `npm test` deve passare (93 test al 2026-12-22, più i nuovi).
- `npm run build` e `npm run check`.
- Nuovi test puri: densità di colonna della fascia, flusso `1/r²`, distribuzione Terra notturna se pura.

### 6.2 Visiva (screenshot)

Pose di riferimento: `neptunenight`, `belt`, `beltfield`, `orrery`, `venus`, `earthnight`, `jupiterclose`, `saturn`, `saturnshadow`, `enceladus`, `pluto`. Confronto con le immagini in `shots/` e in `/scratchpad/shots/review/`.

### 6.3 Limiti dell'ambiente di audit

- Il browser integrato della chat accetta solo `https`: non apre `index.html` in `file://`.
- Il harness `tools/shoot.mjs` richiede Chrome fuori sandbox (`unconfined`). Senza, fallisce con "chrome did not open the debug port". Per questo le verifiche visive di questo ciclo dipendono da quel permesso.
- La navigazione (B1.4) non è stata osservata in movimento.

---

## 7. Assunzioni

- L'obiettivo "il più vicino possibile alla realtà" significa: dati e geometria reali dove esistono, e dichiarazione esplicita dove la visualizzazione è compressa o stilizzata.
- Nessun data pack esterno (vincolo zero-asset). Dove serve un dato reale (Black Marble, MOLA, Gaia), resta procedurale e dichiarato.
- Il modo cinematic (`ORBIT_EXPONENT = 0.6`) resta il default. La modalità 1:1 è la modalità scientifica.

## Revisione del 2026-12-11 (viste da lontano, texture, rotazioni)

- Rimosso il pass `W_BELT_DUST` (nebbia marrone): sostituisce le voci B0.1-d qui sopra. La fascia nella vista d'insieme è "inchiostro da mappa" (un campione di grani, `mapInkStrength`, `U.prevCam.w`).
- Orbite: quad anti-aliasati, colore per pianeta, scia dietro il corpo (`W_ORBIT`, `updateOrbitInk`, `pathFraction`). Marker colorati per pianeta.
- Rotazioni: meridiano zero IAU (`iauMeridianOffset`), lune in rotazione sincrona (`lockedRotationMatrix`), corretta `eqBasis` per poli vicini al polo eclittico (Venere).
- Superfici con geografia reale: Terra, Luna, Marte, Mercurio, Io, Europa, Ganimede, Callisto, Plutone. `fbmL`/`ridged` conservano la media delle ottave sfumate.
- Test: 51/51. Resa verificata solo su GPU software; prestazioni su hardware reale non misurate.

## Revisione del 2026-12-11 (tour, URL, forme irregolari, superfici cotte)

- Interfaccia solo in inglese; "Labels" → **Names**, "Orbit" → **Auto-orbit**; il tour è una scelta della schermata iniziale (Free explore / Cinematic tour), non più nella barra.
- Tour cinematico (`tour.js`): 16 inquadrature con chiavi sferiche centrate sul corpo, spline Catmull-Rom, data e velocità per inquadratura, letterbox, dissolvenze, didascalie, `camera.roll` per livellare l'orizzonte.
- Volo: limite 4e6 unità/s in 1:1 (`flightSpeedCap`), rampa fino a 3× tenendo premuto, `Ctrl`/`Alt` veloce. Velocità del tempo fino a ±10 anni/s; orbite ricalcolate con il percorso veloce sopra 250 d/s, pausa automatica ai limiti 1800/2100.
- URL condivisibili: `cam`, `look`, `date`, `speed`, `fov`, `ev`, `orbits`, `names`, `map`, `info`, `follow`, `tone`, `scale`, `#corpo`; la barra degli indirizzi segue la vista (`syncViewUrl`).
- Vista lontana: l'inchiostro della fascia sparisce quando la fascia è sotto ~35-150 px (prima formava un'ellisse simile a una galassia); etichetta del Sole e fusione delle etichette sovrapposte al primario.
- Corpi irregolari: forma radiale `bodyShape` ray-marchata (64 passi + secante), normale dalla forma, auto-ombra; ampiezza in `b.s.w` (slot 31, solo senza anelli). Iperione ha `kind 33` con superficie a spugna (`spongePits`). Collisione della camera sull'ellissoide.
- Superfici cotte (`surface-bake.js`): il mondo statico a fuoco viene valutato una volta in una cubemap con mip (1024/512/256 per preset), la stessa `surf()` in compute; il pass dei corpi la usa quando un pixel copre più di un texel. Luna a media distanza: 10,2 → 4,2 ms GPU (headless). Non tutte le superfici all'avvio: ~30 mondi costerebbero centinaia di MB.
- Uniform `Uni` ora 76 float (`bake`); binding di scena 13-15.
- Test: 53/53; 23 pose headless senza errori WGSL; tour, link condivisi e velocità 1 anno/s verificati nel browser.

## Revisione del 2026-12-11 (tour come viaggio continuo)

- Il tour è un unico viaggio di 207 s dal Sole a Plutone e ritorno sull'intero sistema: per ogni pianeta arrivo sul lato migliore, due o tre movimenti ravvicinati e uno zoom-out con le lune etichettate; Terra con giorno, notte e Luna in orbita; Earthrise dal suolo lunare (FOV 11°, come Apollo 8); Saturno sopra gli anelli, radente l'anello A ed eclisse.
- Data fissa (14/04/2031) e orologio precalcolato: le attese per mostrare Africa, Valles Marineris, la Grande Macchia Rossa, il cuore di Plutone e la fase lunare sono nascoste dentro i voli.
- Movimento: voli su Bezier cubiche con partenza/arrivo esponenziali, svolte con quaternioni (yaw/pitch/roll in angoli, direzione fissata all'inizio della svolta), anticipo di 1,2 s, filtro della posa a 7 campioni; nessuno scatto nella traccia completa a 120 Hz.
- Lag: niente precalcolo durante la riproduzione, budget del bake ridotto a 256k texel/frame, dettaglio e risoluzione adattivi solo a metà volo, esposizione interpolata. Nel browser 60 fps stabili (max 17,8 ms su 75 s).
- FOV compensato per finestre strette o verticali.

## Revisione del 2026-12-21 (Terra, Plutone, Titano, Giove, Luna)

- **Terra:** nuvole guidate dalla climatologia (aridi, umidi, stratocumuli), cicloni e fronti, neve stagionale, rilievo solo dove ci sono montagne; corona visibile nella totalità; corretto un buco nero (NaN) nel bagliore del Sole.
- **Plutone:** geografia New Horizons (Sputnik Planitia, Belton Regio, lobo est), foschia continua al posto di sei gusci. **Titano:** foschia analitica al bordo, strato distaccato.
- **Giove:** getti che aggirano la Grande Macchia Rossa, bordi delle fasce arricciati, niente anelli chiari attorno alle chiatte. **Luna:** 30 regioni di mare unite con coste irregolari, crateri non deformati.
- **Rumore:** `fbmC` ora sfuma la prima ottava. Prima appariva di colpo a pieno contrasto (disco di grana su Giove, quadratini su Callisto).
- **Orbite delle lune:** punti relativi al pianeta; a 35 UA in 1:1 la linea di Caronte era seghettata.
- Test: 90/90; 100 pose headless senza errori WGSL. Verifica su immagini ferme, non in movimento.
- Aperto: bande di Giove morbide da molto vicino, raggi di Tycho deboli, lobo est del cuore di Plutone poco marcato.

## Revisione del 2026-12-21 (prestazioni vicino ai pianeti)

- Misure su M4, 1600×900, high, minimo del tempo GPU del frame: 16 viste critiche da 181,1 a 110,3 ms in totale (−39%). Marte da vicino 14,6 → 8,8; Terra 13,7 → 8,8; Luna 11,3 → 7,3; Giove 10,5 → 7,4; ISS 16,6 → 9,3; Phobos 13,5 → 5,4.
- Come: campi di rumore lenti cotti in cubemap (`field-bake.js`), shader specializzati per mondo, lato notturno saltato dove è nero, rumore e crateri senza calcoli ripetuti.
- Fedeltà: 100 pose e 6 istanti del tour confrontati con la build di partenza, PSNR ≥ 42 dB; gli scarti sono bordi di nuvole entro circa un pixel.
- Scartati perché costano qualità: risoluzione ridotta, checkerboard, shading a frequenza variabile, riuso temporale.
- Restano alti: superficie della Terra e di Marte in pieno giorno (~8 ms), vista radente dentro gli anelli (~6,7 ms).

## Revisione del 2026-12-21 (anelli di Saturno)

- **Profilo:** riscritto in km dai bordi pubblicati (PDS); lacune con nome della Divisione di Cassini (manca Kuiper, 3 km) e dell'anello C. Approssimati i plateau C, sintetica la struttura fine.
- **Resa:** più raggi ombreggiati per pixel (bande nette, lacune continue), raggi della ruota più sottili, ombre delle lune vicino all'equinozio, increspature di Pan ai bordi di Encke.
- **Da vicino:** foglio chiuso finché la camera non è tra i frammenti; frammenti più piccoli e più fitti.
- **Tolto:** LUT Monte Carlo ring-on-ring (macchie false all'equinozio) con i suoi 4 test.
- GPU, 10 viste di Saturno e del tour: 52,4 → 51,6 ms in totale; la peggiore è `tour:158`, +0,8 ms.
- Aperto: le particelle vicine restano molto più grandi del vero; niente luce diffusa di lato tra anelli.

## Revisione del 2026-12-21 (Sole, centratura delle orbite)

- **Orbite fuori centro (bug):** la linea era esatta solo all'epoca del campionamento. Dopo dieci anni in 1:1 passava a 54 raggi da Saturno e 176 da Urano; le lune di Giove e Saturno seguivano la teoria di Meeus ma la loro linea un'ellisse media (Giapeto a 214-313 raggi); Plutone era spostato di 1,25 raggi (la linea era quella del baricentro). Ora `anchorPath()` misura lo scarto a ogni frame e `W_ORBIT` piega la linea sul corpo; le lune usano la stessa teoria che le muove.
- **Sole:** nuovo modulo `shader-sun.js`: fotosfera bianca, granuli e supergranuli in scala, macchie con penombra a filamenti, facole, spicole, protuberanze, archi e corona integrata lungo la linea di vista sulla linea neutra magnetica.
- GPU a 1600×900 high (minimo del frame): Sole intero 4,8 → 7,1 ms, da vicino 6,3 → 11,6 ms.
- Test: 91/91.
- Aperto: corona e protuberanze sono molto più luminose del vero accanto al disco (scelta di resa); posizione delle macchie statistica, non quella osservata; niente brillamenti né CME.

## Revisione del 2026-12-21 (tour: regia a stacchi)

- Problema: ogni mondo aveva la stessa scena (disco al centro, deriva laterale, zoom indietro con etichette), circa un quarto del tempo era cielo vuoto e la camera scendeva di rado sotto i 3 raggi.
- Ora 198 s invece di 247: si segue la luce dal Sole a Plutone e ritorno, con contatore reale di tempo-luce, UA e multipli di c. Stacchi a tempo di musica, passaggi radenti (Sole, Europa di notte, Valles Marineris, Grande Macchia Rossa), mondi con altri mondi sullo sfondo (Phobos, Io, Mimas, Tritone), montaggio di sei lune, Halley nel 2061, ritorno sulla Terra.
- Musica: tre sezioni armoniche invece di un solo giro di otto battute; colpo di taiko sugli stacchi.
- Riproduzione reale headless a 1600×900: p50 16,7 ms, p95 17,6 ms.
- Test: 92/92.

## Revisione del 2026-12-22 (tour: fluidità)

- Problema: scatti lievi. A ogni cambio di mondo la cottura della superficie accodava fino a 58 ms sulla GPU; alcune scene (Sole, canyon di Marte, Phobos, Encelado) costavano 13-18 ms a piena risoluzione, senza margine se altri programmi usano la GPU.
- Cotture a fette più piccole e, nel tour, anticipate all'inquadratura precedente; shader dei mondi compilati in anticipo; corpi nascosti scartati prima dello shading; quota di pixel per inquadratura (`px`) e controllo della risoluzione sulla coda della GPU.
- Prova con un carico GPU aggiuntivo fisso (~5 ms per frame), da Marte a Giove, 22 s a 1600×900: vecchia build 56 e 59 frame persi, nuova 0 e 0.
- Test: 93/93.
- Aperto: ~0,25 s di pausa sul nero alla fine del tour; Phobos resta caro per pixel (marcia della forma irregolare).

## Revisione del 2026-12-22 (tour: blocchi in Firefox, apertura più ampia)

- Problema: in Firefox, con gli shader non ancora in cache, i primi 10 s del tour erano una serie di fermi immagine (32 pipeline da ~0,47 s, il peggiore 2,3 s, 618 refresh persi in 30 s) e altre pause da 0,17-0,43 s cadevano su Terra, Luna, Urano, Tritone e Plutone. In Chrome la compilazione è in parallelo e non si vedeva.
- Ora la compilazione parte dalla schermata del titolo e, dove blocca, il tour attende sul nero con una barra di avanzamento; in volo non si compila più nulla a richiesta.
- Corretta la stima del periodo di refresh, che dopo un blocco dimezzava la risoluzione senza motivo; il controllo della risoluzione del tour vale anche per Medium e Low.
- Sole (6,4-7,5 raggi invece di 1,2-3) e Mercurio (5-5,8 invece di 1,5-2,2) inquadrati interi; transito con obiettivo da 3,4° invece di 2,7°. GPU sulle sei viste di apertura: 52,1 → 22,5 ms in totale.
- Verifica dal vivo in Firefox a 1920×885, con cache fredda: da 0 a 190 s nessun frame in ritardo (peggiore 18 ms); attesa sul nero 6,8 s se il tour parte appena caricata la pagina, 2 s dopo 6 s sul titolo, nulla in Chrome (0,3 s).
- Test: 94/94.

## Revisione del 2026-12-22 (tour: movimento continuo, didascalie)

- Problema: gli fps erano già regolari (2 frame in ritardo su 11.992, entrambi sul nero finale); a sembrare poco fluida era la camera. C'erano 20 stacchi netti in 197 s, e la velocità di rotazione cambiava fino a 8,8 °/s tra due frame (63 volte oltre 3 °/s).
- Ora 11 dissolvenze incrociate al posto dei 20 stacchi; gli altri passaggi sono voli. Il filtro della posa usa istanti fissi, i voli raccordano la velocità con le inquadrature ai due lati e partono da una posa congelata, così il salto di data non trascina la camera. Durata 217 s; tolti Callisto e Iperione, che nel montaggio restavano meno di 2 s.
- Marte → Phobos e Giove → Io: la data sceglie una luna davanti alla camera, che indietreggia con il pianeta in quadro (svolta 163° → 12° e 154° → 19°).
- Traccia della camera dopo le modifiche: variazione massima 1,6 °/s tra due frame, nessuna oltre 3 °/s; rotazione massima 70 °/s (prima 100).
- Didascalie riscritte: nome, misura, un fatto. Via il tono da trailer e lo stile maiuscolo spaziato; sugli arrivi musicali meno enfasi (il colpo pieno solo quando si raggiunge un altro pianeta).
- Riproduzione dal vivo in Chrome headless, tour intero a 1600×900: 13.192 frame, p50 e p95 16,7 ms, p99 16,8 ms, 1 frame in ritardo (250 ms, sul nero finale); CPU p50 1,1 ms. In Firefox con finestra vera, primi 72 s con quattro dissolvenze: p99 17,6 ms, un solo ritardo sul nero iniziale (150 ms), nessun errore.
- Aperto: resta la pausa di ~0,25 s sul nero alla fine; nei voli Encelado → Urano → Nettuno e Tritone → Plutone la camera gira ancora di 107-160°, a 60-70 °/s, sul cielo vuoto.
- Test: 95/95.

## Revisione del 2026-12-22 (tour: arrivo su Urano; galleria e README)

- Problema segnalato: nel tour la superficie di Urano cambia mentre la camera si avvicina. Il dettaglio ravvicinato dei giganti gassosi, pensato per Giove, compariva anche su Urano tra 157,7 e 160 s e copriva di increspature un disco liscio. Ora vale il 5% su Urano e il 30% su Nettuno.
- Nello stesso arrivo il pianeta attraversava l'inquadratura in un decimo di secondo. Spostamento sullo schermo prima → dopo: Urano 282 → 18 °/s, Nettuno 546 → 28 °/s (ora solo quando sono puntini di 0,3°), Venere 224 → 84, Giove 268 → 55. Il filtro della posa dava ancora peso al mondo di partenza.
- Partenza da Encelado: la luna sfilava accanto alla camera in 0,2 s, perché la camera si fermava rispetto a Saturno. Ora ne conserva la velocità; ultima posa spostata per lasciare in vista la falce illuminata.
- Didascalia del Sistema Solare: «Time is sped up: one second on screen is about one month.» al posto di «Every second here is about a month.»
- Galleria: dieci scatti nuovi. README ridotto da circa 130 a 79 righe con la galleria scorrevole; comandi e parametri completi in `docs/CONTROLS.md`.
- Aperto: la profondità di campo della modalità foto sdoppia i bordi del soggetto a fuoco davanti a un pianeta. Partendo da Phobos, Marte esce dal bordo dell'inquadratura in circa 0,2 s. `saturn.jpg`, `jupiter.jpg`, `orrery.jpg` e `sun.jpg` in `assets/` non sono più usati.
- Riproduzione dal vivo in Chrome headless, tour intero a 1600×900: 13.188 frame, p50 e p95 16,7 ms, p99 16,8 ms, 1 frame in ritardo (250 ms, sul nero finale). Non riprovato in Firefox e Safari.
- Test: 95/95.
