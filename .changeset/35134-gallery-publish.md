---
'@objectstack/scenarios': patch
---

feat(scenarios): `gallery-publish` publishes each gallery app to the marketplace as a template; the exported source carries the README its manifest names

Clause-②: yes (widening: a new `gallery-publish` command on the published `@objectstack/scenarios` bin)
Metadata-protocol: none

- `npx @objectstack/scenarios gallery-publish --gallery DIR --id-prefix PREFIX [--icon-url URL] [--dry-run]` publishes
  each app of a gallery checkout whose framework version the marketplace does not hold yet: the version is the app's
  `framework.version`, the package id is `PREFIX.<app id>` (`_` spelled `-`), and the project's own CLI runs
  `npm install`, `objectstack build` and `objectstack package publish --visibility marketplace --submit` in a copy of
  `apps/<id>/source`, with the listing description, README (screenshots, the 问数 transcript summary, the app's gallery
  README), homepage, release note and licence written from the gallery. A build that declares a scheduled flow gets a
  listing that says scheduled flows do not run on a Free-plan trial.
- Idempotent: a version the marketplace catalog serves is skipped before anything is built, and a version the control
  plane already holds (its `409 … already exists` answer) is skipped, both named as skipped.
- The API key is read from `OS_CLOUD_API_KEY` only. A missing key refuses the run before any network call or child
  process; the key reaches the publish child through its environment only, never an argv or the install and build
  steps, and is redacted from every kept line. `--dry-run` prints each app's decision and exact commands with the key
  redacted. An app removed from the gallery is never unpublished.
- The gallery export now copies the README `objectstack.manifest.json` names as `readmePath` into `source/`, so
  `os package publish` run there can read it (it exits 1 on an unreadable `readmePath`); a `readmePath` that is missing
  or leaves the project refuses the app.
