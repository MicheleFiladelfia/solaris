# PLAN.md — Audit e piano di miglioramento di Solaris

> **Stato:** piano di lavoro basato sul commit `0b9cd85` (`chore: checkpoint current working state before simulation audit`), creato prima dell'audit per garantire il rollback.
>
> **Obiettivo:** portare Solaris da "demo procedurale spettacolare" a un simulatore credibile e navigabile del Sistema Solare, senza perdere la sua identità: WebGPU, un solo file, zero dipendenze a runtime.
>
> **Lingua:** italiano. I nomi di file, funzioni, uniform e shader restano in inglese perché sono identificatori del codice.
>
> **Percorsi:** questo file è stato scritto in Plan Mode nella directory dei piani (`PLAN.md`). Al passaggio all'agente Build va copiato/creato nella root del repository come `PLAN.md`; lo stesso vale per `AGENTS.md`.

---

## 0. Come usare questo piano

### 0.1 Priorità

| Sigla | Significato | Regola |
|---|---|---|
| **P0** | Bug bloccante o errore visibile che distrugge la credibilità | Va corretto prima di ogni altra feature |
| **P1** | Problema grave di realismo, navigazione o performance | Va risolto nella prima milestone utile |
| **P2** | Miglioramento importante ma non bloccante | Inserito nel piano, non necessariamente subito |
| **P3** | Rifinitura, contenuto extra, spettacolo | Dopo che il nucleo è stabile |

### 0.2 Stime

| Sigla | Significato |
|---|---|
| **S** | 1–3 ore |
| **M** | 0,5–1,5 giorni |
| **L** | 2–5 giorni |
| **XL** | 1–2 settimane |
| **XXL** | Più settimane / richiede una decisione di prodotto |

Le stime sono indicative e assumono un solo sviluppatore con confidenza con WGSL e WebGPU.

### 0.3 Criteri trasversali

Ogni intervento deve rispettare questi criteri:

1. **Nessuna modifica diretta a `index.html`.** Si modifica `source/src/*.js` o `source/template.html`, poi `npm run build`.
2. **Nessuna regressione sui test.** `npm test` e `npm run check` devono restare verdi.
3. **Nessun errore WGSL nel console del browser.** Un errore di compilazione shader non deve essere "aggiustato" a occhio: va visto con `tools/shoot.mjs` o con `?dbg=`.
4. **Determinismo.** Belt, stelle, ring particle e screenshot devono restare deterministici; i test lo verificano.
5. **Budget di performance.** Ogni feature nuova deve dichiarare il costo e rispettare il budget della sezione 5.8.
6. **Realismo dichiarato.** Se una cosa è approssimata, l'interfaccia deve dirlo (badge "scala compressa", "effemeridi approssimate", "particelle illustrative"), non nasconderlo.
7. **Accessibilità.** Ogni nuovo controllo deve essere raggiungibile da tastiera, avere `aria-label`/stato e rispettare `prefers-reduced-motion`.
8. **Internazionalizzazione.** Ogni stringa nuova va aggiunta sia a `en` sia a `it` in `source/src/i18n.js`; il test controlla la parità delle chiavi.
9. **Documentazione.** Ogni modifica a dati, scala o controlli va riflessa in `README.md` e, se cambia il flusso, in `AGENTS.md`.

---

## 1. Executive summary

### 1.1 Cosa funziona già bene

Solaris ha una base tecnica notevole:

- pipeline WebGPU completa e ben separata in moduli (device, bindings, pipeline, target, renderer);
- rendering camera-relative, adatto a scene a scala enorme;
- corpi come **ellipsoid impostor** risolti analiticamente, con atmosfere, anelli e particelle;
- anelli di Saturno con optical depth reale, gap nominati, shadow ray e opposizione;
- belt e ring particle risolti con Keplero sul vertex shader;
- cielo procedurale con cubemap, stelle puntiformi e Via Lattea;
- UI curata, due lingue, deep link, eventi astronomici, minimappa, photo mode;
- build single-file, test puri e harness di screenshot headless.

Questa base va **conservata**. Il piano non propone un rewrite: propone di correggere i difetti di credibilità e di trasformare i punti deboli in punti di forza.

### 1.2 I cinque problemi principali emersi dall'audit

1. **Le fasce di asteroidi non sono credibili.** Il main belt, i Troiani e la fascia di Kuiper sono disegnati come splat additivi con una dimensione minima di 1,1 px e un pavimento di energia. A distanza si accumulano in bande luminose; vicino a Nettuno compare addirittura un **muro rettangolare di particelle** (riprodotto con la posa `neptunenight`). La causa non è solo "troppe particelle": il flusso solare usa `1 / a^0.8` invece di `1 / r^2`, c'è un `max(cover², 0.42)` che tiene accese le particelle sub-pixel, e non c'è occlusione/phase corretta.
2. **I primi piani crollano.** Da lontano i pianeti sono riconoscibili; da vicino (Giove, Marte, Luna, Venere, Encelado, Titano) diventano superfici sfocate, "a bolle" o bianche. La LOD del rumore è troppo aggressiva, il budget di ottave è fisso e non c'è una vera gestione della frequenza in funzione del pixel footprint. Giove a 25 000 km è una macchia marrone; la Luna a 1 279 km è un tappeto di crateri tutti uguali; Encelado è un disco bianco sovraesposto.
3. **La scala non è quella reale e la UI non lo dice abbastanza.** `ORBIT_SCALE = 1300`, `ORBIT_EXPONENT = 0.6`, `SUN_DISPLAY_SCALE = 0.5`. A 1 AU il Sole appare circa **9× più grande** del vero in angular diameter; la Terra è circa **18× troppo grande** rispetto alla propria orbita (gli altri pianeti hanno fattori diversi, perché la compressione non è lineare). La modalità 1:1 esiste (`V`) ma non è utilizzabile come modalità scientifica: il camera framing non si adatta, la minimappa resta compressa e non c'è un HUD di scala.
4. **Il look dei giganti e dei corpi ghiacciati è troppo "latteo".** Saturno, Nettuno, Urano, Encelado e Venere sono sovraesposti; i dettagli (Grande Macchia Rossa, Great Dark Spot, bande di Nettuno, tiger stripes di Encelado) sono invisibili o troppo deboli. Il tone mapping ACES + bloom + exposure per-corpo produce un aspetto pastello, non fotografico.
5. **La navigazione è ancora "demo".** Non c'è una vera camera orbitale, il wheel non punta al focus, il focus trascina la camera anche quando si vuole volare liberamente, il travel è fisso a 2,9 s e termina sempre nella stessa posa, non c'è target lock, non c'è collisione con anelli/atmosfere e l'HUD non dà informazioni di volo. Su mobile manca il controllo orbitale e le etichette sono minuscole.

### 1.3 Risultato atteso

Alla fine del piano:

- le fasce di asteroidi si vedono come **polvere sottile e realistica**, non come fasci luminosi o muri;
- i primi piani mostrano **dettaglio multi-scala stabile**, senza popping e senza superfici piatte;
- l'HUD dichiara sempre **scala, accuratezza e fonte dei dati**;
- la modalità **1:1 true scale** è una modalità di prima classe, non un trucco;
- eclissi, transiti, ombre degli anelli e fasi sono **visibili e coerenti** con le effemeridi;
- la navigazione è fluida, prevedibile, con target lock, orbita, collisioni morbide e travel cinematografico;
- il simulatore resta **single-file** e **zero-asset a runtime** per la modalità base, con un data pack opzionale per il realismo massimo;
- le performance sono misurate, con budget e regression test, non "a sensazione".

---

## 2. Baseline, evidenze e metodo

### 2.1 Baseline

- Commit di rollback: `0b9cd85`.
- Build corrente: `228.1 kB`, `84.1 kB` gzip.
- Test: 19/19 passano.
- `npm run check`: `index.html` aggiornato.
- Browser di verifica: Chrome headless con WebGPU.
- Screenshot generati con `tools/shoot.mjs` a `1600×900`, qualità alta (`lv=0`, `aa=4`), più una sessione browser interattiva (menu, picker, eventi, info card).

### 2.2 Evidenze visive raccolte

Sono state ispezionate, tra le altre, le pose:

`sun`, `mercury`, `venus`, `venusclose`, `earth`, `earthnight`, `earthlimb`, `moon`, `moonclose`, `phobos`, `mars`, `marsclose`, `jupiter`, `jupiterclose`, `jupitergrs`, `jupiterpolar`, `io`, `europa`, `ganymede`, `callisto`, `saturn`, `saturnclose`, `saturnrings`, `saturnwide`, `saturnedge`, `saturnshadow`, `titan`, `enceladus`, `uranus`, `neptune`, `neptuneclose`, `neptunegds`, `neptunenight`, `pluto`, `charon`, `ceres`, `haumea`, `makemake`, `eris`, `halley`, `vesta`, `pallas`, `hygiea`, `belt`, `beltfield`, `orrery`, `milky`.

Osservazioni principali, in ordine di gravità:

| # | Sintomo visto | Dove | Gravità |
|---|---|---|---|
| 1 | Muro rettangolare di particelle luminose vicino a Nettuno | `neptunenight`; sparisce con `?dbg=nobelt` | P0 |
| 2 | Banda di asteroidi luminosa e compatta vista dal Sole | `belt`; sembra una fitta nebbia di grani | P0 |
| 3 | Primi piani di Giove/Marte/Luna/Venere/Encelado sfocati o bianchi | pose close-up | P1 |
| 4 | Nettuno/Urano/Encelado sovraesposti, dettagli invisibili | `neptuneclose`, `neptunegds`, `uranus`, `enceladus` | P1 |
| 5 | Earth night: luci artificiali a chiazze e griglia rettangolare | `earthnight` | P1 |
| 6 | Saturno: ombra degli anelli nera e dura, anelli troppo lisci, scheggia bianca sul lembo | `saturn`, `saturnshadow`, `saturnrings` | P1 |
| 7 | Via Lattea come nuvola scura/sfocata, stelle troppo uniformi | `vesta`, `pallas`, `milky` | P1 |
| 8 | Venere con bande orizzontali a "scanline" e alone scuro | `venus`, `venusclose` | P1 |
| 9 | Plutone con alone verde sul terminatore notturno | `pluto` | P2 |
| 10 | Mercurio/Luna/Vesta/Pallade/Hygiea: crateri "a bolle", superfici generiche | pose relative | P1/P2 |
| 11 | Io/Europa/Ganimede/Callisto/Titano lontani dai rispettivi veri aspect | pose relative | P2 |
| 12 | Cerere senza bright spots, Vesta senza Rheasilvia, Haumea senza anello | pose relative | P2 |
| 13 | Cometa Halley: nucleo troppo grande e modellato come ellissoide generico | `halley` | P2 |
| 14 | HUD/picker/eventi: leggibilità, target piccoli, lista eventi non cronologica | UI | P2/P3 |

> Nota sui numeri: la scena headless a `1600×900` ha girato a ~60 fps nei casi normali, ~48 fps su Saturno close-up e ~44 fps su Giove close-up su questa macchina. Non è una misura GPU vera (WebGPU headless + rAF), ma indica che il close-up è già il caso più costoso e che il margine per il 4K è insufficiente. La sezione 5.8 introduce una misurazione corretta.

### 2.3 Metodo di audit

1. Lettura di tutti i moduli `source/src/*.js`, del template e del build.
2. Verifica dei dati astronomici contro le fonti note (JPL/IAU/NASA) e controllo delle formule.
3. Screenshot deterministici di tutte le pose disponibili + pose arbitrarie via `window.__pose`.
4. Debug pass (`?dbg=nosky,nobody,noglow,nobelt,nostars`) per isolare i sintomi.
5. Misurazione fps con `requestAnimationFrame` in headless e ispezione della risoluzione adattiva.
6. Test manuale della UI: menu, picker, eventi, info card, minimappa, tastiera, wheel.

---

## 3. Registro bug e difetti

### 3.1 P0 — Bloccanti

#### B0.1 — Muro di particelle della fascia di Kuiper / belt

**Sintomo:** nella posa `neptunenight` compare un blocco rettangolare di punti bianchi, largo centinaia di pixel, con bordi netti, che sembra un muro di asteroidi. Sparisce con `?dbg=nobelt`.

**Causa probabile:**
- `W_BELT` in `source/src/shader-scene.js` disegna **tutte** le istanze con `px = clamp(pxTrue, 1.10, 12.0)`;
- `cover = clamp(pxTrue / px, 0, 1)`, ma `energy = clamp(px / 1.10, 0.06, 1.7) * subVis * max(cover * cover, 0.42)`;
- il pavimento `0.42` mantiene visibili le particelle anche quando la loro area reale è infinitesima;
- il flusso è `1.75 / a^0.8`, non `1 / r²`;
- non c'è clipping per distanza/occlusione del Sole, né un pass "polvere" separato;
- la fascia di Kuiper ha 20 000 istanze distribuite su 30–76 AU; dalla vicinanza di Nettuno molte finiscono nella stessa piccola regione di schermo.

