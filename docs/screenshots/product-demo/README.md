# Product overview films

One command records a film (3840 x 2160) from the really running product. There are three in English, and a set of
eight shorts in Chinese and in English:

```bash
# HotCRM, about 70 seconds, to /tmp/film/hotcrm-overview-en.mp4
node docs/screenshots/product-demo/render-product-demo.mjs --hotcrm ../hotcrm --out /tmp/film

# ObjectStack itself, about 80 seconds, to /tmp/film/platform-overview-en.mp4
node docs/screenshots/product-demo/render-product-demo.mjs --film platform --out /tmp/film

# HotERP, about 75 seconds, to /tmp/film/hoterp-overview-en.mp4
node docs/screenshots/product-demo/render-product-demo.mjs --film hoterp --hoterp ../hoterp --out /tmp/film

# Eight Chinese shorts on HotCRM, 35 to 50 seconds each, to /tmp/film/short-<film>-zh.mp4
node docs/screenshots/product-demo/render-product-demo.mjs --film shorts --voice <recordings> --hotcrm ../hotcrm --out /tmp/film

# The same eight in English, to /tmp/film/short-<film>-en.mp4
node docs/screenshots/product-demo/render-product-demo.mjs --film shorts-en --voice <recordings> --hotcrm ../hotcrm --out /tmp/film
```

The shorts are `access` (who sees what), `dashboard` (the figures on the home page), `views` (one set of deals as a
board, a table and a calendar), `recycle-bin` (a deleted lead taken back), `excel-import` (a sheet of leads imported,
corrected and undone), `lead-form` (a public form becomes a lead), `discount` (a discount that needs approval) and
`add-field` (a field added in Studio). They share one boot and one walk; each language has its own
sample data, storyboard and on-screen labels (`shorts.json`, `shorts-en.json`). `excel-import` uploads
`trade-show-leads.xlsx` or `trade-show-leads-en.xlsx`, whose fourth line lacks its company on purpose.

The films are not committed.

The lessons of the Chinese course 从零搭一套采购管理 build an app from nothing, so they are recorded on a blank project
instead of HotCRM:

```bash
# A blank project, once: npx create-objectstack blank --template blank --locale zh-Hans, then install it
node docs/screenshots/product-demo/render-product-demo.mjs --film course --app ../blank --voice <recordings> --out /tmp/film
```

They are `build-tables`, `build-views`, `build-flow` and `build-approval`. Every lesson goes on from the database the
one before it left, so `--only <film>` still walks all of them and composes only that one. `course.json` holds the
scenes, the sample data and the people; `capture-course.mjs` does the walk. `--film course-en` films the same lessons
in English, on a blank project made with `--locale en`: `course.en.json` holds its scenes and data, and under `words`
the English for every Chinese word the walk looks for, so a label that changes in the product is corrected there. The
people and their passwords exist only in the throwaway database.

The lessons after those go on from the database that lesson 4 left:

```bash
node docs/screenshots/product-demo/render-product-demo.mjs --film course-later --app ../blank --db lesson-4.sqlite --voice <recordings> --out /tmp/film
```

They are `build-permissions`, `build-history`, `build-api` and `build-as-code`, in `course-later.json` and
`capture-course-later.mjs`. The run works on a copy of the file. `--film course-later-en` films them in English, from
`course-later.en.json`: `ui` there is what the console says, `labels` and `names` are what the app calls its things.

In the last lesson the real Claude Code signs in to the app and adds a field: `claude-code.mjs` runs it in a home of its
own, through the AI gateway, with the key in `AI_GATEWAY_API_KEY`. No key is filmed: the API keys of the app are read
from the server's answer, the terminal shows the name of a variable, and both keys are revoked at the end of their
lesson. The page of a key shows how it begins: the camera is on its button before that screen fades in.

## What the command does

1. Boots the app on a new, throwaway database: a copy of the HotCRM checkout with its `demo-staff`
   script, a copy of the HotERP checkout with its demo company, or the showcase app of this repository.
2. Signs in as a demo person, walks the story, and photographs every screen at three times its size.
   Approvals are clicked and confirmed for real. The platform film also sends an MCP call twice, with an
   admin's key and with a read-only key, and stops if the second one is not refused. The HotERP film takes
   one order from the customer to the payment, each step signed in as the person whose work it is; the
   steps that no scene shows go over the REST API. A number that differs from the narration stops the run.
3. Speaks the narration on this machine, with no account and no API key. The shorts take theirs from recordings
   instead: `<recordings>/<film>-<line>.wav`, one per scene, counted from 0. The lines are `say` in the storyboard,
   and `narrate-qwen.py` speaks them (see below).
4. Draws the titles, synthesises the score and the interface sounds, and composes the film.

