# Product overview films

One command records a film (3840 x 2160, English) from the really running product. There are three:

```bash
# HotCRM, about 70 seconds, to /tmp/film/hotcrm-overview-en.mp4
node docs/screenshots/product-demo/render-product-demo.mjs --hotcrm ../hotcrm --out /tmp/film

# ObjectStack itself, about 80 seconds, to /tmp/film/platform-overview-en.mp4
node docs/screenshots/product-demo/render-product-demo.mjs --film platform --out /tmp/film

# HotERP, about 75 seconds, to /tmp/film/hoterp-overview-en.mp4
node docs/screenshots/product-demo/render-product-demo.mjs --film hoterp --hoterp ../hoterp --out /tmp/film
```

The films are not committed. `upload.mjs` keeps them in private storage instead, by product and film:
`upload.mjs film hotcrm/hotcrm-overview <film.mp4>` prints a link that plays one, `upload.mjs dir` keeps what a film
was made from, and `upload.mjs get` brings that back.
On a machine without the storage keys, GitHub signs the uploads (`storage-relay.mjs`); that needs the `gh` command and
write access to this repository.
`web-copy.mjs <film.mp4> <copy.mp4>` makes the 1080p copy that a website serves.

## What the command does

1. Boots the app on a new, throwaway database: a copy of the HotCRM checkout with its `demo-staff`
   script, a copy of the HotERP checkout with its demo company, or the showcase app of this repository.
2. Signs in as a demo person, walks the story, and photographs every screen at three times its size.
   Approvals are clicked and confirmed for real. The platform film also sends an MCP call twice, with an
   admin's key and with a read-only key, and stops if the second one is not refused. The HotERP film takes
   one order from the customer to the payment, each step signed in as the person whose work it is; the
   steps that no scene shows go over the REST API. A number that differs from the narration stops the run.
3. Speaks the narration on this machine, with no account and no API key.
4. Draws the titles, synthesises the score and the interface sounds, and composes the film.

Every pixel of product UI is one of those screenshots. If a screen, button or label in the story is
missing, the run stops and names it. Nothing is drawn in its place. Source code, terminal output and the
MCP calls are drawn as cards, from the file, this run's output and the bytes that were sent and received.

## Prerequisites

- For the platform film, this workspace built: `pnpm install`, `pnpm build`, `pnpm console:build`.
- For the HotCRM film, a HotCRM checkout with `pnpm install` done. Pass it with `--hotcrm`; the default is `../hotcrm`,
  next to this repository. The film shows the platform version that checkout installs.
- For the HotERP film, a HotERP checkout with `pnpm install` done. Pass it with `--hoterp`; the default is `../hoterp`.
- The preinstalled Chromium (`PLAYWRIGHT_BROWSERS_PATH`, default `/opt/pw-browsers`).
- `ffmpeg` with `libx264`, Python 3.12 or 3.13 with `venv`, and `npm`.
- Access to the npm and PyPI registries on the first run. Later runs use
  `~/.cache/objectstack-product-demo`.

`--keep` keeps the work directory (screens, voice, timeline) and prints where it is.

## Changing the film

| File | Holds |
|:---|:---|
| `storyboard.json`, `platform.json`, `hoterp.json` | the scenes of each film: spoken lines, titles, on-screen labels, camera, lifts, clicks |
| `capture.mjs`, `capture-platform.mjs`, `capture-hoterp.mjs` | the walk through each app, and what must be on each screen |
| `screens.mjs`, `cards.mjs` | photographing a screen; drawing code, terminal and request cards |
| `titles.mjs`, `timeline.mjs` | the title layers; scene lengths, which follow the spoken lines and the beat |
| `compose.py`, `soundtrack.py`, `narrate.py` | picture, score and sounds, voice |

A moment in a scene is a share of its length (`0.4`) or a spoken word: `"@board"` is when the voice says
"board", `"@board-0.3"` is 0.3 s earlier, and a final `!` moves it to the nearest half beat.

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
| Code and terminal font: IBM Plex Mono | npm `@fontsource/ibm-plex-mono` | OFL-1.1 |
| Picture and sound files | PyPI `opencv-python-headless`, `numpy`, `soundfile` | Apache-2.0, BSD-3-Clause, BSD-3-Clause |

The score and the sounds are synthesised by `soundtrack.py`; no recording is used.

## Exit codes

| Code | Meaning |
|:---|:---|
| 2 | a prerequisite or option is missing |
| 3 | a download failed or is not the pinned one, or a font did not load |
| 4 | the app did not boot, or staffing or sign-in failed |
| 5 | the story does not match the app: a named screen, label or source fact is missing |
| 6 | speech, composition or the finished film is out of specification |