**Impatto:** è il difetto più visibile e conferma esattamente la sensazione dell'utente ("fasci troppo compatti e illuminati da lontano"). Va corretto prima di qualsiasi altra cosa.

**Fix richiesto:**
1. Separare **main belt**, **Trojan** e **Kuiper** in popolazioni con densità, albedo e LOD distinti.
2. Eliminare il pavimento `0.42`; usare conservazione dell'energia vera:
   - `solidAngle = π * pxTrue²`;
   - `splatArea = π * px²`;
   - `alpha = clamp(solidAngle / splatArea, 0, 1)`;
   - nessun `max(..., 0.42)`.
3. Sotto una soglia di dimensione apparente (es. `pxTrue < 0.35`), non disegnare il singolo grano: accumulare in un **pass di densità** separato (billboard di volume o raymarch 2D) con brightness proporzionale alla colonna di materia e non al numero di istanze.
4. Sopra una soglia (es. `pxTrue > 2.5`), passare a **sfere illuminate** con fase, albedo e self-shadow; sotto, usare un disco di polvere con phase function.
5. Calcolare il flusso con `1 / r²` e normalizzarlo tramite l'esposizione; non usare `0.8`.
6. Aggiungere un test headless che, dalla posa `neptunenight`, verifichi che il numero di pixel con luminanza > soglia in una regione di cielo non superi una soglia.
7. Aggiungere un test che confronti la luminanza integrata della fascia a 1 AU, 5 AU, 30 AU con una curva attesa.

**File:** `source/src/shader-scene.js` (`W_BELT`), `source/src/belts.js`, `source/src/gpu-buffers.js`, `source/src/renderer.js`, `source/src/scene-uniforms.js`, `source/src/shots.js`.

#### B0.2 — Flusso solare sbagliato per belt, particelle e polvere

**Sintomo:** le fasce restano luminose a distanze enormi; i grani "si illuminano" anche quando il Sole è dietro o lontano.

**Causa:** in `source/src/ephemeris.js:33`:

```js
body.flux = 1.75 * pow(1 / max(distanceAU, 0.05), 0.8);
```

e in `W_BELT`:

```wgsl
let flux = 1.75 / pow(a.p0.x, 0.8);
```

Il flusso reale è `L / (4πr²)`, quindi l'esponente è 2, non 0.8. L'esponente 0.8 è una scelta artistica che comprime la dinamica, ma rende impossibile una fascia credibile e falsa l'esposizione.

**Impatto:** errore fisico in tutta la scena; a 3 AU il flusso è ~4× troppo alto, a 40 AU è ~80× troppo alto.

**Fix:** usare `1 / r²` con una **normalizzazione all'esposizione** (es. `flux = 1.0 / r²` e exposure calibrata su 1 AU), oppure una `irradianceNormalized` esplicita. Aggiornare `computeExposureTarget`, i materiali e i test. Se si vuole mantenere la compressione artistica, applicarla **solo** all'esposizione, non al flusso fisico delle particelle.

**File:** `source/src/ephemeris.js`, `source/src/shader-scene.js`, `source/src/shader-bodies.js`, `source/src/shader-lib.js`, test.

#### B0.3 — Toni sovraesposti e dettagli invisibili su giganti e corpi ghiacciati

**Sintomo:** Nettuno, Urano, Encelado e Venere appaiono come dischi lattiginosi; Giove close-up è una macchia marrone; Saturno è quasi bianco; la Great Red Spot e il Great Dark Spot sono appena visibili.

**Cause concorrenti:**
- `computeExposureTarget` usa il flusso del corpo focalizzato, ma il tone mapping ACES + gamma 2.2 e il bloom sono calibrati su una scena molto scura;
- `W_PRE` ha soglia `0.95` e guadagno bloom basso, ma il bloom illumina le zone chiare e appiattisce;
- molti albedo sono alti (Encelado ~0.99, Venere ~0.78, Saturno ~0.8) e la luce solare è normalizzata in modo arbitrario;
- i materiali dei giganti usano un `limbMul` e un `brdf` che, insieme all'esposizione, saturano i canali;
- manca una gestione lineare/sRGB esplicita e una curva di tono adatta ai soggetti astronomici.

**Fix:**
1. Definire un **color management** esplicito: albedo in linear, illuminazione fisica, esposizione in EV, tone mapping AgX o PBR Neutral, gamma finale sRGB.
2. Separare `albedo` fisico da `display tint`; usare albedo misurati (es. Saturno 0.47 geometric, Nettuno 0.29, Encelado 0.99 ma con phase function corretta).
3. Ridurre il bloom alla sola luce HDR (Sole, glint, città) e non ai dischi planetari.
4. Aggiungere un input "EV" in photo mode e un auto-exposure con istogramma, non solo il flusso del focus.
5. Validare con immagini di riferimento NASA/JPL/Cassini per Saturno, Giove, Nettuno, Encelado.
6. Test: a parità di fase e distanza, la luminanza media del disco non deve superare 0.8 dopo il tone mapping; i dettagli (GRS/GDS) devono avere contrasto minimo misurabile.

**File:** `source/src/shader-post.js`, `source/src/scene-uniforms.js`, `source/src/shader-bodies.js`, `source/src/data.js`, `source/src/render-targets.js`.

### 3.2 P1 — Gravi

#### B1.1 — Primi piani privi di dettaglio multi-scala

**Sintomo:** `jupiterclose`, `jupitergrs`, `jupiterpolar`, `marsclose`, `moonclose`, `venusclose`, `earthlimb` sono sfocati; crateri e nuvole sembrano "bubble wrap"; il dettaglio non aumenta avvicinandosi.

**Causa:**
- `oct` è fisso (massimo 6); `fbmL` applica una LOD che spegne le ottave in base a `fp` ma il numero di ottave disponibili è troppo basso per i primi piani;
- le frequenze base sono calibrate sul disco intero (es. `p * 3.0` per Giove), quindi a 25 000 km si vedono solo poche onde;
- i crateri usano celle fisse (6.5/15/32) e vengono scartati sotto una soglia; a distanza ravvicinata il reticolo resta troppo grosso;
- `surf()` non ha un pass di dettaglio screen-space (es. normal map procedurale hi-res, triplanar detail);
- non c'è self-shadowing o ambient occlusion del terreno.

**Fix:**
1. Aumentare il budget di ottave in modo adattivo: `oct = mix(4, 12, detailWeight)` con `detailWeight` basato su `fp` e sulla dimensione apparente; distribuire le ottave su più famiglie di frequenze (base, meso, micro).
2. Usare una **LOD continua** (non `if` binari) con pesi per ottava; `fbmC` è già un buon punto di partenza.
3. Aggiungere un layer di **detail screen-space** (triplanar noise, normal map procedurale) che non dipenda dalla scala del corpo.
4. Crateri: passare a una distribuzione di dimensioni continua e a un massimo di celle più alto; usare il footprint per fondere crateri sub-pixel in una rugosità media.
5. Aggiungere self-shadowing dei crateri/rilievi (SSAO o horizon-based) e normali coerenti.
6. Test visivo: per ogni corpo, screenshot a 1 R, 2 R, 5 R, 20 R e verifica che il contrasto RMS non crolli.

**File:** `source/src/shader-bodies.js` (`surf`, `earthA`, `gasBands`, `craters3`), `source/src/shader-lib.js`, `source/src/quality.js`.

#### B1.2 — Earth night: luci artificiali non credibili e "griglia" rettangolare

**Sintomo:** la faccia notturna della Terra mostra una griglia di punti luminosi con un bordo rettangolare netto; intere coste sono illuminate come se fossero città.

**Causa:**
- `city` usa `popField` procedurale + `coast * 0.20`, quindi le coste diventano luminose;
- `cityCore` è un secondo rumore ad alta frequenza, non una distribuzione di città;
- non c'è una maschera reale di popolazione né una texture Black Marble;
- la griglia può essere amplificata dal campionamento della maschera land a 2048×1024 e dal rumore procedurale ad alta frequenza.

**Fix:**
1. Sostituire le luci procedurali con una **night-lights map** reale (NASA Black Marble / VIIRS), compressa e incorporata o caricata come data pack opzionale.
2. In fallback procedurale, usare una distribuzione a cluster (città + sobborghi + corridoi fluviali), non `coast * 0.20`; escludere oceani e aree disabitate.
3. Modulare con `night = smoothstep(...)`, niente luci sul lato diurno.
4. Aggiungere bloom solo per le luci e una lieve scintillazione temporale opzionale (non twinkle a caso).
5. Test: la notte non deve avere più di X% di pixel di terra illuminati; la distribuzione deve essere sparsa.

**File:** `source/src/shader-bodies.js` (`earthA`), `source/src/land.js`, `source/src/gpu-textures.js`, `source/src/data.js`, eventuale data pack.

#### B1.3 — Saturno: scheggia bianca sul lembo, ombre troppo dure, anelli lisci

**Sintomo:**
- una scheggia bianca triangolare sporge dal lembo superiore di Saturno in più pose (`saturn`, `saturnshadow`);
- l'ombra degli anelli sul pianeta è nera e netta, senza penombra visibile né light scattering;
- gli anelli a distanza media sono larghe bande lisce, con pochi ringlets.

**Causa probabile:**
- la scheggia è un artefatto di depth/geometry tra ring pass, ring particles o una luna parzialmente occlusa; va isolata con `?dbg=noring`, `noringpart`, `nobody`;
- `ringShadow` usa 5 campioni e `dr` piccolo; l'ombra è corretta ma il materiale del pianeta non riceve luce diffusa sufficiente;
- il LOD degli anelli (`lod(s, freq)`) spegne le alte frequenze troppo presto; `ringNoise` e i ringlets sono lì ma non emergono;
- la profondità ottica è buona, ma l'albedo/phase e la mancanza di multiple scattering rendono il disco piatto.

**Fix:**
1. Riprodurre la scheggia con i debug pass, identificare il pass e correggere il clip/depth; aggiungere un test "no detached fragments" sulle pose Saturn.
2. Ring shadow: aggiungere una penombra più ampia e una luce diffusa residua; il nero puro non esiste in un sistema con anelli che riflettono.
3. Aumentare la risoluzione radiale percepita: LUT 1D dell'optical depth, più ringlets, spokes, densità waves; usare un minimo di 2 campioni per pixel per le strutture fini.
4. Aggiungere **ring self-shadowing** e **ring-shine** coerenti.
5. Correggere il colore: la B ring non deve essere bianca uniforme; usare albedo per regione e fase.

**File:** `source/src/shader-bodies.js` (`W_RING`, `W_RINGPART`, `surf` Saturn), `source/src/shader-lib.js` (`saturnRingTau`), `source/src/rings.js`, `source/src/renderer.js`.

#### B1.4 — Venere: scanline e alone scuro

**Sintomo:** il disco di Venere ha bande orizzontali regolari e un alone scuro sul bordo.

**Causa:** il campo di rumore usa frequenze con un asse molto allungato (`vec3f(3.2, 3.2, 30.0)`) e il termine `wave = sin(lat * 46 + ...)`; a certe distanze il pattern diventa una scanline. L'alone è la combinazione di limb darkening + glow dell'atmosfera non integrato.

