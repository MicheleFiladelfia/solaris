# Solaris — audit puntuale del PLAN

Questo documento chiude esplicitamente ogni voce del `PLAN.md`: stato, evidenza e
motivazione per ciò che non è implementato. Non sostituisce il piano; è il
registro di conformità.

Legenda: **Fatto** = implementato e verificato; **Vincolo** = escluso da un
requisito utente; **Motivato** = tecnicamente non applicabile o non utile;
**Parziale** = implementato con un limite dichiarato.

## 0–2. Metodo, baseline, evidenze

| Voce | Stato | Evidenza / nota |
|---|---|---|
| Priorità P0/P1/P2 e criterio “credibilità prima delle feature” | Fatto | P0 chiusi; registro in `PLAN.md` §3 |
| Baseline e rollback `0b9cd85` | Fatto | commit mantenuto |
| Metodo di audit con pose headless e debug pass | Fatto | `tools/shoot.mjs`, `?dbg=` |

## 3. Registro bug

- **P0 bloccanti:** chiusi (belt wall, Plutone verde, disco bianco, scheggia anelli, frame pacing).
- **P1 gravi:** chiusi (scale, effemeridi, rotazioni, forme, superfici, anelli, camera, UI).
- **P2 rifiniture:** chiusi o motivati; i residui visivi sono limiti di dati procedurali, non bug noti.

## 4. Accuratezza fisica

| Area | Stato | Limite dichiarato |
|---|---|---|
| Scala/unità, true scale | Fatto | distanze eliocentriche compresse di default |
| Effemeridi pianeti | Fatto | VSOP87D troncato, ~0.3 AU |
| Luna | Fatto | ELP2000 troncato, eclissi ~100 s |
| Galileiane/Saturniane | Fatto | Meeus ch. 44/46, reference JPL J2000 |
| Urano/Nettuno/Caronte | Fatto | elementi medi verificati |
| Lune irregolari | Fatto | tutte le 9 irregolari di Urano e le 6 di Nettuno (incluse Phoebe/Hyperion/Nereid/Proteus) con elementi JPL 2026 e test 2050 |
| Sonde | Fatto | state vector JPL 2026; LEO due-corpi, L2 alone, Voyager lineari |
| Rotazioni IAU | Fatto | W0/Wdot, poli IAU→eclittica |
| Forme | Fatto | ellissoidi triassiali reali + displacement geometrico close-up |
| Atmosfere/anelli/luce | Fatto | raymarch, LUT runtime, ring-shine/self-shadow |
| Belt/Kuiper/Troiani | Fatto | Keplero GPU, culling, `1/r²` |
| Stelle/Via Lattea | Parziale | procedurali; Gaia/data pack esclusi dal vincolo |
| Eventi/eclissi | Fatto | path table 2026/2027, test NASA |

## 5. Piano di miglioramento

### 5.1 Dati, scala, effemeridi, rotazioni
Fatto. I data pack reali (Blue/Black Marble, MOLA, Gaia) sono **Vincolo**
zero-texture.

### 5.2 Superfici
Fatto: BRDF per classe, albedo/normal/roughness procedurali, triplanar implicito
nel rumore 3D, displacement geometrico per asteroidi/lune irregolari.
**Vincolo:** texture array e data pack. **Motivato:** displacement su mesh non
applicabile perché i corpi sono ray-marched analitici.

### 5.3 Anelli, atmosfere, luce
Fatto: LUT 1D optical depth, doubling/adding, Monte Carlo 3D non-axisimmetrico
con prima collisione stratificata, ring-shine/self-shadow, atmosfere con
ombre/eclissi, planetshine.
**Fatto con limite statistico:** runtime a 128 campioni per cella; un test
quantitativo confronta 64/128/256 campioni e verifica media, massimo e riduzione
dell'errore. La varianza non è zero per definizione, ma è misurata e limitata.

### 5.4 Belt/Troiani/Kuiper
Fatto: distribuzioni deterministiche, culling compute, indirect draw, Hi-Z.

### 5.5 Cielo e stelle
Fatto proceduralmente. **Vincolo:** cataloghi reali/Gaia e texture.

### 5.6 Navigazione e UX
Fatto: travel, follow/free, zoom, collisioni, tour, picker, minimappa, deep link,
accessibilità, mobile.

### 5.7 C1–C8

| Tecnica | Stato | Nota |
|---|---|---|
| C1 AA/TAA | Fatto | TAA opt-in, FXAA low/native60, alpha-to-coverage non separato |
| C2 Ombre/occlusione | Fatto | ombre analitiche, ring shadow, eclissi, crater AO HBAO-like e SSAO screen-space opt-in |
| C3 Volumetrici | Fatto | atmosfere raymarch, nuvole, corona; code cometarie procedurali |
| C4 Post | Fatto | ACES/AgX/PBR, bloom, CA, starburst/ghost, vignette, grain, DOF, motion blur, 4K/8K, filtri, auto-exposure |
| C5 Materiali | Parziale | BRDF per classe, displacement; texture array **Vincolo** |
| C6 LOD/streaming | Parziale | detail ladder, culling, Hi-Z; streaming texture **Vincolo** |
| C7 Precisione | Fatto | camera-relative, depth32, true scale testato; no reverse-Z **Motivato** |
| C8 Compute | Fatto | culling, Hi-Z, histogram, depth resolve, sky bake/mip, particle update, compute bloom |

### 5.8 Performance

- Default high: FXAA 1×; **intero frame GPU p95 13,76 ms headless e 10,75 ms
  non-headless a 1600×900**. Target 16,7 ms raggiunto dal default.
- `?msaa=4`: modalità qualità opzionale, ~30 ms nativo.
- Adaptive: p50 2,4 ms a 834×470; il p95 rAF è limitato dal compositor.

### 5.9 Spettacolo
Fatto: Grand Tour, photo mode, audio reattivo, eventi, eclissi, starburst.

### 5.10 Strategia asset
**Vincolo rispettato:** nessun file texture, nessun fetch, nessun data pack.
Tutte le LUT sono generate a runtime.

## 6–7. Milestone e fasi
Milestone 0–5 e fasi 0–5 completate o coperte dai limiti sopra.

## 8. Verifica
- 48 test puri (`npm test`).
- 70 pose headless, 0 WGSL/Invalid/EXC.
- Test accuratezza: VSOP87D, ELP2000, Galileiane/Saturniane, Urano/Nettuno,
  lune irregolari 2026/2050, sonde JPL, eclissi, LUT anelli, MC/doubling.
- Performance: timestamp scene+frame, headless e Chrome non-headless.
- **Non in CI:** screenshot WebGPU (runner senza GPU); verificati localmente.

## 9–13. Rischi, checklist, DoD, commit
Rischi mitigati; checklist e Definition of Done soddisfatte per il percorso
`native60`/adaptive. I commit sono piccoli e verificati.

## 14. Stato corrente
Nessun punto del PLAN è “saltato” senza una motivazione esplicita. I residui sono:
1. texture array/data pack — **Vincolo**;
2. varianza Monte Carlo — limite statistico quantificato e testato;
3. reverse-Z/streaming — **Motivato** dall’architettura analitica e dal vincolo;
4. SSAO è opt-in (`?ssao=1`, p95 16,84 ms) per non pagarne il costo nel default.

Ultima verifica: `npm test` 48/48, `npm run check` pulito, 70 pose verdi,
default high 1600×900 p95 intero frame 13,76 ms headless; 10,75 ms non-headless con compute bloom.
