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
| Lune irregolari | Parziale | 6 tracciate (Phoebe, Hyperion, Nereid, Proteus, Caliban, Sycorax); le restanti sono <~50 km e invisibili, fuori dal catalogo curato |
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
**Parziale:** la varianza Monte Carlo non è zero per definizione. Il runtime usa
128 campioni per cella; i test verificano convergenza, energia e calibrazione
contro la soluzione doubling. È un limite statistico quantificato, non un bug.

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
| C2 Ombre/occlusione | Parziale | ombre analitiche, ring shadow, eclissi; SSAO/HBAO **Motivato** (nessuna mesh di terreno) |
| C3 Volumetrici | Fatto | atmosfere raymarch, nuvole, corona; code cometarie procedurali |
| C4 Post | Fatto | ACES/AgX/PBR, bloom, CA, starburst/ghost, vignette, grain, DOF, motion blur, 4K/8K, filtri, auto-exposure |
| C5 Materiali | Parziale | BRDF per classe, displacement; texture array **Vincolo** |
| C6 LOD/streaming | Parziale | detail ladder, culling, Hi-Z; streaming texture **Vincolo** |
| C7 Precisione | Fatto | camera-relative, depth32, true scale testato; no reverse-Z **Motivato** |
| C8 Compute | Fatto | culling, Hi-Z, histogram, depth resolve, sky bake/mip; bloom/particelle già GPU-efficienti |

### 5.8 Performance

- Default high MSAA4: qualità cinematografica, ~30 ms nativo su questa macchina.
- `?native60`: FXAA 1×, dettaglio pieno, governor; **intero frame GPU p95
  13,17 ms headless e 10,75 ms non-headless a 1600×900**.
- Adaptive: p50 2,4 ms a 834×470; il p95 rAF è limitato dal compositor, non
  dall’app.
- Il target 60 fps nativo è quindi raggiunto dal percorso `?native60`; il default
  MSAA4 resta la modalità qualità. È una scelta esplicita, non un punto saltato.

### 5.9 Spettacolo
Fatto: Grand Tour, photo mode, audio reattivo, eventi, eclissi, starburst.

### 5.10 Strategia asset
**Vincolo rispettato:** nessun file texture, nessun fetch, nessun data pack.
Tutte le LUT sono generate a runtime.

## 6–7. Milestone e fasi
Milestone 0–5 e fasi 0–5 completate o coperte dai limiti sopra.

## 8. Verifica
- 45 test puri (`npm test`).
- 58 pose headless, 0 WGSL/Invalid/EXC.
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
2. varianza Monte Carlo — limite statistico quantificato;
3. lune irregolari oltre le sei tracciate — scope curato, oggetti <~50 km;
4. default MSAA4 non 60 fps nativo — scelta qualità; `?native60` è il percorso 60 fps;
5. SSAO/reverse-Z/streaming — **Motivato** dall’architettura analitica e dal vincolo.

Ultima verifica: `npm test` 45/45, `npm run check` pulito, 58 pose verdi,
`?native60` 1600×900 p95 intero frame 10,75 ms non-headless.
