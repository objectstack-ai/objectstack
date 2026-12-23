---
name: product-demo-video
description: >
  Record, re-record or change the product overview films: the HotCRM film and the ObjectStack platform film
  (4K, English, narrated). Use when asked to record a demo or product video, to re-record a film after a release
  or a UI change, or to change its words, scenes, camera, music or voice ("录产品演示视频", "重录视频",
  "改视频文案", "demo film"). NOT a customer-published skill — internal agent tooling (lives in .claude/, never in
  the published `skills/` dir).
metadata:
  # Hides this skill from `npx skills add objectstack-ai/objectstack` discovery; every SKILL.md outside `skills/`
  # carries this marker.
  internal: true
---

# Product demo video

The recorder is `docs/screenshots/product-demo/`. Its [README](../../../docs/screenshots/product-demo/README.md)
has the commands, the prerequisites, which file holds what, and the exit codes: read it first. This page holds
only what the README does not say.

## Run it

- Pass `--keep`: you need the work directory to check stills.
- A run takes about 15 to 20 minutes on 4 cores. Run it in the background with its output in a log file, stay in
  the turn until it ends, and build nothing next to it.
- When the run stops because a screen or label is missing, look at the running app, then correct the storyboard
  or the walk. Never draw or fake a screen to get past it.

## Change a film

- Every claim in the narration is visible on screen, or listed in `sourceFacts`.
- Look at stills yourself before you render a whole film.
- Both films share the composing, title and sound code. Compare stills of the film you did not mean to change,
  before and after.
- The storyboards keep text per language, but only English is recorded: another language also needs its own
  on-screen labels and a good voice. The first Chinese voice was rejected.
- Another app needs its own walk, its own storyboard and an entry in `FILMS` in `render-product-demo.mjs`.

## Hand it over

- Look at the first frame (it must not be blank) and at one frame of every scene.
- You can measure loudness, but not judge how the voice and the music sound. Say so, and ask the person to listen.
- Name sample data on screen that should perhaps not be public, such as "Dev Admin".
- Give the person the MP4. Uploading or publishing it needs their explicit go-ahead for that file and that
  destination; never ask for a key in chat.
