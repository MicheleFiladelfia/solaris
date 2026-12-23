# Controls and link parameters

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
| `Tab` | Open searchable picker for all 66 worlds & spacecraft. `Shift`+`Tab` moves the focus to the names and buttons, and from there `Tab` goes on |
| `[` / `]` | Travel to previous / next world |
| `R` | Recenter camera on focused world |
| `G` | Free view: fly with no reference world, mouse turns about the camera's own axes |
| `B` | Jump inside Saturn's rings |
| `Y` | Start / stop the cinematic tour (`←`/`→` jump between chapters, `1`–`4` speed 0.5×/1×/2×/5×, `Esc`, a flight key or a command that moves the camera ends it) |
| Click label / minimap | Travel to clicked world |
| `\` | Toggle smooth cinematic orbit of focused world |
| `+` / `-` / `,` / `.` / `P` / `T` | Speed up / slow & reverse (up to 10 yr/s) / pause / jump to real-time Now |
| `Z` / `X` / `C` (`Alt+Scroll`) | Telescopic FOV zoom in / out / reset 50° |
| `O` / `L` / `N` / `I` | Toggle orbits / names / orrery minimap / scientific info |
| `F` / `K` / `U` / `J` / `V` | Photo Mode (hide HUD & show capture bar; `K` saves a 4K/8K PNG with the proportions of the window) / cycle photo filter / cycle tone mapping / toggle 1:1 true scale |
| `Share` button | Copy a link that reproduces the view: world, camera position and direction, date, time rate, scale, FOV and toggles (the address bar also follows the view) |
| `Ctrl` / `Cmd` + `K` | Open the searchable command palette (world picker) |
| `H` / `M` / `Esc` | Toggle telemetry HUD / mute audio / 1st `Esc` unlocks cursor for HUD menus, 2nd `Esc` opens or resumes Title Screen |

## Link parameters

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

The address bar follows the view, and `Share` copies it. Developer switches are listed in [AGENTS.md](../AGENTS.md).