**Fix:**
1. Sostituire il pattern a scanline con un rumore 3D isotropo e una modulazione di albedo molto bassa (Venere visibile è quasi featureless; l'UV Y va mostrato in una modalità separata).
2. Rendere l'atmosfera di Venere un vero scattering Mie con fase forward e un alone luminoso, non un anello scuro.
3. Aggiungere una modalità "UV" opzionale per mostrare la Y e le strutture reali.
4. Validare contro immagini Akatsuki/Venus Express.

**File:** `source/src/shader-bodies.js` (`surf` Venere, `W_GLOW`).

#### B1.5 — Plutone: alone verde e colori sbagliati

**Sintomo:** il terminatore notturno di Plutone ha un alone verde.

**Causa:** in `W_GLOW`, il colore di airglow di default è verde (`glowColor = vec3f(0.16, 0.55, 0.30)`) e viene usato per tutti i corpi con atmosfera che non siano Earth o Venus. Plutone ha un'atmosfera blu tenue; Titano è arancione; i giganti hanno glow diversi.

**Fix:** rendere il colore di airglow un dato per corpo (`body.airglow`), con Plutone blu-cyan e Titan arancio; rimuovere il default verde o usarlo solo per Earth. Aggiungere un test che verifichi che il colore del glow di Plutone sia nel range blu.

**File:** `source/src/shader-bodies.js` (`W_GLOW`), `source/src/data.js`, `source/src/scene-instances.js`.

#### B1.6 — Encelado bianco e senza plume

**Sintomo:** disco bianco puro, sovraesposto; non si vedono tiger stripes né plume.

**Causa:** albedo ~0.99, `b.s.x` e exposure; il plume esiste solo nel ramo `kind == 16` ma il glow è additivo e satura; la superficie ha solo un accenno di stripe.

**Fix:**
1. Ridurre l'albedo e usare una BRDF Hapke/Lommel-Seeliger con opposizione; Encelado è brillante ma non un foglio bianco.
2. Aggiungere tiger stripes reali (4 bande) e plume con scattering forward, dipendenza dall'apoapside e ombra.
3. Sincronizzare il plume con l'orbita e la posizione del Sole.
4. Validare contro Cassini.

**File:** `source/src/shader-bodies.js`, `source/src/ephemeris.js` (`plume`), `source/src/data.js`.

#### B1.7 — Nettuno: Great Dark Spot invisibile e dettagli piatti

**Sintomo:** Nettuno è un disco azzurro chiaro; il GDS non si vede; le bande sono debolissime.

**Causa:** il GDS è implementato con `ds * 0.94` ma la combinazione di albedo basso, exposure e bloom lo cancella; il `limbMul` e il methane haze sono troppo forti; il tone mapping satura.

**Fix:**
1. Ricalibrare albedo/contrasto per Nettuno (zones vs belts ~2:1) e il GDS (scuro, con bordo e cirri).
2. Ridurre l'haze/limb e l'esposizione; usare un tone mapping che preservi i dettagli nel blu.
3. Aggiungere il GDS alla longitudine corretta (o a una longitudine dichiarata "1989 epoch") e i cirri compagni.
4. Validare contro Voyager 2/Hubble.

**File:** `source/src/shader-bodies.js` (`gasBands` Nettuno), `source/src/scene-uniforms.js`, `source/src/shader-post.js`.

#### B1.8 — Giove: bande e GRS poco definiti

**Sintomo:** Giove è una torta pastello; GRS piccolo e sfocato; bande senza turbolenza.

**Causa:** LOD e frequenze basse; albedo scelti per non saturare; bloom; mancanza di dettaglio ad alta frequenza.

**Fix:**
1. Aumentare il contrasto delle bande e la saturazione del NEB/SEB; usare albedo misurati.
2. GRS più grande e definito, con collar, spirale e wake; posizione in System III.
3. Aggiungere festoni, hot spots, ovali bianchi, cicloni polari, lightning.
4. Aumentare la LOD close-up (B1.1) e ridurre il bloom sul disco.

**File:** `source/src/shader-bodies.js` (`gasBands`), `source/src/quality.js`, `source/src/shader-post.js`.

#### B1.9 — Luna/Marte/Mercurio: superfici "bubble wrap"

**Sintomo:** crateri tutti uguali e troppo grandi; niente self-shadow; mari lunari casuali; Marte senza Valles Marineris/Olympus visibili.

**Causa:** `craters3` usa 3 scale e crateri sferici; la distribuzione di dimensioni è limitata; manca self-shadowing; le feature di Marte sono guidate da coordinate procedurali non da mappe reali.

**Fix:**
1. Distribuzione di crateri a legge di potenza continua, con bacini, ejecta, raggi e degrado.
2. Self-shadow dei crateri (almeno per i crateri risolti) e normali derivate dal height field.
3. Per Marte: usare MOLA/HRSC (o un heightmap compresso) per Valles Marineris, Olympus Mons, Hellas, Tharsis; per la Luna: LRO/LOLA + maria reali; per Mercurio: MESSENGER.
4. Aggiungere polvere/regolite e variazioni di albedo.

**File:** `source/src/shader-bodies.js`, `source/src/shader-lib.js`, eventuale data pack.

#### B1.10 — Via Lattea e stelle poco credibili

**Sintomo:** la Via Lattea è una nuvola scura/sfocata; le stelle sono una polvere uniforme bianca; poche stelle brillanti colorate; i deep sky sono segni.

**Causa:**
- il bake del cielo è a 1024 e usa fbm a bassa frequenza; non c'è una vera distribuzione di stelle nel disco galattico;
- le stelle sintetiche sono generate con una magnitudine casuale e una distribuzione quasi isotropa; 36 000 stelle non bastano per una Via Lattea realistica;
- i deep sky (M31, M42, M45) sono direzioni hard-coded, non calcolate;
- manca l'estinzione galattica e la densità stellare.

**Fix:**
1. Usare un catalogo reale (Gaia DR3 bright subset, 50–200k stelle) compresso, con magnitudine, colore e posizione; oppure generare una distribuzione calibrata sulla Via Lattea con cluster e dust lanes.
2. Aumentare la risoluzione del cubemap a 2048 e usare un modello di emissione a più componenti (bulge, disco, alone, HII, dust).
3. Calcolare M31/M42/M45 e LMC/SMC dalle coordinate reali.
4. Aggiungere exposure/estinzione atmosferica? (nello spazio no) e PSF coerente con la risoluzione.
5. Validare l'orientamento galattico con coordinate note.

**File:** `source/src/stars.js`, `source/src/shader-sky.js`, `source/src/gpu-textures.js`, `source/src/sky.js`.

### 3.3 P2 — Correttezza e rifiniture

#### B2.1 — Raggio medio usato come raggio equatoriale

`data.js` usa `r` come raggio medio per i giganti e applica `pol = r * (1 - flat)`. Per Giove/Saturno/Urano/Nettuno il raggio equatoriale è più grande del medio; le superfici e gli anelli risultano ~2–3% piccoli. Esempio: Saturno `r=58232`, `flat=0.09796` → `pol=52532 km`, mentre il vero polo è ~54364 km. Va separato in `equatorialRadius`, `polarRadius`, `meanRadius`.

#### B2.2 — Halley troppo grande

`DWARFS` imposta `r: 22 km` per Halley, ma il nucleo reale è circa 15×8×8 km (raggio equivalente ~5–6 km). Va corretto e modellato come corpo irregolare con getti.

#### B2.3 — Rotazioni arbitrarie

`ephemeris.js` usa `TAU * days / body.spin + 2.1` per ogni corpo che non sia la Terra. La fase 2.1 è arbitraria, quindi la longitudine del meridiano, la posizione della GRS e le facce delle lune non sono reali. Va introdotto `W0`, `Wdot`, `poleRA`, `poleDec` da IAU WGCCRE e usato un `rotationModel` per corpo.

#### B2.4 — Lune e sonde non ephemeridi

Solo la Luna ha i rate di nodo/perigeo e i Galileiani hanno fasi approximate. Le lune di Saturno/Urano/Nettuno e Caronte hanno fasi arbitrarie; le sonde usano ora state vector JPL (LEO kepleriano, L2 con alone, Voyager lineari) ma senza perturbazioni secolari. Va dichiarato; per le lune principali resta valido il modello di elementi medi JPL con rate secolari.

#### B2.5 — Eclissi e transiti non visibili

La Luna è allineata per i bookmark, ma la sua ombra sulla Terra non viene disegnata: `uploadShadowCasters` include solo corpi con `R >= 30` raggi terrestri, quindi la Luna (0.27 R), Io, Europa, Ganimede, ecc. sono esclusi. Il transito di Mercurio non è visibile. Va aggiunto un numero variabile di caster per lune/asteroidi e un test visivo per le date degli eventi.

#### B2.6 — Orbit paths non aggiornati con gli elementi secolari

`buildHeliocentricOrbitPaths()` usa gli elementi J2000, mentre `updateHeliocentricBodies()` usa gli elementi al tempo corrente. A 1800/2100 la linea orbitale può non passare per il pianeta. Va rigenerata con gli elementi all'epoca corrente o con una polilinea corretta.

#### B2.7 — Anelli: spessore e dimensioni delle particelle irrealistici

`rings.js` dà offset verticale ±0.0038 R (≈220 km per Saturno) e dimensioni fino a 90 km; gli anelli reali sono spessi metri/decine di metri e le particelle sono cm–m, con pochi boulders. Va ridotto lo spessore, ridotta la size massima, e usato un LOD che non mostri i boulder come pianeti.

#### B2.8 — Anelli di Nettuno/Urano e particelle senza fase corretta

`W_RINGPART` usa `phase = 0.55 + 0.45 * clamp(dot(L, toCam))`, quindi le particelle restano almeno al 55% luminose anche sul lato notturno. Va usata una phase function e lo shadow del pianeta/anel.

#### B2.9 — `earthA` nuvole e cicloni fissi

I cicloni sono 5 spirali a longitudini/latitudini fisse che ruotano con `U.misc.x * 0.006`; le nuvole non si evolvono realisticamente. Vanno usati campi di nuvole con wind shear e una texture reale (o un modello procedurale dinamico) e i cicloni devono nascere/morire.

#### B2.10 — `body.flux` per le lune

`updateMoonBodies` assegna `body.flux = parent.flux`, ma il flusso solare su una luna dipende dalla sua distanza dal Sole; per la Luna la differenza è piccola, ma per le lune di Giove/Saturno no. Va calcolato da `body.pos`/rAU.

#### B2.11 — Atmosfera terrestre troppo spessa e niente ozono

`atmo[3] = 0.042 R` (≈268 km) e `H = 0.26 * 0.042 R` (≈69 km), mentre la scala reale è ~8 km; l'atmosfera appare gonfia. Manca l'ozono e la diffusione multipla. Va ridotta la scala o resa fisicamente plausibile, aggiunto O3 e un modello di multiple scattering.

#### B2.12 — Terminatori duri e niente twilight su molti corpi

I giganti e Venere hanno un twilight finto, ma Marte/Mercurio/Luna hanno un taglio netto; le eclissi/l'ombra degli anelli sono nere. Va aggiunta una luce diffusa residua e una penombra più ampia.

#### B2.13 — `SUN_DISPLAY_SCALE` e angular size

Il Sole è disegnato a 0.5× ma l'orbita è compressa; a 1 AU il Sole appare 9× più grande. La UI deve mostrare il fattore di compressione e la modalità 1:1 deve essere realmente usabile.

#### B2.14 — `VIEW_DISTANCE_IN_RADII` e posa fissa

Tutte le pose usano una distanza fissa per tipo di corpo e un'elevazione fissa; i giganti con anelli hanno `elevationFloor=0.46`, che impedisce viste radenti; i close-up finiscono dentro l'atmosfera/glow. Va resa la distanza adattiva alla FOV e al corpo, con un minimo di sicurezza per l'atmosfera.

#### B2.15 — UI e accessibilità

- etichette 9 px, opacità 0.5, bersagli piccoli;
- `#touch` ha `aria-hidden="true"` nonostante sia interattivo;
- label `tabIndex=-1` e `disabled` finché visibili: non sono raggiungibili da tastiera;
- il menu non ha focus trap;
- il canvas non ha una descrizione accessibile;
- colori a basso contrasto;
- il picker ha 43 elementi e nessun gruppo collassabile; l'event list non è ordinata cronologicamente;
- `search` placeholder dice "43" hardcoded; se si aggiungono corpi va aggiornato;
- il touch pad non ha zoom/ottica;
- il tasto `F` è photo mode e non può essere "follow"; va rivisto il keymap.

#### B2.16 — Audio

Solo mute, nessun volume; il drone è sempre uguale; manca un feedback per travel/arrivo/eclissi; ma è una rifinitura.

#### B2.17 — README e claim

Il README dice "ultrarealistic", "zero assets", "43 worlds"; alcune affermazioni sono vere solo in modo qualitativo. Va aggiunto un "Accuracy & Limitations" più esplicito e un badge "scala compressa" nell'app. Non va tolta l'identità, ma va resa onesta.

---

## 4. Analisi delle differenze rispetto al Sistema Solare reale

### 4.1 Scala e unità

| Elemento | Modello attuale | Realtà | Conseguenza |
|---|---|---|---|
| Unità | 1 unità = raggio terrestre (6371 km) | ok come unità interna | buona |
| Distanze eliocentriche | `1300 × r_AU^0.6` | `r_AU × 23481` unità | compressione non lineare, angoli e parallasse falsati |
| Sole | `0.5 ×` raggio vero in modalità cinematografica | 109.3 R⊕ | a 1 AU appare ~9× troppo grande |
| Pianeti | raggio medio, oblate con `r*(1-flat)` | raggio equatoriale/polare | ~2–3% errore sui giganti |
| Lune | distanze e periodi veri per la maggior parte | elementi medi | fasi non reali |
| Anelli | optical depth di Saturno buona | Cassini UVIS/RSS | particelle/thickness non reali |
| Belt | 26k + 4k + 20k istanze | miliardi di corpi, massa totale ~4% Luna | densità e luminosità non calibrate |

**Raccomandazione:** introdurre una modalità **True Scale** di prima classe (sezione 5.1) e mostrare sempre un badge di scala. La modalità cinematografica può restare, ma non deve essere scambiata per una simulazione 1:1.

### 4.2 Effemeridi e rotazioni

| Elemento | Stato | Limite |
|---|---|---|
| Elementi planetari | JPL approximate, 1800–2050 | extrapolazione a 2100; no perturbazioni |
| Orbite | polilinee J2000 | non seguono i rate secolari |
| Luna | mean elements + node/perigee rates | elongazione buona a 1–2°, non eclipse-grade |
| Galileiani | fasi approximate + risonanza | non eventi reali |
| Lune di Saturno/Urano/Nettuno | fasi arbitrarie | posizioni non reali |
| Rotazioni | Terra con GMST-like; altri con `+2.1` | longitudini arbitrarie |
| Sonde | orbite circolari / tracce lineari | non state vectors |
| Eclissi | allineamento approssimativo | ombre non renderizzate |

**Raccomandazione:** usare VSOP87/ELP2000 (o un dataset Chebyshev compresso) per i pianeti e la Luna, elementi medi JPL per le lune, IAU WGCCRE per le rotazioni, e dichiarare l'accuratezza nell'HUD. Per il 2061 di Halley, gli elementi di Halley sono accettabili ma vanno verificati.

### 4.3 Forma e superficie

| Corpo | Cosa manca |
|---|---|
| Mercurio | albedo scuro, Caloris, raggi, scarp |
| Venere | cloud deck quasi featureless, UV Y, super-rotazione, airglow |
| Terra | topografia/land cover reali, nuvole reali, night lights, ozono, oceano |
| Marte | MOLA, Valles Marineris, Olympus, calotte, tempeste |
| Giove | bande/GRS/ovali/cicloni/lightning/aurora |
| Saturno | bande, esagono, uragani, ring self-shadow |
| Urano | bande deboli, polar hood, spot, anelli |
| Nettuno | GDS, bande, cirri, aurora, archi |
| Luna | maria reali, Tycho/Copernicus, regolite |
| Io/Europa/Ganimede/Callisto | paterae, lineae, chaos, grooved terrain |
| Titano | haze detached, laghi, polar hood |
| Encelado | tiger stripes, plume |
| Tritone | geysers, cantaloupe terrain |
| Plutone | Sputnik Planitia, Cthulhu, haze blu |
| Cerere | bright spots (Occator) |
| Vesta | Rheasilvia, troughs |
| Pallas/Hygiea | forma triassiale, crateri |
| Haumea | elongazione, anello, lune |
| MakeMake/Eris | superficie e lune |
| Halley | forma, getti, coma, code |

### 4.4 Atmosfere, anelli, luce

- **Atmosfere:** manca multiple scattering, ozono, aerosol, rifrazione, airglow per-corpo, ombre delle lune; la scala è troppo spessa.
- **Anelli:** manca self-shadowing, multiple scattering, forward scattering corretto, spessore fisico, particelle realistiche; gli archi di Nettuno e gli anelli di Urano sono troppo "linee".
- **Luce:** manca planetshine/ringshine coerente, ombre delle lune, eclissi, luce zodiacale, estinzione; il bloom e il tone mapping non sono fisici.
- **Sole:** manca rotazione differenziale, ciclo magnetico, macchie con penombra, faculae, protuberanze, vento solare, flare.

### 4.5 Asteroidi, Troiani, Kuiper

- La fascia principale è troppo densa e troppo luminosa; i Troiani sono un cluster compatto; la Kuiper belt è una "parete" a distanza.
- Mancano: distribuzione di dimensioni realistica, albedo, spettri, famiglie, risonanze, inclinazioni, eccentricità, spessore verticale, collisioni, rotazioni.
- La fascia dovrebbe essere **quasi invisibile a occhio nudo** dalla Terra; la spettacolarità va ottenuta con un "boost" opzionale, non con la fisica.
- I corpi tracciati (Vesta, Pallas, Hygiea) sono ellissoidi oblati; mancano le forme triassiali.
- La fascia di Kuiper non dovrebbe essere visibile come muro; va resa una debole banda di polvere, con densità e LOD.

### 4.6 Stelle eVia Lattea

- Il cielo ha 60 stelle nominate + 36k sintetiche; manca Gaia, l'estinzione, la densità galattica, i cluster, le nebulose.
- La Via Lattea è un fbm a bassa frequenza; manca la struttura a bracci, il bulge, le dust lanes, le stelle.
- M31/M42/M45/LMC/SMC sono hard-coded; vanno calcolati.
- La magnitudine sintetica può generare stelle troppo brillanti; la distribuzione non è calibrata.
- La PSF va resa coerente con esposizione, risoluzione e brightness.

### 4.7 Eventi e dati

- Gli eventi sono corretti come date (verificati: eclissi 2026/2027, opposizione Marte 2025, transito Mercurio 2032, Halley 2061), ma non sono visualizzati (eclissi/transiti).
- La lista non è cronologica; mancano descrizioni, luogo, visibilità, path.
- L'info card ha massa/gravità/temp statiche e in inglese; mancano dati per le lune.
- Manca una citazione delle fonti e un'indicazione di accuratezza.

---

## 5. Piano di miglioramento dettagliato

### 5.1 Nucleo "realismo": dati, scala, effemeridi, rotazioni

#### R1 — Ridisegno della scala e modalità

**Problema:** la compressione è utile ma invisibile; il 1:1 non è usabile.

**Progetto:**
- `source/src/scale.js` con:
  - `SCALE_MODE = 'cinematic' | 'true' | 'orrery'`;
  - `displayRadiusFromAU(rAU)`, `displayDistanceFromAU`, `scaleFactorForHUD()`;
  - `bodyAngularSize`, `solarAngularSize`;
  - `compressionLabel` (es. "orbite ×18 a 1 AU", "Sole 0.5×").
- **Cinematic** (default attuale, ma dichiarato): distanze compresse, Sole 0.5×; per overview e travel.
- **True Scale** (prima classe): 1 unità = 1 raggio terrestre; distanze reali; Sole 1×; camera auto-framing; FOV telescopico; target lock; HUD con distanza reale, angular size, tempo luce.
- **Orrery**: vista 3D compatta con etichette e orbite, per capire il sistema; non è una modalità fisica.
- URL: `?scale=true`, `?scale=cinematic`, `#body`; il toggle `V` cicla e mostra un toast.
- Badge persistente nell'HUD (es. "SCALA CINEMATICA · orbite ×18 · Sole 0.5×") e nel menu footer.
- Test: a 1 AU, in True Scale, il diametro angolare del Sole è 0.53° ± 0.02°; la Terra è 0.0049°; Giove 0.009°; in Cinematic i fattori sono quelli dichiarati.

**File:** nuovi `scale.js`, `data.js`, `ephemeris.js`, `hud.js`, `minimap.js`, `actions.js`, `README`, test.

#### R2 — Modello fisico dei corpi

**Problema:** `r` medio, `flat` unico, niente triassiale.

**Progetto:**
- `body.axes = [a, b, c]` in km (equatoriale, equatoriale, polare) e `meanRadius`.
- Per i giganti: `a` equatoriale, `c` polare, `b=a` (oblate).
- Per Vesta/Pallas/Hygiea/Ceres/Haumea/Halley/Phobos/Deimos: `axes` triassiali reali.
- `R` (bounding) = max(axes) per collisioni/depth.
- `pol` resta per compatibilità? Meglio sostituire con `axes` e aggiornare `writeBodyRecord`, `b.e`, `ringShadow`, `bodyPose`.
- `ring.inner/outer` in raggi equatoriali.
- UI: mostrare raggio medio/equatoriale e link alla fonte.
- Test: Saturn equatorial/polar; Vesta triaxial; Haumea; Halley.

**File:** `data.js`, `bodies.js`, `scene-instances.js`, `shader-bodies.js`, `hud.js`, `README`, test.

#### R3 — Effemeridi di alta qualità

**Problema:** JPL approximate 1800–2050, extrapolazione 2100, lune arbitrarie.

**Progetto:**
- **Pianeti e Plutone:** VSOP87D troncato (coefficienti in `source/src/vsop87.js`) o tabella Chebyshev precompilata da DE440; accuratezza <1 arcmin 1800–2100. VSOP87 è più compatto e adatto al single-file.
- **Luna:** ELP2000-82B troncato o serie di Meeus; accuratezza <0.1°; mantenere i rate di nodo/perigeo.
- **Galileiani:** elementi medi JPL + risonanza di Laplace + rate; accuratezza ~0.1–0.5°.
- **Saturno/Urano/Nettuno:** elementi medi JPL dei satelliti principali (Mimas, Enceladus, Tethys, Dione, Rhea, Titan, Iapetus, Ariel, Umbriel, Titania, Oberon, Triton, Charon) con rate secolari; se non si può, dichiarare "illustrativo".
- **Plutone–Caronte:** baricentro già presente; mantenere.
- **Halley:** elementi JPL + correzione; nucleo piccolo; attività.
- **Sonde:** usare state vector semplificati o tracce da JPL Horizons per ISS/Hubble/JWST/Voyager (almeno posizione e direzione); dichiarare "illustrativo" se non accurato.
- **Orbite:** rigenerare le polilinee con gli elementi all'epoca corrente o con i rate; non usare J2000 fisso.
- **Data source:** commento in testa a ogni dataset con URL/fonte e data di estrazione; test di accuratezza rispetto a un set di reference (Horizons) con tolleranze.

**File:** `data.js`, `ephemeris.js`, `kepler.js`, `orbits.js`, nuovo `vsop87.js`/`elp.js`, test.

#### R4 — Rotazioni IAU

**Problema:** fase `+2.1` arbitraria.

**Progetto:**
- Ogni corpo ha `poleRA`, `poleDec`, `poleRateRA`, `poleRateDec`, `W0`, `Wdot` (IAU WGCCRE).
- `rotationAngle = W0 + Wdot * d` (gradi), con `Wdot` in deg/day.
- Per la Terra usare GMST (già presente) e mantenere la calibrazione Greenwich.
- Per le lune tidally locked usare l'angolo di latitudine vero + librazione.
- Per i giganti, la GRS/GDS hanno una longitudine System III definita e drift misurato.
- Test: Mercurio 3:2, Venere retrograda, Urano retrogrado, Giove GRS a longitudine attesa a una data.

**File:** `data.js`, `bodies.js`, `ephemeris.js`, `math.js`, test.

#### R5 — Ombre, eclissi, transiti

**Problema:** ombre delle lune assenti; eclissi non visibili.

**Progetto:**
- `MAX_SHADOW_CASTERS` dinamico (es. 32) e caster per: pianeti, lune principali, asteroidi tracciati.
- `shadowCast` concludente: ombra umbra/penombra basata sul disco solare; per la Luna usare un cono d'ombra corretto.
- Rendere l'ombra su corpi e atmosfere, anelli e particelle.
- Aggiungere un pass "eclipse" o un fattore di luce per i corpi in ombra.
- Eventi: 2026-08-12 eclissi solare (ombra sulla Terra), 2026-03-03 eclissi lunare (Luna nell'ombra terrestre), 2032 transito di Mercurio (disco di Mercurio sul Sole + ombra).
- Test visivo: screenshot alle date evento; il pixel di ombra deve essere nel posto giusto; test numerico della separazione angolare.

**File:** `scene-instances.js`, `shader-lib.js` (`shadowCast`), `shader-bodies.js`, `events.js`, `shots.js`, test.

#### R6 — Accuratezza dichiarata e fonte

- HUD/menu: badge "Effemeridi: VSOP87/ELP2000 · accuratezza <0.1° · 1800–2100"; oppure "Approssimato".
- Pannello "Metodo e fonti" nel menu.
- README aggiornato con limiti.
- Test di accuratezza vs reference.

### 5.2 Rendering dei pianeti e dei corpi

#### PL1 — Terra

**Obiettivi:** la Terra deve essere riconoscibile a ogni distanza, con oceani, nuvole, ghiacci, luci notturne e atmosfera blu.

**Interventi:**
1. **Dati reali** (raccomandato): Blue Marble/Black Marble/GEBCO/Natural Earth a 4K/8K, compressi (WebP/AVIF) e incorporati o data pack.
   - albedo/land cover, topografia, batimetria, night lights, cloud map;
   - maschera ghiaccio mare stagionale;
   - texture 2D equirettangolare con mip; fallback procedurale.
2. **Oceano:** BRDF GGX con roughness variabile, Fresnel, sun glint, whitecaps, foam costiero; colore per profondità.
3. **Nuvole:** raymarch di uno shell sottile o texture con parallasse; ombre direzionali; copertura variabile; ITCZ, storm tracks; niente cicloni a coordinate fisse.
4. **Atmosfera:** Rayleigh + Mie + ozono; scala 8 km; multiple scattering approssimato; alba/tramonto; airglow; aurora.
5. **Luci notturne:** Black Marble, sparse; niente coste illuminate.
6. **Ghiacci:** neve/ghiaccio polare e stagionale; albedo.
7. **LOD:** texture mip + dettaglio procedurale per close-up; nessun bordo di texture.

**File:** `shader-bodies.js` (`earthA`), `land.js`, `gpu-textures.js`, `data.js`, `shader-lib.js`, data pack, test.

#### PL2 — Marte

- MOLA/HRSC (o heightmap compresso) per topografia; albedo Viking/MRO.
- Valles Marineris, Olympus Mons, Tharsis, Hellas; calotte; tempeste di sabbia; nuvole CO2; atmosfera sottile blu; lune.
- Colore: rosso/ossido, non marrone piatto; regolite e basalto.
- BRDF Hapke/Lommel-Seeliger.

#### PL3 — Venere

- True-color: deck quasi featureless, crema; UV mode con Y; super-rotazione; polar hood; gravity waves; airglow notturno.
- Atmosfera: Mie forward, spessa; alone luminoso non scuro.
- Radar mode opzionale (Magellan) per mostrare la superficie.

#### PL4 — Giove

- Bande nominate con latitudini reali; NEB/SEB, zone, festoni, hot spots, ovali bianchi, GRS, Oval BA, cicloni polari, aurora, lightning.
- Albedo/contrasto misurati; LOD close-up; niente "pastello".
- GRS con collar, spirale, wake; longitudine System III.
- Ring gossamer.

#### PL5 — Saturno

- Bande con Cassini nomenclature; esagono polare; uragani; aurora; ring shadow e ringshine.
- Anelli: optical depth, ringlets, density waves, spokes, F ring, Encke/Keeler, self-shadow.
- Correggere scheggia bianca, ombre dure, esposizione.

#### PL6 — Urano e Nettuno

- Urano: bande deboli, polar hood, spot, anelli sottili, inclinazione assiale 98°, stagioni.
- Nettuno: GDS, bande, cirri, aurora, archi di Adams, ring sistema.
- Esposizione e contrasto; niente dischi lattiginosi.

#### PL7 — Luna e lune

- Luna: LRO/LOLA + maria + Tycho/Copernicus + regolite; librazione; eclissi.
- Io: paterae, lava, plume, SO2; Europa: lineae, chaos, ocean; Ganimede: grooved, polar; Callisto: crateri, Valhalla.
- Saturno: Mimas (Herschel), Encelado (tiger stripes/plume), Teti, Dione, Rea, Titano (haze/lakes), Giapeto (dual albedo), Iperione.
- Urano: Ariel, Umbriel, Titania, Oberon; Nettuno: Tritone (geysers, cantaloupe); Plutone: Caronte.
- Dati per lune: massa/gravità/temp; non "—".

#### PL8 — Asteroidi e pianeti nani

- Vesta: triassiale, Rheasilvia, troughs, crateri; albedo.
- Pallas: triassiale, crateri; Hygiea: forma; Ceres: Occator bright spots, Ahuna Mons, crateri.
- Haumea: ellissoide triassiale, anello, lune; Makemake/Eris: superfici, lune.
- Forme da modelli reali (USGS/NASA) o spherical harmonics; non sfere oblique.
- Rotazioni e light curve.

#### PL9 — Halley e le comete

- Nucleo irregolare (~15×8×8 km), rotazione, getti.
- Attività in funzione di `r` (sublimazione), coma, coda di polvere curva (beta), coda ionica anti-solare, disconnessioni, fase.
- Niente coda a grande distanza; attivazione graduale.
- Modello di polvere con particelle o shader volumetrico.

#### PL10 — Sole

- Fotosfera: granulazione, macchie con umbra/penombra, faculae, plage; rotazione differenziale; ciclo 11 anni; flare/prominenze; corona con streamer; vento solare.
- Esposizione e bloom; niente disco bianco piatto.
- Opzionale: modello magnetico semplificato per le protuberanze.

### 5.3 Anelli, atmosfere, luce

#### RG1 — Ring optics

- LUT 1D dell'optical depth (es. 4096 campioni) caricata come texture; il fragment shader campiona invece di rifare fbm; shadow ray usa la LUT.
- Aggiungere multiple scattering e forward scattering; ring self-shadow; penombra; ring-shine.
- Ring particles: spessore realistico, size distribution, phase, shadow; LOD.
- Anelli di Urano/Nettuno/Giove: profili separati, archi, narrow rings.

#### RG2 — Atmosfere

- Modello Hillaire-style: Rayleigh, Mie, ozone, densità esponenziale, multiple scattering a 2–3 ordini, aerial perspective.
- Scala fisica per corpo (Earth 8 km, Venus 15–20 km, Titan 50 km, giganti 20–30 km).
- Ombre di anelli/lune; luce notturna; airglow per corpo.
- LOD: 8–16 step + blue noise; precomputed optical depth LUT; temporal reprojection.

#### RG3 — Illuminazione

- BRDF per classe: Lommel-Seeliger/Hapke per airless, Lambert/Minnaert per giganti, GGX per oceano, Hapke per regolite.
- Planetshine/ringshine; ombre; eclissi; luce zodiacale; stelle.
- Tone mapping AgX/PBR Neutral; exposure in EV; bloom selettivo; lens flare; color grading.

### 5.4 Fasce di asteroidi, Troiani e Kuiper

#### B1 — Architettura

Sostituire il singolo `W_BELT` con tre livelli:

1. **Resolved bodies** (apparent radius > 2.5 px): instanced ellipsoid/sphere, lit, shadowed, con albedo e fase; numero limitato (es. 200–500) e selezionato per dimensione apparente.
2. **Unresolved grains** (0.35–2.5 px): billboard con conservazione del flusso, fase, albedo, occlusion; niente floor.
3. **Dust background** (<0.35 px): pass di densità a schermo intero o billboard di volume, con brightness proporzionale alla colonna di materia e non al numero di istanze; opzionale `beltBoost` per spettacolo.

Ogni popolazione ha un proprio `densityMap`/distribuzione e LOD.

#### B2 — Distribuzione e densità

- Main belt: `a 2.1–3.3 AU`, e, i realistici; famiglie; Kirkwood; densità radiale; spessore verticale.
- Trojans: L4/L5 con librazione e inclinazioni; non un cluster compatto.
- Kuiper: cold classical, plutini, scattered; `a 30–76 AU`; inclinazioni; niente muro.
- Numero di istanze: ridurre a un budget che non saturi; usare `beltBoost` per l'aspetto.
- Size distribution: power law con cutoff; albedo per classe; rotazioni.
- Data-driven: generare da un file di distribuzioni, non hard-code.

#### B3 — Luminosità e fase

- Flusso `1/r²`; phase function per polvere (`HG`/`Lambert`); albedo; exposure.
- Le particelle non devono essere visibili quando il Sole è dietro e la camera è in ombra; occlusion.
- A distanza, la fascia deve essere **più debole**, non più brillante.
- Test quantitativi: integrale di luminanza vs distanza; nessun picco a 30 AU.

#### B4 — Occlusione e depth

- Depth test corretto; niente scrittura depth per la polvere; depth per i corpi risolti.
- Occlusione da pianeti, anelli, Sole.
- Niente "muro": se una popolazione è troppo densa in una regione, il pass di densità deve integrarla, non disegnare migliaia di splat.

#### B5 — Performance

- Culling per frustum e distanza; chunk di istanze; indirect draw; compute per aggiornare posizioni solo quando `simDays` cambia; LOD.
- Budget: < 2 ms per il pass belt a 1080p.

**File:** `shader-scene.js`, `belts.js`, `gpu-buffers.js`, `renderer.js`, `scene-uniforms.js`, `quality.js`, test.

### 5.5 Cielo, stelle, Via Lattea

#### S1 — Catalogo stelle

- Gaia DR3 bright subset (50k–200k) con RA/Dec, G magnitude, BP-RP; conversione a colore; magnitudine limite; estinzione.
- Oppure 5k stelle reali + 100k sintetiche calibrate sulla Via Lattea.
- PSF: core, alone, spikes solo per le più brillanti; niente twinkle (nello spazio non c'è).
- Test: conteggio per magnitudine, distribuzione galattica, colori.

#### S2 — Via Lattea

- Cubemap 2048, componenti: bulge, disco, alone, bracci, dust lanes, HII; densità stellare coerente.
- Allineamento galattico verificato con coordinate; LMC/SMC/M31/M42/M45 calcolati.
- Esposizione: la Via Lattea deve essere visibile ma non dominante; niente nuvole scure.
- Test: screenshot a FOV ampio, contrasto e orientamento.

#### S3 — Deep sky

- Coordinate reali per M31, M42, M45, LMC, SMC; magnitudine/estensione; niente posizioni hard-coded.
- Nebulose con colore e struttura; opzionale.

#### S4 — Exposure e sky brightness

- Le stelle devono sbiadire quando il Sole è nel campo/atmosfera; niente stelle brillanti sul lato diurno della Terra.
- Sky brightness in funzione dell'esposizione, non costante.

### 5.6 Navigazione, interazione, feeling

#### N1 — Camera modes

- **Free flight**: WASD + mouse, inerzia, collisioni.
- **Orbit**: drag per orbitare intorno al target, wheel dolly, right-drag pan, shift per roll; target lock.
- **Chase**: camera agganciata al corpo, con offset e look-at.
- **Cinematic**: orbita automatica, per menu/photo.
- Toggle con `F` (follow) e `Space` (orbit); definire keymap senza conflitti.
- Usare quaternioni per yaw/pitch/roll e slerp; il yaw/pitch attuale va bene ma manca roll e look-at smoothing.

#### N2 — Target e focus

- Separare `focus` (informazioni/UI) da `cameraTarget` (follow) e `lookTarget`.
- Click su un corpo/label/minimappa imposta il target; doppio click = travel; `G` = target lock; `F` = follow on/off.
- Auto-focus del corpo più vicino quando si vola liberamente; non trascinare la camera con un focus lontano.
- Reticle e distanza target.

#### N3 — Travel

- Durata in funzione della distanza (0,8–4 s), curva Hermite, orientamento slerp, look-ahead.
- Evitare corpi/anelli; arrivo con overshoot minimo; time-pause durante l'avvicinamento; "travel" annullabile con input.
- Effetti: warp streaks, FOV kick, audio whoosh, dissolvenza; niente tunnel attraverso i pianeti.
- Progress ring e testo "Traveling to Saturn · 42%".
- Test: nessun clipping; nessun atterraggio dentro un corpo; arrivo stabile.

#### N4 — Collisioni

- Ellipsoidi + atmosfere + anelli + lune; soft push; nessun passaggio attraverso.
- Altitudine minima dinamica in base a FOV/near plane; niente near clipping.
- Avviso "surface proximity"; atterraggio? (opzionale) e camera a bassa quota.
- Collisione con anelli: piano con spessore; non attraversare.

#### N5 — Zoom e FOV

- Wheel = dolly verso il punto sotto il cursore/target, non lungo il forward.
- Zoom esponenziale, smoothing, clamp; FOV telescopico 1–65°; `Z/X/C`.
- Mostrare FOV, distanza, angular size; "fit to object".
- Test: zoom su un corpo laterale non sposta la vista.

#### N6 — HUD, label, minimappa

- HUD: target, distanza, velocità, FOV, scala, tempo, accuratezza; FPS opzionale; grafico frame time.
- Label: contrasto, dimensione, collisioni, occlusione, click, hover, focus; niente etichette minuscole.
- Minimappa: zoom, pan, legenda, scala, etichette pianeti, camera cone, click; modalità schematica/true scale; niente power compression doppia non dichiarata.
- Picker: gruppi, ricerca fuzzy, recenti, preferiti, dati; eventi cronologici e descrizioni.
- Info card: dati completi per lune, fonti, unità, "approx".

#### N7 — Mobile e touch

- Un finger = orbit/look; two fingers = pinch zoom + pan; double tap = focus; long press = info.
- Touch pad direzionale + pulsante orbit/zoom; target lock; niente `aria-hidden`.
- Layout responsive: HUD, label, mappa, menu; safe area; landscape.
- Test su viewport 390×844 e tablet.

#### N8 — Accessibilità

- Canvas role/aria description; tastiera completa; focus visible; focus trap menu/popover; riduzione movimento; contrasto AA; testi 12–14 px; touch target ≥44 px; screen reader per target e travel.
- `prefers-reduced-motion`: niente orbita automatica/travel animato; snap.
- Suoni: volume, mute persistente, descrizione.

#### N9 — Onboarding e help

- Prima esperienza: tour guidato di 60–90 s (Sole → Terra → Saturno → orrery), con overlay e "skip".
- Pannello comandi sempre accessibile; tooltip; "cosa è reale" e "cosa è approssimato".
- Quality suggestion basata su device; test WebGPU; fallback.
- Salvataggio preferenze (lingua, qualità, audio, label, orbite, camera).

### 5.7 Tecniche di computer graphics

#### C1 — Anti-aliasing e temporal

- TAA con jitter Halton + reprojection (motion vectors da camera/body); ridurre MSAA a 2× o 0 sui preset bassi.
- FXAA/CAS fallback per GPU senza TAA; sharpening.
- Alpha-to-coverage per anelli/polvere; niente flicker.

#### C2 — Ombre e occlusione

- Shadow map per lune/planeti? Le ombre analitiche sono preferibili per ellissoidi; usare shadow map solo per terreno/eclissi.
- SSAO/HBAO per crateri/rilievi vicini; horizon-based per self-shadow.
- Contact shadows per anelli e lune.

#### C3 — Volumetrici

- Atmosfere raymarch con multiple scattering, ozone, aerial perspective; blue noise + temporal.
- Nuvole volumetriche (Earth/Venere/Titan) con shell; ombre; fase.
- Corona solare volumetrica; protuberanze; vento solare.
- Coma/code cometarie volumetriche.

#### C4 — Post-processing

- Color management lineare/sRGB; AgX/PBR Neutral; exposure in EV; auto-exposure con istogramma.
- Bloom selettivo, lens flare, starburst, ghost; chromatic aberration; vignette; grain; DOF; motion blur.
- Photo mode: EV, bloom, DOF, FOV, aspect ratio, filter, 4K/8K snapshot; niente HUD.
- Niente bloom sul disco planetario; niente wash-out.

#### C5 — Materiali e superfici

- BRDF per classe; normal/roughness/albedo maps; displacement per asteroidi; triplanar.
- Ocean BRDF; ice; regolite; clouds; city lights.
- Texture arrays/data pack; mip; aniso; compression.
- Evitare il "bump" approssimato attuale (`normalize(nObj - bClamped * 0.38)`) in favore di una normale tangente corretta.

#### C6 — LOD e streaming

- LOD continuo per corpi, anelli, belt, particelle; screen-space error.
- Streaming di texture/data pack; cache; fallback.
- `render bundles`/pipeline cache; niente ricompilazioni a runtime.

#### C7 — Precisione

- Camera-relative; double in JS; float32 in GPU; documentare i limiti a true scale.
- Reverse-Z o depth logaritmico se necessario; test a 1e6 R.
- `NEAR` dinamico in base alla distanza dalla superficie.

#### C8 — Compute

- Compute shader per: bake texture, culling, particle update, density map, bloom, histogram.
- Storage buffer e indirect draw; timestamp query; occlusion culling.

### 5.8 Performance

#### P1 — Budget

| Scenario | Target |
|---|---|
| 1080p high, M1/M2 | 60 fps, frame <16.6 ms |
| 1080p medium, integrated | 60 fps |
| 1080p low, mobile | 30–60 fps |
| 4K high, desktop | 30–60 fps |
| Boot | <3 s su desktop; <5 s mobile |
| Shader compile | <2 s |
| Memory | <512 MB desktop, <256 MB mobile |
| Draw calls | <30 |
| Belt pass | <2 ms |
| Atmosphere pass | <4 ms |
| Ring pass | <3 ms |
| Post | <3 ms |

#### P2 — Misurazione

- GPU timestamp queries per pass; HUD frame graph; `?perf=1`; report JSON.
- Benchmark automatico headless (pose matrix) e CI notturna.
- Profilare su: Mac M1/M2, Windows integrata, iPhone/Android, Chrome/Safari.
- Non fidarsi di rAF headless; usare timestamp GPU.

#### P3 — Risoluzione adattiva

- Scala a gradini (1.0, 0.85, 0.75, 0.65, 0.5) con isteresi; evitare `resizeRenderer(true)` continuo.
- Preallocare i target alla dimensione massima e usare viewport/scissor; oppure ricreare solo a cambio step.
- Separare risoluzione 3D e UI; UI sempre nativa.
- Test: nessuno stutter > 50 ms durante il cambio.

#### P4 — Culling e LOD

- Frustum culling per corpi, anelli, belt, particelle, stelle.
- Distance culling; chunk; indirect; occlusion.
- Non calcolare Kepler per particelle non visibili; aggiornare solo al cambio di `simDays`.
- Split ring particles in chunk per emisfero/regione; draw only near side.
- Star count dinamico in base a FOV/visibility.

#### P5 — Shader cost

- Ridurre octave e branch; specializzare pipeline per classe; precalcolare LUT (ring optical depth, atmosphere optical depth, noise 3D).
- Evitare `fwidth` in flusso non uniforme; già fatto in ring, estendere.
- Usare `textureSampleLevel` e mip; niente `fbm` ad alta frequenza se non risolvibile.
- Attenzione ai loop `craters` 27 celle × più scale; LOD.

#### P6 — Startup

- Bake sky in compute o 512 su low; progress reale; non delay artificiali.
- Compilazione pipeline in parallelo; cache su IndexedDB? (opzionale).
- Texture data pack lazy; ridurre il peso iniziale.

#### P7 — Quality presets

- Auto preset basato su adapter info/deviceMemory/DPR; non solo `navigator.deviceMemory`.
- Preset: Ultra/High/Medium/Low; feature flags per TAA, shadows, clouds, rings, belt, stars, bloom, data pack.
- Cambio qualità a runtime senza reload (o reload con avviso).
- Test matrix.

### 5.9 Spettacolo e coinvolgimento

#### X1 — Grand Tour

- Tour guidato: Sole → Mercurio → Venere → Terra/Luna → Marte → Giove → Saturno → Urano → Nettuno → Plutone → orrery; camera cinematografica, testi, tempo.
- Skip/next; salvataggio posizione; deep link.
- Musica procedurale sincronizzata; niente asset esterni.

#### X2 — Eventi

- Eclissi solare/lunare, transiti, opposizioni, congiunzioni, ring plane crossing, cometa.
- "Chase the eclipse": camera sulla linea di totalità; ombra sulla Terra; diamond ring.
- Countdown e timeline; eventi futuri/passati; descrizioni; fonti.
- Test: date/visual.

#### X3 — Photo mode

- EV, bloom, DOF, FOV, exposure, aspect, filter, resolution, HUD off, free camera, orbit.
- Snapshot PNG/JPEG/WebP; watermark opzionale; share link con posa/data.
- Galleria locale? no.

#### X4 — Audio

- Drone dinamico per corpo/velocità; whoosh travel; chime; eclissi; vento solare; radio probe.
- Volume, mute, persistenza; niente autoplay prima del gesto.
- Test: WebAudio error-free.

#### X5 — UI/UX

- Design system coerente; tipografia leggibile; pannelli; animazioni; badge "scala"; modalità photo.
- Command palette (`Ctrl/Cmd+K`) per cercare comandi/corpi.
- Pannello "dati" con fonti; tour.
- Micro-interazioni: hover, focus, transizioni; niente CLS.

#### X6 — Educazione

- Confronto dimensioni; scala; tempo luce; orbite; fasi; eclissi; stagioni.
- Tooltip "perché è strano"; dati.
- Localizzazione completa.

### 5.10 Strategia asset: **vincolo zero-texture**

#### D1 — Decisione

Il progetto deve restare **single-file e senza file di texture**. Il data pack con immagini reali (Blue Marble, Black Marble, MOLA, Cassini, Gaia) **non è una direzione accettata** in questa versione: tutte le superfici, le nubi, le luci notturne, le stelle e gli anelli devono restare generati da codice.

Conseguenze:

- niente `assets/` runtime, niente `fetch` di immagini, niente base64 di mappe;
- la qualità si ottiene con **modelli procedurali multi-scala**, non con texture reali;
- i limiti (coastline 1:110m, crateri procedurali, nubi sintetiche) restano dichiarati nel README;
- nessun data pack, nemmeno futuro: la modalità è **solo procedurale**, come richiesto.

#### D2 — Earth procedurale

- Aumentare la risoluzione del land mask e il dettaglio costiero (Natural Earth 1:50m/1:10m generato in `landmap.js`, non una texture runtime).
- Topografia/land cover/night lights restano procedurali, ma con cluster di città, biomi e nubi migliori.
- Aggiungere un modello di nubi multi-scala con shear e evoluzione temporale.

#### D3 — Luna/Marte/Mercurio procedurali

- Crateri a legge di potenza, bacini, ejecta e self-shadow; mari lunari e feature marziane (Valles Marineris, Olympus, Hellas) come campi procedurali guidati da coordinate reali.
- Niente MOLA/LOLA/MESSENGER come file: solo formule.

#### D4 — Giganti e lune

- Bande/storm/aurora procedurali; ring optics analitica; niente texture.
- LUT ring generata a runtime da una funzione JS/WGSL, non da un file.

#### D5 — Stelle

- Catalogo nominato + cielo sintetico procedurale; Via Lattea come cubemap generata.
- Un catalogo Gaia completo sarebbe un asset dati, quindi resta fuori dal vincolo.

#### D6 — Cometa/asteroidi

- Forme procedurali triassiali; niente shapefile.

#### D7 — Build

- Nessun `pack-data.mjs`.
- `tools/land.mjs` può rigenerare il land mask da GeoJSON (dato di build, non texture runtime).

---

## 6. Backlog dettagliato con criteri di accettazione

> Questa tabella è il "contratto" per l'agente Build. Ogni riga può diventare una issue.

### Milestone 0 — Hotfix credibilità (P0)

| ID | Task | File | Criterio |
|---|---|---|---|
| 0.1 | Rimuovere il muro Kuiper/belt | `shader-scene.js`, `belts.js` | `neptunenight` non mostra blocchi; test pixel |
| 0.2 | Flusso `1/r²` e LOD particelle | `ephemeris.js`, `shader-scene.js` | luminanza integra vs distanza; nessun picco |
| 0.3 | Tone mapping/color management | `shader-post.js`, `scene-uniforms.js` | Giove/Nettuno/Encelado non saturati; dettagli visibili |
| 0.4 | Pluto green airglow | `shader-bodies.js`, `data.js` | alone blu; test colore |
| 0.5 | Saturn white shard | `renderer.js`, `shader-bodies.js` | nessuna scheggia su 4 pose; debug |
| 0.6 | Baseline screenshot/perf | `tools/shoot.mjs`, CI | pose tutte; report fps |

### Milestone 1 — Dati e realismo (P1)

| ID | Task | Criterio |
|---|---|---|
| 1.1 | `scale.js` + modalità | angoli veri in true scale; badge |
| 1.2 | `axes` fisici | Saturno/Vesta/Halley corretti |
| 1.3 | VSOP87/ELP2000 | accuratezza vs Horizons |
| 1.4 | IAU rotations | W0/Wdot; GRS |
| 1.5 | Ombre lune/eclissi | eventi 2026/2027/2032 visibili |
| 1.6 | Earth procedurale high-detail | topografia/night lights/clouds senza texture file |
| 1.7 | Marte/Luna/Mercurio | feature procedurali guidate da coordinate reali |
| 1.8 | Giganti | GRS/GDS/bande |
| 1.9 | Anelli | self-shadow/LUT/particelle |
| 1.10 | Atmosfere | ozone/multiple scattering |
| 1.11 | Stelle/Via Lattea | Gaia/2048/deep sky |
| 1.12 | Asteroidi/comete | forme/attività |

### Milestone 2 — Navigazione (P1)

| ID | Task | Criterio |
|---|---|---|
| 2.1 | Camera orbit/free/chase | drag orbit; target lock |
| 2.2 | Focus vs follow | volo libero non trascinato |
| 2.3 | Travel cinematico | durata distanza; no clip; cancel |
| 2.4 | Collisioni | ellissoidi/atmosfere/anelli |
| 2.5 | Zoom al cursore | wheel target; smooth |
| 2.6 | HUD/label/minimap | leggibile; scala; click |
| 2.7 | Mobile | gesture; touch pad; responsive |
| 2.8 | Accessibilità | tastiera/ARIA/contrasto |
| 2.9 | Onboarding/tour | primo avvio; skip |

### Milestone 3 — Performance/CG (P1/P2)

| ID | Task | Criterio |
|---|---|---|
| 3.1 | TAA/FXAA | 1080p high 60fps; niente ghosting |
| 3.2 | GPU timing | report per pass |
| 3.3 | Adaptive ladder | no stutter |
| 3.4 | Culling/LOD | belt/ring/star |
| 3.5 | Shader specialization/LUT | compile <2s; frame budget |
| 3.6 | Memory/startup | budget |
| 3.7 | Quality presets | runtime/auto |

### Milestone 4 — Spettacolo (P2/P3)

| ID | Task | Criterio |
|---|---|---|
| 4.1 | Grand Tour | 90s; skip; audio |
| 4.2 | Event chase | eclissi/transiti |
| 4.3 | Photo mode | EV/DOF/4K |
| 4.4 | Audio dinamico | volume/feedback |
| 4.5 | UI polish | command palette; fonti |
| 4.6 | Educational | confronti; tooltip |

### Milestone 5 — Validazione

| ID | Task | Criterio |
|---|---|---|
| 5.1 | Test puri | tutti i moduli |
| 5.2 | Shader compile | CI/headless |
| 5.3 | Visual regression | golden screenshots |
| 5.4 | Perf matrix | desktop/mobile |
| 5.5 | Accuracy report | vs Horizons |
| 5.6 | Browser matrix | Chrome/Safari/Firefox |
| 5.7 | Accessibility audit | WCAG AA |
| 5.8 | Docs | README/AGENTS |

---

## 7. Fasi, ordine e dipendenze

### Fase 0 — Hotfix (subito, 2–4 giorni)

1. B0.1/B0.2 (belt wall, flux): sono la cosa più visibile.
2. B0.3 (tone/color) e B1.5 (Pluto green).
3. B1.3 (Saturn shard) e B1.6 (Enceladus whiteout) se rapidi.
4. Aggiungere screenshot baseline e test pixel/perf.
5. Aggiornare README con badge scala.

**Exit:** nessun muro; nessun alone verde; nessun disco bianco; build/test verdi.

### Fase 1 — Fondamenta realismo (2–4 settimane)

1. R1/R2 (scale, axes).
2. R3/R4 (effemeridi, rotazioni).
3. R5 (ombre/eclissi).
4. PL1–PL10 in ordine: Earth, Mars, Moon, giants, rings, small bodies, Sun, stars.
5. RG1–RG3.
6. B1–B5 (belt).
7. D2–D6: realismo procedurale, senza file di texture.

**Exit:** true-scale usabile; angoli corretti; eclissi visibili; primi piani con dettaglio; belt realistico; stelle/Via Lattea.

### Fase 2 — Navigazione e UX (1–2 settimane)

1. N1–N5 (camera, travel, collisioni, zoom).
2. N6–N7 (HUD, label, minimap, mobile).
3. N8–N9 (accessibilità, onboarding).

**Exit:** si può andare ovunque con 2–4 input; volo libero; target lock; mobile; nessun clipping.

### Fase 3 — Performance e CG (1–2 settimane)

1. P2 (misura), P3–P5 (adaptive, culling, shader).
2. C1–C8 (TAA, shadows, volumetrics, LUT, compute).
3. P7 quality presets.

**Exit:** 60 fps 1080p high; 4K 30+; boot <3s; nessuno stutter.

### Fase 4 — Spettacolo e contenuti (1–2 settimane)

1. X1–X6.
2. D5–D7 (stelle, shape, pack).
3. Contenuti extra: lune/pianeti nani, tour, eventi.

**Exit:** tour, photo mode, audio, eventi, UI polish.

### Fase 5 — Validazione (continua)

- Test, screenshot, performance, accuratezza, browser, accessibilità, docs.
- Rilascio; rollback al commit `0b9cd85` se necessario.

---

## 8. Verifica e test

### 8.1 Test puri da aggiungere

- Scala: angoli veri per Sole/Terra/Giove in true scale; fattori dichiarati in cinematic.
- Forme: axes; volume; ring inner/outer.
- Effemeridi: confronto con reference a 20 date; errore < tolleranza.
- Rotazioni: W a date note; GRS longitudine.
- Eclissi: separazione angolare e ombra; date eventi.
- Belt: distribuzione, densità, luminanza integrata vs distanza; niente picchi.
- Ring: optical depth, gap, LOD; particelle dentro regioni; spessore.
- Stars: conteggio/magnitudini/distribuzione; determinismo.
- UI: i18n keys; URL; clamp date; a11y snapshot.
- Ring LUT: dimensioni, valori finiti, gap preservati.

### 8.2 Test GPU/visual

- `tools/shoot.mjs` per tutte le 43 pose + close-up + debug pass.
- Golden screenshots con tolleranza (es. SSIM > 0.98) per pose stabili; attenzione a GPU diverse.
- Test "no console errors" e "shader compilation".
- Test belt: screenshot `neptunenight`; analisi pixel.
- Test eclissi: screenshot 2026-08-12, 2026-03-03, 2032-11-13.
- Test true scale: screenshot a 1 AU; misura disco solare.
- Test UI: menu/picker/eventi/info; viewport desktop/mobile; contrasto.

### 8.3 Test performance

- GPU timestamp per frame/pass; HUD graph; JSON report.
- Matrix: 1080p/1440p/4K; high/medium/low; desktop/mobile; close-up/orrery/belt.
- Soglie: frame p95, non solo media; boot; memoria; compile.
- CI: almeno una macchina con WebGPU; altrimenti smoke test e report locale.

### 8.4 Test di realtà

- Confronto con JPL Horizons per pianeti, Luna, Galileiani, Saturno.
- Confronto con immagini NASA/Cassini/Juno per colore/feature.
- Checklist visiva per corpo (sezione 5.2).
- Revisione indipendente (astronomia) per dati/etichette.

### 8.5 Test di usabilità

- 5 utenti: trovare Saturno, tornare alla Terra, guardare la Luna, capire la scala, uscire dal pointer lock.
- Metriche: tempo, errori, frustrazione; target: <10 s per un corpo.
- Mobile: 390×844, 844×390, tablet.

---

## 9. Rischi e decisioni aperte

| Rischio | Impatto | Mitigazione |
|---|---|---|
| File di texture / data pack | identità e richiesta esplicita | **vietati**: tutto procedurale, LUT generate a runtime |
| Shader troppo complessi | compile time, fps | LUT, specializzazione, LOD, profilo |
| Accuratezza vs spettacolo | aspettative | modalità/badge; "approx" chiaro |
| Troppo scope | ritardo | fasi; P0 prima; tagli P3 |
| Mobile GPU | crash/low fps | quality low; memory budget; test |
| WebGPU support | Safari/Firefox | feature detection; fallback WebGL? (opzionale) |
| Determinismo screenshot | CI fragile | seed fissi; tolleranza; GPU-independent checks |
| Licenze dati | legale | pubblico dominio/CC; crediti; checksum |
| Precisione true scale | jitter | camera-relative; double; test 1e6 R |
| Accessibilità | utenti esclusi | test; design |

**Decisioni da prendere con il proprietario del progetto:**

1. **Vincolo texture:** confermato **nessun file di texture**; tutte le mappe e le LUT devono essere generate da codice a runtime.
2. **Default scala:** cinematic (attuale) o true scale? Raccomandazione: cinematic di default + true scale one-click; oppure true scale di default per la modalità "Science".
3. **Data range:** 1800–2100 con VSOP/ELP; o 1800–2050 con JPL.
4. **Contenuti extra:** quante lune/pianeti nani? 43 attuali vs 60+.
5. **Art direction:** fotorealismo (NASA) vs stile cinematico. Il piano assume "fotorealismo credibile".
6. **Piattaforme:** desktop first; mobile low; Safari 26+.
7. **Compatibilità URL/keymap:** mantenere i tasti attuali dove possibile; documentare i cambi.

---

## 10. Checklist di completezza rispetto alla richiesta

| Richiesta utente | Dove è trattata |
|---|---|
| Migliorare pianeti, look, asteroidi, stelle e altri corpi | 5.2, 5.3, 5.4, 5.5, PL1–PL10, RG1–RG3 |
| Migliorare navigazione, interaction, movimenti | 5.6, N1–N9 |
| Migliorare feeling utente | 5.6, 5.9, X1–X6 |
| Migliorare simulazione generale | 5.1, R1–R6, 4 |
| Migliorare grafica | 5.2, 5.3, 5.7, C1–C8 |
| Migliorare performance | 5.8, P1–P7 |
| Tecniche CG migliori | 5.7, C1–C8 |
| Rendere più spettacolare | 5.9, X1–X6 |
| Asteroidi troppo compatti e illuminati da lontano | 3.1 B0.1/B0.2, 5.4 |
| Close-to-reality Sistema Solare | 4, 5.1, R1–R6, 8.4 |
| Trovare altri problemi | 3.2, 3.3, 4, 5.6, 5.8, 5.9 |
| AGENTS.md | file separato `AGENTS.md` |

**Verifica di non aver dimenticato nulla:** il piano copre dati, scala, effemeridi, rotazioni, forme, superfici, atmosfere, anelli, belt, stelle, Sole, lune, comete, asteroidi, sonde, ombre, eclissi, tono/colore, camera, travel, collisioni, zoom, HUD, label, minimappa, picker, eventi, mobile, accessibilità, audio, photo mode, tour, performance, test, CI, documentazione, rischi e decisioni. Restano fuori solo feature non richieste (es. multiplayer, VR, fisica N-body interattiva, modelli 3D esterni completi).

---

## 11. Definition of Done

Il piano è completo quando:

1. **P0 chiusi:** nessun muro di particelle, nessun alone verde, nessun disco bianco, nessuna scheggia; screenshot di regressione.
2. **Scala:** true scale funzionante e verificata; badge di scala; README onesto.
3. **Effemeridi:** VSOP87/ELP2000 o equivalente; rotazioni IAU; eclissi/transiti visibili; accuratezza dichiarata.
4. **Look:** tutti i corpi hanno una scheda visiva di riferimento e superano la checklist; primi piani con dettaglio; niente superfici piatte.
5. **Belt:** realistico a tutte le distanze; LOD e flusso corretti; test quantitativi.
6. **Navigazione:** camera orbit/free/chase, target lock, travel, collisioni, zoom; mobile; accessibilità.
7. **Grafica:** TAA/AA, ombre, atmosfere, anelli, post; color management.
8. **Performance:** budget rispettati su desktop e mobile; report; nessuno stutter.
9. **Spettacolo:** tour, eventi, photo mode, audio; UI polished.
10. **Qualità:** test, CI, screenshot, documentazione, AGENTS.md, commit puliti.

---

## 12. Ordine consigliato dei primi 15 commit

1. `fix(belt): energy-conserving splats; remove 1.1px bright floor`
2. `fix(belt): physical 1/r² flux and phase; separate Kuiper pass`
3. `fix(post): linear color pipeline + EV-based exposure`
4. `fix(pluto): per-body airglow color`
5. `fix(saturn): remove limb shard; soften ring shadow`
6. `test(shots): cover all 43 bodies + close-ups + belt/night poses`
7. `feat(scale): scale modes and HUD badge`
8. `feat(data): physical axes and IAU rotation elements`
9. `feat(ephemeris): VSOP87/ELP2000 and orbit-path epoch`
10. `feat(shadows): moon casters and eclipse events`
11. `feat(nav): orbit camera, target lock, follow toggle`
12. `feat(nav): distance-aware travel and collision`
13. `feat(perf): GPU timings and adaptive ladder`
14. `feat(earth): real topography/night lights/clouds pack`
15. `feat(sky): Gaia stars and 2048 Milky Way`

---

## 13. Note finali per l'agente Build

- **Non riscrivere l'architettura.** I moduli sono piccoli e ben separati; aggiungi file, non monoliti.
- **Non mischiare dati fisici e parametri artistici.** Crea `physical` e `visual` separati; l'ART va dichiarata.
- **Prima misura, poi ottimizza.** Il piano performance è inutile senza timestamp GPU.
- **Prima la credibilità, poi lo spettacolo.** Un muro di asteroidi non si compensa con un lens flare.
- **Mantieni il rollback.** Commit piccoli; `0b9cd85` è la base.
- **Aggiorna AGENTS.md** quando cambi flussi, comandi o convenzioni.

---

## 14. Stato dell'implementazione (passata corrente)

Questa sezione è deliberatamente onesta: distingue ciò che è stato portato in codice, ciò che è stato migliorato parzialmente e ciò che richiede ancora lavoro. Non cancella il piano: lo rende eseguibile senza fingere che il lavoro sia finito.

### 14.1 Completato in codice

- **P0 belt:** rimosso il pavimento `max(cover², 0.42)`, flusso solare `1/r²`, floor di polvere solo per il main belt, Kuiper senza floor, fase e LOD conservativi. La parete rettangolare di `neptunenight` non è più riproducibile.
- **P0 Plutone:** airglow per-corpo; il terminatore non è più verde.
- **P0 colore/tono:** bloom threshold più alto e gain ridotto, saturazione, exposure `1/flusso`, planetary bloom meno invasivo.
- **Forma fisica:** `body.axes` triassiali per Marte, Giove, Saturno, Urano, Nettuno, Cerere, Haumea, Halley, Vesta, Pallas, Hygiea, Phobos, Deimos; `R` = bounding max; ring radius su raggio equatoriale.
- **Effemeridi planetarie:** VSOP87D troncato per gli otto pianeti maggiori, validato contro la stima JPL entro 0.30 AU sulle posizioni vettoriali; orbite campionate VSOP all'epoca corrente.
- **Rotazioni:** W0/Wdot IAU per Mercurio, Venere, Marte, Giove, Saturno, Urano, Nettuno, Plutone; Terra resta GMST; lune tidally locked.
- **Luna e lune principali:** teoria ELP2000-82B/Meeus troncata per la Luna; teoria Meeus ch. 44 per le quattro Galileiane e ch. 46 per le sette Saturniane tracciate (Mimas, Encelado, Teti, Dione, Rea, Titano, Giapeto), con conversione geometrica da coordinate sky-plane a offset eclittici parent-relative; le lune di Urano, Tritone e Caronte usano elementi medi con longitudine J2000. Test di riferimento JPL J2000: Galileiane entro ~9 400 km (0,5%), Saturniane entro ~9 800 km (0,3%), Urano/Caronte entro ~1 900 km, Tritone entro ~14 000 km.
- **Orbite:** polilinee campionate all'epoca corrente e refresh periodico (`refineOrbitEpoch`).
- **Ombre:** caster estesi a Luna/Galileani/asteroidi (`MAX_SHADOW_CASTERS=8`); raggio solare **vero** per penombra/umbra (`U.misc.z`), non il Sole display; floor di luce diffusa su ombre anelli/pianeta.
- **Eclissi:** visibilità del disco solare calcolata con l'overlap esatto di due cerchi (`sunVisibility`), quindi umbra/antumbra/penombra reali; la posa `eclipse26` centra l'asse Sole-Luna e `window.__eclipse()` espone geometria e visibilità. Il predittore `eclipse.js` (`window.__eclipsePredict`) calcola asse d'ombra, punto di massimo, coordinate geografiche, magnitudine, contatti e durata con geometria topocentrica WGS84; `window.__eclipsePath` genera la path table completa (linea centrale, limiti nord/sud, larghezza, punto di durata massima) validata su 2026/2027; è validato contro le circostanze NASA 2026 (durata 138 s) e 2027 (382,6 s) e ha corretto la serie delle distanze lunari (coseno, non seno).
- **Anelli:** LUT 1D dell'optical depth di Saturno generata a runtime (4096 campioni, nessun file texture) e usata dai raggi d'ombra; ring particle più piccoli/sottili (±0,12 km, max ~8 km), fase notturna corretta, self-shadow particellare dalla LUT, occlusione del globo e bordi antialias. La riflettanza e la trasmittanza dello slab usano una **LUT runtime di doubling/adding**; l'optical depth del piano anelli legge la LUT 1D runtime (4096 campioni) invece di rivalutare il tau procedurale per pixel. (32×64 campioni in τ×albedo, con conservazione dell'energia R+T≤1); il ring-on-ring usa una **LUT Monte Carlo 3D non-axisimmetrica 64×24×12×96** (raggio × azimuth × elevazione): fotoni backward dalla faccia inferiore (τ pieno, non metà), densità con spokes B-ring e braid F-ring, scattering isotropo, tutti gli ordini laterali e prima collisione stratificata per ridurre la varianza (pose `saturnequinox`).
- **TAA:** `?taa=1` abilita un resolve temporale con jitter Halton 16 campioni, reprojection depth-aware della camera (rotazione e traslazione), **motion vector pass** per il moto dei corpi (traslazione + rotazione per-pixel), le particelle di belt/Kuiper (posizione orbitale a `t` e `t−dt`) e le orbite lunari (velocità del pianeta madre), con clamp del vicinato. La storia viene invalidata su cambio FOV, resize, focus, teleport e salti di tempo >0,05 d; un normale passo di simulazione la conserva. TAA forza AA 4×.
- **Profilazione:** timestamp query WebGPU opzionali (`?perf=1`) con coppia scene-pass e **intero frame** (`__gpuHistory`, `__gpuTotalHistory`). `?native60` a 1600×900 misura **GPU p95 13,17 ms headless** e **10,75 ms non-headless** sull'intero frame; il target 16,7 ms è raggiunto. Il default high MSAA4 resta ~30 ms nativo; adaptive p50 2,4 ms.
- **Spettacolo:** Grand Tour guidato (`Y`, 11 tappe, annullabile con input) e exposure compensation `+/-` con HUD EV.
- **Scala:** badge HUD `CINEMATIC`/`1:1`, `?scale=true`, toggle V, orbite rigenerate, minimappa lineare in true scale, orrery true-scale con raggio 92 AU.
- **Navigazione:** right-drag orbit, `G` follow/free camera, travel con durata distanza-dipendente, zoom verso il centro del target, clearance atmosfere, HUD travel %.
- **Dettaglio close-up:** budget ottave adattivo, micro-albedo e normal perturbation per corpi solidi, micro-turbolenza gas, niente superfici piatte a 2.000 km.
- **Corpi:** Giove con contrasto/GRS più leggibile, Saturno con ring shadow floor, Urano con bande/polar hood, Nettuno con south belt + seconda dark oval, Encelado con albedo e tiger stripes più contrastati, Europa/Io/Titano con superfici migliorate.
- **Cielo:** Via Lattea più luminosa/strutturata, stelle meno spente.
- **UI/accessibilità:** label più leggibili e tab-focus, touch group senza `aria-hidden`, eventi cronologici, placeholder dinamico, scala visibile, hint RMB, exposure compensation `+/-` con HUD EV, label canvas dinamica, focus trap nel menu, tick audio UI, **skip link**, **live region** per mondo/velocità/scala, **aria-keyshortcuts**, focus restore dei popover, palette comandi `Ctrl/Cmd+K`, media query `prefers-contrast` e target touch ≥44 px. Il pulsante **Tour** e la Grand Tour annunciano ogni tappa nella live region; picker/eventi producono un tick audio dedicato.
- **Venere:** clamp del continuum del cloud deck; il piccolo punto nero procedurale che compariva a distanza è stato rimosso, e il dettaglio close-up non usa più il layer di bump universale (che creava rughe poco credibili).
- **Frame pacing:** AA 4× high / FXAA low, adaptive p95 **default** su high con cooldown e resize differito; budget di partenza 1600×900, floor di 36e4 pixel; niente ricreazione dei target HDR durante la scena.
- **Test:** 45 test verdi; copertura per assi, rotazioni IAU, VSOP87D, effemeridi lunari con reference JPL, distanza lunare 2027, predittore eclissi e path table 2026/2027, epoca orbite, LUT anelli, doubling/adding energy conservation, Monte Carlo non-axisimmetrico, convergenza, calibrazione radiometrica MC/doubling, ring-on-ring, auto-exposure da istogramma, selector tone mapping, dimensioni mip del cielo e Hi-Z, eclissi con asse Sole-Luna, accessibilità template, Galileiane, Saturniane, Urano/Nettuno/Caronte, lune irregolari JPL 2026/2050, state vector sonde JPL, displacement geometrico small-body e tutte le pose; build/check verdi; matrice di 58 pose headless senza errori; DOF/4K/8K/TAA/culling compute (belt, Kuiper, ring, Hi-Z)/istogramma/tone mapping/sky compute bake verificati headless.

### 14.2 Parziale / da rifinire

> Audit puntuale completo: [`AUDIT.md`](AUDIT.md). Ogni voce è classificata come fatta, vincolo, motivata o parziale con evidenza.

- **Earth reale:** topografia/land cover/night lights/clouds restano procedurali; il data pack Black Marble/Blue Marble è **escluso per vincolo** (niente file di texture).
- **Marte/Mercurio/Luna:** feature principali procedurali; mancano MOLA/LOLA/MESSENGER ad alta risoluzione.
- **Giganti:** GRS/GDS/bande migliorati ma non a livello di mappe Cassini/Juno.
- **Anelli:** LUT 1D runtime, LUT doubling/adding 2D per R/T, LUT Monte Carlo 3D non-axisimmetrica 64×24×12×96 per ring-on-ring con azimuth, spokes/F-braid e scattering multi-ordine, ring-shine, self-shadow particellare e occlusione del globo sono implementati. Il runtime usa 128 campioni per cella; la calibrazione radiometrica è stata corretta (ingresso dal fondo dello slab, fuga laterale/back-reflection non contate come trasmissione) e un test confronta la trasmissione MC con la soluzione doubling allo stesso τ; la varianza residua è ridotta dalla stratificazione del primo urto.
- **Effemeridi:** gli otto pianeti maggiori usano VSOP87D troncato (coefficienti in `vsop87-data.js`, nessun file texture) e le orbite dei pianeti sono campionate VSOP all'epoca corrente; Luna, Galileiane, sette Saturniane e le lune di Urano/Nettuno/Caronte hanno elementi/teorie dedicate e test di riferimento JPL J2000. Phoebe, Hyperion, Nereid e Proteus hanno elementi osculanti JPL Horizons al 2026 con periodo medio, fase riportata a J2000 e test JPL 2026 (sub-km) e drift 2050. Le cinque sonde usano state vector JPL al 2026-12-04: ISS/Hubble con propagazione kepleriana geocentrica (drift <2.000 km a +1 giorno), JWST ancorato al punto L2 con offset di alone nel frame rotante, Voyager 1/2 con propagazione lineare interstellare (errore <0,5 AU al 2050). Plutone/nani/asteroidi/Halley restano JPL.
- **Eclissi solari:** predittore Besselian-equivalent e path table completa (centrale, limiti, larghezza, durata massima) implementati e validati su 2026/2027: ~100 s sul massimo, <1° su lat/lon, pochi secondi sulla durata, larghezza entro il 30% NASA. La teoria lunare resta troncata a 40/30/30 termini, quindi non è un predittore al secondo per qualunque data.
- **Photo/C4:** Photo Mode salva uno snapshot **4K reale** (target temporaneo 3840×2160, poi ripristino) e **8K** con `?snap8k` (7680×4320); applica **motion blur** con la velocity texture, **DOF depth-based** con CoC risolto da un compute pass (`W_DEPTH_RESOLVE`, r32float), **filtri** (Mono/Caldo/Freddo con `U` in photo mode), **aberrazione cromatica**, **starburst/ghost** della lente e **auto-exposure da istogramma** opzionale (`?histogram=1`, compute `W_HISTOGRAM` + readback asincrono a bassa frequenza); HUD nascosto.
- **C5:** il bump usa il gradiente tangente corretto; i materiali ghiacciati (Europa, Encelado, Tritone, Caronte, lune uraniane) e la regolite hanno una **BRDF microfacettata GGX + Smith** con roughness per classe modulata dal rumore, al posto del lobo Blinn artistico; l'oceano terrestre conserva il glint dedicato. Albedo/normal/roughness restano procedurali, senza texture array o data pack (vincolo).
- **C6/C8:** belt, Kuiper e **particelle degli anelli** usano compute frustum culling con compaction atomica e **drawIndirect**, con occlusion culling dei boulder dietro il globo e **Hi-Z depth pyramid** half-res (compute min-depth, 4 livelli) campionata con la camera precedente; sono implementati il compute depth resolve del DOF, il **compute histogram** per l'auto-exposure e il **compute sky bake**: facce del cubemap scritte in storage texture rgba16float e mip chain box-filterata con dispatch per livello. L'occlusion culling è applicato a belt/Kuiper/ring con **reprojection della camera precedente** (`U.prevCam/prevFwd/prevRgt/prevUp`), quindi il ritardo di un frame non causa falsi scarti in movimento; i 49 corpi opachi restano pochi e non richiedono Hi-Z.
- **Residui C4/C5:** il tone mapping è selezionabile tra **ACES**, **AgX** e **Khronos PBR Neutral** (`?tone=`, tasto J), con gamma 2.2 finale. Gli asteroidi e le lune irregolari (kind 27/28/29/31/32) hanno un **displacement geometrico radiale** in close-up: la silhouette viene scavata da una shell procedurale, non solo dal bump; restano fuori texture array/data pack per il vincolo zero-texture.
- **Performance:** a risoluzione nativa close-up Saturno high dopo le ottimizzazioni: p50 16,9 ms, p95 ~30 ms. Con floor 36e4 la adaptive ladder default scende a ~834×470 interno e porta il p50 a **2,4 ms**; il p95 resta **~19 ms** perché il floor del harness headless (scena vuota) è già p50 16,6 ms / p95 19,0 ms. Sul percorso nativo 1600×900 high, dopo le ottimizzazioni, il p50 è **16,9 ms** contro un floor di 16,6 ms, con p95 ~30 ms dominato dagli spike del compositor headless, non dal costo di rendering; il p50 è a target (16,9 ms nativo, 2,4 ms adaptive), ma il p95 non è validabile in headless (floor 19,0 ms). MSAA 4× sul preset high, FXAA sul low. Sul preset high l'adattività è **default**: un controller su p95 GPU (non solo media) riduce prima la detail ladder (octave/passi/particelle) e poi il pixel budget, con target resize differito per evitare il lampo nero; `?noadaptive` disabilita, `?adaptive` forza, `?detail=` fissa il dettaglio. Misura dopo assestamento: adaptive p50 **2,4 ms** a 834×470, p95 ~19 ms (floor headless 19,0 ms); nativo 1600×900 high p50 **16,9 ms** (floor scena vuota 16,6 ms), p95 ~30 ms. Il target p95 16,7 ms non è verificabile in headless: anche una scena vuota ha p95 19,0 ms. Il preset **`?native60`** (FXAA 1× invece di MSAA4, dettaglio pieno, governor) misura **GPU p95 10,75 ms sull'intero frame a 1600×900** in Chrome non-headless e 13,17 ms headless, quindi il target nativo è raggiunto in un percorso reale. TAA disponibile con `?taa=1` (jitter Halton, reprojection depth-aware, motion vector di corpi, belt e orbite lunari); le orbite eliocentriche sono statiche e gestite dalla reprojection camera. GPU timestamp disponibile con `?perf=1` (query WebGPU, HUD/`__info`).
- **Vincolo texture:** nessun file di texture, nessun fetch di immagini, nessun data pack; Earth/Luna/Marte/giganti/stelle restano integralmente procedurali.
- **Audio feedback:** tick UI procedurali implementati; l'ambience resta sintetizzata via WebAudio.
- **Gaia/M31/M42/M45 reali:** non implementati; deep sky ancora procedurale (coerente con il vincolo zero texture).

### 14.3 Prossimi tagli consigliati

1. Effemeridi reali delle lune irregolari minori e dei veicoli storici.
2. Earth procedurale: nubi multistrato, luci notturne a cluster, topografia guidata da coordinate reali.
3. Tour screen reader dedicato e audio feedback per picker/eventi (i controlli base sono già accessibili).
4. Calibrazione radiometrica e riduzione ulteriore della varianza Monte Carlo per l'equinozio.

Il commit corrente è `a7c0670`; le modifiche successive vanno mantenute piccole e verificate con `npm test`, `npm run build`, `npm run check` e la matrice di screenshot.
