# Controls and link parameters

## Controls

| Input | Action |
| :--- | :--- |
| `W` `A` `S` `D` | Fly forward / back / strafe |
| `E` / `Q` | Ascend / descend (roll in free view; `Space`/`Shift` always move up/down) |
| `Ctrl` or `Alt` | Fast flight. Prefer `Alt` on Windows and Linux, where `Ctrl`+`W` closes the tab |
| Mouse | Click the view to capture the mouse and look around, or drag with the left button |
| Right-drag | Orbit around the focused world; a flick keeps it turning |
| `Scroll` | Zoom toward the point under the cursor (`Ctrl`+`Scroll` and trackpad pinch zoom faster) |
| Touch | One finger orbits the focused world (looks around in free view), pinch zooms, two fingers look around |
| Touch fly pad | In free view on touch screens: forward / back / left / right and ascend / descend |
| `1` – `9`, `0` | Travel to Sun, Mercury … Neptune, Pluto (repeat key to cycle through moons) |
| `Tab` | Open searchable picker for all 66 worlds & spacecraft. `Shift`+`Tab` moves the focus to the names and buttons, and from there `Tab` goes on |
| `[` / `]` | Travel to previous / next world |
| `R` | Recenter camera on focused world |
| `G` | Free view: fly with no reference world, mouse turns about the camera's own axes |
| `B` | Jump inside Saturn's rings |
| `Y` | Start / stop the cinematic tour (`←`/`→` jump between chapters, `1`–`4` speed 0.5×/1×/2×/5×, `Esc`, a flight key or a command that moves the camera ends it; on a touch screen a swipe skips and a tap ends it) |
| Click label / minimap | Travel to clicked world |
| `\` | Toggle smooth cinematic orbit of focused world |
| `+` or `.` / `-` or `,` / `P` / `T` | Faster / slower, then reversed (up to 10 yr/s either way) / pause / jump to real-time Now |
| `Z` / `X` / `C` (`Alt`+`Scroll`) | Telescopic FOV zoom in / out / reset 50° (from 1° to 65°) |
| `O` / `L` / `N` / `I` | Toggle orbits / names / orrery minimap / scientific info |
| `F` / `K` / `U` / `J` / `V` | Photo Mode (hide HUD & show capture bar) / in photo mode save a 4K PNG (8K with `snap8k`) with the proportions of the window, elsewhere enter photo mode / cycle photo filter / cycle tone mapping / toggle 1:1 true scale |
| `Share` button | Copy a link that reproduces the view: world, camera position and direction, date, time rate, scale, FOV and toggles (the address bar also follows the view) |
| `Ctrl` / `Cmd` + `K` | Open the searchable command palette (world picker) |
| `H` / `M` | Toggle telemetry HUD / mute audio (also on the title screen) |
| `Esc` | Release the captured mouse; then, one at a time: end the tour, leave photo mode, close a panel or the info card, open or close the title screen |

In the picker and the events list, `↓`/`↑`, `Home` and `End` move through the entries; `Enter` in the
search field picks the first match.

## Link parameters

| Parameter | Effect |
| :--- | :--- |
| `#saturn`, `#titan`, `#voyager1` … | Open on that world (the `id` in `data.js`); changing it later flies there |
| `date=2027-08-02T10:07:00Z` | Start at that instant. A time without a zone is UTC and a date alone means 12:00 UTC; anything outside 1800-01-01 to 2100-01-01 is clamped |
| `q=high`, `medium`, `low` | Detail preset. Wins over the choice saved from the start screen |
| `scale=true` | Real 1:1 distances (`scale=1` also works) |
| `tone=aces`, `agx`, `pbr` | Tone mapping (`neutral` is the same as `pbr`) |
| `msaa`, `msaa4` or `msaa=4` | 4× MSAA instead of FXAA (not on the Low preset) |
| `taa`, `ssao`, `dof` | Temporal supersampling (forces 4× MSAA), ambient occlusion, depth of field |
| `native60`, `noadaptive` | Fixed native resolution / no automatic quality changes |
| `snap8k` | 8K stills in photo mode |
| `perf` | GPU timings in the telemetry (`H`), where the adapter offers timestamp queries |

The address bar follows the view, and `Share` copies it. The page writes these parameters itself:

| Parameter | Effect |
| :--- | :--- |
| `cam=x,y,z` | Camera position relative to the world in the `#`, in units of its radius |
| `look=yaw,pitch` | Direction of view, in radians |
| `roll=deg` | Roll of the camera in degrees (free view; elsewhere only whether the view is upside down) |
| `fov=deg` | Field of view, 1 to 65 degrees (50 when absent) |
| `speed=1h/s` | Time rate, as written on the speed button without spaces: `realtime`, `paused`, `-1yr/s` … |
| `orbits=0`, `names=0`, `map=0` | Orbit lines, names or minimap off |
| `info=1` | Scientific info card open |
| `follow=0` | Free view |

Developer switches, for tests and measurements:

| Parameter | Effect |
| :--- | :--- |
| `shot` | Headless screenshot mode for `tools/shoot.mjs`: fixed date 2026-01-04 12:00 UTC, no menu, no adaptive resolution; the `#`, `date` and view parameters are ignored |
| `dbg=nosky,nobody` … | Switch off passes to isolate a problem; the list is in [AGENTS.md](../AGENTS.md) |
| `adaptive` | Automatic resolution on the Medium and Low presets too |
| `render=1280x720` | Fixed internal resolution (320×200 to 7680×4320) |
| `detail=0.7` | Fixed shader detail, 0.5 to 1, instead of the automatic one |
| `histogram` | Auto-exposure from a compute histogram of the frame |
| `nofxaa` | No FXAA |
| `nobake`, `nofield` | No baked surface cubemaps / no baked noise fields |
| `nolighttime` | Geometric positions, without the light-time correction |

The switches shown without a value act as soon as they are present, whatever their value: `taa=0` and
`msaa=1` still turn those passes on.