Every pixel of product UI is one of those screenshots. If a screen, button or label in the story is
missing, the run stops and names it. Nothing is drawn in its place. Source code, terminal output and the
MCP calls are drawn as cards, from the file, this run's output and the bytes that were sent and received.

## Prerequisites

- For the platform film, this workspace built: `pnpm install`, `pnpm build`, `pnpm console:build`.
- For the HotCRM film, a HotCRM checkout with `pnpm install` done. Pass it with `--hotcrm`; the default is `../hotcrm`,
  next to this repository. The film shows the platform version that checkout installs.
- For the Chinese shorts, Noto Sans CJK on this machine (`fonts-noto-cjk`): the screens are drawn with it.
- For the HotERP film, a HotERP checkout with `pnpm install` done. Pass it with `--hoterp`; the default is `../hoterp`.
- The preinstalled Chromium (`PLAYWRIGHT_BROWSERS_PATH`, default `/opt/pw-browsers`).
- `ffmpeg` with `libx264`, Python 3.12 or 3.13 with `venv`, and `npm`.
- Access to the npm and PyPI registries on the first run. Later runs use
  `~/.cache/objectstack-product-demo`.

`--keep` keeps the work directory (screens, voice, timeline) and prints where it is.

## Changing the film

| File | Holds |
|:---|:---|
| `storyboard.json`, `platform.json`, `hoterp.json`, `shorts.json`, `shorts-en.json` | the scenes of each film: spoken lines, titles, on-screen labels, camera, lifts, clicks |
| `capture.mjs`, `capture-platform.mjs`, `capture-hoterp.mjs`, `capture-shorts.mjs` | the walk through each app, and what must be on each screen |
| `screens.mjs`, `cards.mjs` | photographing a screen; drawing code, terminal and request cards |
| `titles.mjs`, `timeline.mjs` | the title layers; scene lengths, which follow the spoken lines and the beat |
| `compose.py`, `soundtrack.py`, `narrate.py`, `narrate-qwen.py` | picture, score and sounds, voice |

A moment in a scene is a share of its length (`0.4`) or a spoken word: `"@board"` is when the voice says
"board", `"@board-0.3"` is 0.3 s earlier, and a final `!` moves it to the nearest half beat.

To check single frames without encoding a film, run a recording once with `--keep`, then
`compose.py <work>/<film>/timeline.json <dir> --size 1920 --still 0,12.5`.

## The voice of the shorts

`narrate-qwen.py` speaks the lines of the shorts with Qwen3-TTS, on a CPU, in about ten minutes and 5 GB of memory. The
recorder does not call it: it needs Python 3.12, its own packages, a 4.5 GB model and access to huggingface.co.

```bash
cd docs/screenshots/product-demo
uv venv --python 3.12 /tmp/tts
VIRTUAL_ENV=/tmp/tts uv pip install -r requirements-qwen.txt --extra-index-url https://download.pytorch.org/whl/cpu
/tmp/tts/bin/hf download Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice --revision 0c0e3051f131929182e2c023b9537f8b1c68adfe --local-dir /tmp/qwen
/tmp/tts/bin/python -I narrate-qwen.py shorts.json /tmp/voice --model /tmp/qwen
/tmp/tts/bin/python -I narrate-qwen.py shorts-en.json /tmp/voice-en --model /tmp/qwen --lang en
```

Listen to every line, and take one that is unclear, or off in pitch from its neighbours, again with
`--only <film>-<line> --seed <n>`. The recorded Chinese films use seed 7, but seed 8 for `access-2`, `lead-form-0`,
`lead-form-4`, `discount-0`, `add-field-1` and `add-field-2`, and seed 10 for the line every film closes on
(`access-4`, `lead-form-5`, `discount-5` and `add-field-4`).

## What is downloaded, and under which licence

Nothing below is committed. The npm tarballs are pinned by version and sha512 in
`render-product-demo.mjs`, the Python packages by version in `requirements.txt`.

| Used for | Source | Licence |
|:---|:---|:---|
| Speech model: Kokoro-82M v1.0, quantized | npm `kokoro-q8-shards` | Apache-2.0 |
| Voice `af_heart`, from Kokoro-82M v1.0 | npm `@beatsheet/voice-kokoro` | Apache-2.0 (the voice files; the package around them is MIT) |
| Running the model | PyPI `kokoro-onnx` | MIT |
| Text to phonemes | PyPI `phonemizer` and `espeak-ng`, installed by `kokoro-onnx` | GPL-3.0, run as a tool and not distributed with this repository or the film |
| Voice of the shorts: Qwen3-TTS-12Hz-1.7B-CustomVoice | huggingface.co `Qwen` | Apache-2.0 |
| Title font: Inter | npm `@fontsource-variable/inter` | OFL-1.1 |
| Title font for Chinese: Noto Sans SC | npm `@fontsource-variable/noto-sans-sc` | OFL-1.1 |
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
