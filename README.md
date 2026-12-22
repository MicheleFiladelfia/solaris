# Solaris

[![License: MIT](https://img.shields.io/badge/License-MIT-9b948a?style=flat-square&labelColor=08090c)](LICENSE)
![WebGPU](https://img.shields.io/badge/WebGPU-required-ffb765?style=flat-square&labelColor=08090c)
![Runtime dependencies: none](https://img.shields.io/badge/Runtime_dependencies-none-6ee7ff?style=flat-square&labelColor=08090c)

A real-time solar system in a single HTML file. The planets move by published orbital theory, and
everything you see and hear is computed in your browser: no image textures, no 3D models, no audio
files, no network requests.

![Saturn from above, its shadow falling across the rings](assets/saturn.jpg)

| | | |
| :---: | :---: | :---: |
| ![Earth: Africa and Arabia under broken cloud](assets/earth.jpg) | ![Jupiter with the Great Red Spot and a moon in transit](assets/jupiter.jpg) | ![Io in front of Jupiter](assets/io.jpg) |
| Earth | Jupiter | Io and Jupiter |
| ![The Sun with spots, prominences and corona](assets/sun.jpg) | ![Pluto and Charon](assets/pluto.jpg) | ![Saturn backlit by the Sun](assets/saturn-backlit.jpg) |
| The Sun | Pluto and Charon | Saturn against the Sun |

## What you can do

- **Take the tour.** Three and a quarter minutes from the Sun to Pluto and back, with a synthesized
  score, including the total solar eclipse of 20 March 2034 seen from the ground in Chad.
- **Fly anywhere.** 66 worlds and spacecraft: the Sun, planets, dwarf planets, 38 moons, asteroids,
  comets, three interstellar visitors, and five probes.
- **Travel in time**, from 1800 to 2100, forwards or backwards. Voyager flybys, transits, eclipses,
  great comets and Apollo 8's Earthrise are one click away under *Events*.
- **See real distances.** By default the space between planets is compressed so you can get around;
  press `V` for true 1:1 scale.
- **Take pictures.** Photo mode saves 4K stills.

![The inner solar system with its orbits and the asteroid belt](assets/orrery.jpg)

## Run it

Open [index.html](index.html) in a browser with WebGPU: Chrome or Edge 113+, Safari 26+, or a Firefox
build that has WebGPU enabled. If your browser refuses to run it from disk, serve the folder and open
`http://localhost:8080/`:

```sh
python3 -m http.server 8080
```

WebGPU only works on secure pages, so a hosted copy must use HTTPS. A dedicated or recent integrated
GPU is recommended; choose *Medium* or *Low* detail on the start screen if it stutters.

## Controls

| Input | Action |
| :--- | :--- |
| `W` `A` `S` `D` | Fly forward / back / strafe |
| `E` / `Q` | Ascend / descend (roll in free view; `Space`/`Shift` always move up/down) |
| `Ctrl` or `Alt` | Fast flight. Prefer `Alt` on Windows and Linux, where `Ctrl`+`W` closes the tab |
| Mouse / Touch drag | Look around (click canvas on desktop for pointer lock, or drag) |
| Right-drag | Orbit around the focused world |
| Touch fly pad | On coarse pointers: forward/back/left/right and ascend/descend |
| `Scroll` / Two-finger pinch | Dolly toward / away from the focused world |
| `1` – `9`, `0` | Travel to Sun, Mercury … Neptune, Pluto (repeat key to cycle through moons) |
| `Tab` | Open searchable picker for all 66 worlds & spacecraft |
| `[` / `]` | Travel to previous / next world |
| `R` | Recenter camera on focused world |
| `G` | Free view: fly with no reference world, mouse turns about the camera's own axes |
| `B` | Jump inside Saturn's rings |
| `Y` | Start / stop the cinematic tour (`←`/`→` jump between chapters, `1`–`4` speed 0.5×/1×/2×/5×, `Esc` or input ends it) |
| Click label / minimap | Travel to clicked world |
| `\` | Toggle smooth cinematic orbit of focused world |
| `+` / `-` / `,` / `.` / `P` / `T` | Speed up / slow & reverse (up to 10 yr/s) / pause / jump to real-time Now |
| `Z` / `X` / `C` (`Alt+Scroll`) | Telescopic FOV zoom in / out / reset 50° |
| `O` / `L` / `N` / `I` | Toggle orbits / names / orrery minimap / scientific info |
| `F` / `K` / `U` / `J` / `V` | Photo Mode (hide HUD & show capture bar; `K` saves 4K/8K PNG inside Photo Mode) / cycle photo filter / cycle tone mapping / toggle 1:1 true scale |
| `Share` button | Copy a link that reproduces the view: world, camera position and direction, date, time rate, scale, FOV and toggles (the address bar also follows the view) |
| `Ctrl` / `Cmd` + `K` | Open the searchable command palette (world picker) |
| `H` / `M` / `Esc` | Toggle telemetry HUD / mute audio / 1st `Esc` unlocks cursor for HUD menus, 2nd `Esc` opens or resumes Title Screen |

### Link parameters

| Parameter | Effect |
| :--- | :--- |
| `#saturn`, `#titan`, `#voyager1` … | Open on that world |
| `date=2027-08-02T10:07:00Z` | Start at that instant (1800–2100) |
| `q=high`, `medium`, `low` | Detail preset |
| `scale=true` | Real 1:1 distances |
| `tone=aces`, `agx`, `pbr` | Tone mapping |
| `msaa=4`, `taa=1`, `ssao=1`, `dof=1` | Optional quality passes |
| `native60`, `noadaptive` | Fixed native resolution / no automatic quality changes |
| `snap8k` | 8K stills in photo mode |
| `perf=1` | GPU timings in the telemetry (`H`) |

The address bar follows the view, and `Share` copies it. Developer switches are listed in [AGENTS.md](AGENTS.md).

## How accurate is it?

The eight planets follow truncated VSOP87D series and the Moon a truncated ELP2000 theory, good enough
for the predicted eclipses of 2026 and 2027 to land within a degree of NASA's figures. Major moons are
checked against JPL Horizons at J2000. Coastlines, stars and the edges of Saturn's rings come from
published data.

The rest is procedural or simplified. Surfaces, clouds and city lights are modelled, not photographed.
Spacecraft are markers on simplified tracks. Small irregular moons drift from their true positions away
from 2026. Do not use Solaris to plan an observation.

[docs/TECHNICAL.md](docs/TECHNICAL.md) has the models, sources, rendering techniques and known limits.

## Build from source

You need Node.js 22 or later. `index.html` is generated: edit the files in `source/`, never the page.

```sh
cd source
npm ci
npm test
npm run build     # writes ../index.html
npm run check     # fails if index.html does not match the sources
```

`npm run build:readable` produces an unminified page. `tools/shoot.mjs --help` explains the headless
screenshot tool. [AGENTS.md](AGENTS.md), [PLAN.md](PLAN.md) and [AUDIT.md](AUDIT.md) are the working
notes of the project, in Italian.

### Publish on GitHub Pages

Push to `main` and, in the repository's **Settings → Pages**, set **Source** to **GitHub Actions**. The
[workflow](.github/workflows/pages.yml) tests the project, checks the build, and publishes the page with
absolute addresses for link previews.

## License and credits

MIT, see [LICENSE](LICENSE). The VSOP87D tables and the theories for the moons of Jupiter and Saturn are
adapted from [astronomia](https://github.com/commenthol/astronomia) (MIT, Sonia Keys and commenthol).
Coastlines are from Natural Earth and stars from the Yale Bright Star Catalogue, both public domain.
Details in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
