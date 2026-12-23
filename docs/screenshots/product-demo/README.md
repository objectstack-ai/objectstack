# HotCRM product overview film

One command records the overview film (about 70 seconds, 3840 x 2160, English) from a really running
HotCRM:

```bash
node docs/screenshots/product-demo/render-product-demo.mjs --hotcrm ../hotcrm --out /tmp/film
```

It writes `/tmp/film/hotcrm-overview-en.mp4`. The film is not committed.

## What the command does

1. Boots a copy of the HotCRM checkout on a new, throwaway database and runs its `demo-staff` script.
2. Signs in as the demo sales manager, walks the story, and photographs every screen at three times
   its size. The approval is clicked and confirmed for real.
3. Speaks the narration on this machine, with no account and no API key.
4. Draws the titles, synthesises the score and the interface sounds, and composes the film.

Every pixel of product UI is one of those screenshots. If a screen, button or label in the story is
missing, the run stops and names it. Nothing is drawn in its place.

## Prerequisites

- A HotCRM checkout with `pnpm install` done. Pass it with `--hotcrm`; the default is `../hotcrm`,
  next to this repository. The film shows the platform version that checkout installs.
- The preinstalled Chromium (`PLAYWRIGHT_BROWSERS_PATH`, default `/opt/pw-browsers`).
- `ffmpeg` with `libx264`, Python 3.12 or 3.13 with `venv`, and `npm`.
- Access to the npm and PyPI registries on the first run. Later runs use
  `~/.cache/objectstack-product-demo`.

`--keep` keeps the work directory (screens, voice, timeline) and prints where it is.

## Changing the film

| File | Holds |
|:---|:---|
| `storyboard.json` | the scenes: spoken lines, titles, on-screen labels, camera, lifts, clicks |
| `capture.mjs` | the walk through HotCRM, and what must be on each screen |
| `titles.mjs`, `timeline.mjs` | the title layers; scene lengths, which follow the spoken lines and the beat |
| `compose.py`, `soundtrack.py`, `narrate.py` | picture, score and sounds, voice |

To check single frames without encoding a film, run a recording once with `--keep`, then
`compose.py <work>/timeline.json <dir> --size 1920 --still 0,12.5`.

## What is downloaded, and under which licence

Nothing below is committed. The npm tarballs are pinned by version and sha512 in
`render-product-demo.mjs`, the Python packages by version in `requirements.txt`.

| Used for | Source | Licence |
|:---|:---|:---|
| Speech model: Kokoro-82M v1.0, quantized | npm `kokoro-q8-shards` | Apache-2.0 |
| Voice `af_heart`, from Kokoro-82M v1.0 | npm `@beatsheet/voice-kokoro` | Apache-2.0 (the voice files; the package around them is MIT) |
| Running the model | PyPI `kokoro-onnx` | MIT |
| Text to phonemes | PyPI `phonemizer` and `espeak-ng`, installed by `kokoro-onnx` | GPL-3.0, run as a tool and not distributed with this repository or the film |
| Title font: Inter | npm `@fontsource-variable/inter` | OFL-1.1 |
| Picture and sound files | PyPI `opencv-python-headless`, `numpy`, `soundfile` | Apache-2.0, BSD-3-Clause, BSD-3-Clause |

The score and the sounds are synthesised by `soundtrack.py`; no recording is used.

## Exit codes

| Code | Meaning |
|:---|:---|
| 2 | a prerequisite or option is missing |
| 3 | a download failed or is not the pinned one, or the title font did not load |
| 4 | HotCRM did not boot, or staffing or sign-in failed |
| 5 | the story does not match the app: a named screen, label or source fact is missing |
| 6 | speech, composition or the finished film is out of specification |
