---
name: product-demo-video
description: >
  Record, re-record or change the product overview films: the HotCRM film and the ObjectStack platform film
  (4K, narrated, in English or Chinese). Use when asked to record a demo or product video, to re-record a film after
  a release or a UI change, or to change its words, scenes, camera, music or voice ("录产品演示视频", "重录视频",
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

- Pass `--keep` on every run.
- A run takes about 15 to 20 minutes on 4 cores. Run it in the background with its output in a log file
  outside the repository, stay in the turn until it ends, and build nothing next to it.
- When the run stops because a screen or label is missing, it has stopped the app too. Look at the screens in the
  work directory, or boot the app again yourself, then correct the storyboard or the walk. Never draw or fake a
  screen to get past it.

## Change a film

- Every claim in the narration is visible on screen, or listed in `sourceFacts`.
- Look at stills yourself before you compose a whole film. After any change except one to `compose.py`, they need
  a new recording. Start the run in its own process group and record the id
  (`setsid sh -c 'echo $$ > <id file>; exec node …'`). As soon as its log says `→ film`, stop the whole group with
  `kill -TERM -- -<id>`. Then draw the stills from the newest `product-demo-*` directory in the system temp
  directory. For a change to `compose.py`, a work directory from an earlier run will do.
- Both films share the composing, title and sound code. Compare stills of the film you did not mean to change,
  before and after.
- The recorder in this repository speaks English only. Chinese films have been made with another copy of it, and their
  voice is settled: Qwen3-TTS, speaker `uncle_fu`. Do not look for another voice. That copy is in the video library, not
  here: `node docs/screenshots/product-demo/upload.mjs get
  objectstack/objectstack-films/source/recorder-objectstack-pr-44961 <new dir>`. "The recorded voice" in its README has
  the voice commands, and its `platform.json` shows how Chinese labels, names and records are done. `ABOUT.md` names the
  commit it was built on: compare it with this repository before you use its files.
- Another app needs its own walk, its own storyboard and an entry in `FILMS` in `render-product-demo.mjs`.

## Hand it over

- Look at the first frame (it must not be blank) and at one frame of every scene.
- You can measure loudness, but not judge how the voice and the music sound. Say so, and ask the person to listen.
- Name sample data on screen that should perhaps not be public, such as "Dev Admin".
- Keep the film before the machine is gone: `node docs/screenshots/product-demo/upload.mjs film <product>/<film>
  <film.mp4>` puts it in a private bucket and prints a link that plays it for 7 days. This needs no go-ahead. Whoever
  has the link can watch, so give it to the person, never to a public issue, pull request or page.
  `upload.mjs link <key>` makes a new link.
- `<product>` is what the film is about (`objectos`, `objectstack`, `hotcrm` or `hoterp`), not the website that shows
  it. `<film>` is the film's name on the website where it has one.
- Keep what the film was made from as well, for later changes: `upload.mjs dir <product>/<film> <work dir>`. Look
  through the directory first: no key and no customer's data goes there. Recorder scripts are code: they go into the
  repository. To change a film later, `upload.mjs get <product>/<film> <new dir>` brings all of it back;
  `upload.mjs list` shows what there is.
- `upload.mjs delete <key>` cannot be undone. Run it only when the person has confirmed that very file.
- The command needs no key on your machine: where none is set, GitHub signs the upload, which takes about half a
  minute and works for everything but `delete`. Where it still fails, give the person the MP4 itself and what the
  command said. Never ask for a key in chat.
- Publishing a film, on www.objectos.ai or any other website, needs the person's explicit go-ahead for that file and
  that destination. A website serves a 1080p copy, never the 4K film: fetch the kept film with its link, run
  `node docs/screenshots/product-demo/web-copy.mjs <film.mp4> <copy.mp4>`, and give the copy to the website's own
  command. For www.objectos.ai that is in `content/videos/README.md` of `objectstack-ai/www.objectos.ai`.
