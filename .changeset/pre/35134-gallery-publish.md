---
'@objectstack/scenarios': patch
---

feat(scenarios): `gallery-publish` publishes each gallery app to the marketplace as a template; the exported source carries the README its manifest names

Clause-②: yes (widening: a new `gallery-publish` command on the published `@objectstack/scenarios` bin)
Metadata-protocol: none

- `npx @objectstack/scenarios gallery-publish --gallery DIR --id-prefix PREFIX [--icon-url URL] [--dry-run]` publishes
  each app of a gallery checkout whose framework version the marketplace does not hold yet: the version is the app's
  `framework.version` and the package id is `PREFIX.<app id>` (`_` spelled `-`). A copy of `apps/<id>/source` is
  installed (`npm install --include=dev`) and built with the project's own installed CLI, run by path (never through
  `npx`); `package publish --visibility marketplace --submit` runs from a `@objectstack/cli` of the same version that
  was installed with `--ignore-scripts`, apart from the copy, before any gallery code ran. The listing description,
  README (screenshots, the 问数 transcript summary, the app's gallery README), homepage, release note and licence are
  written from the gallery. A build that declares a scheduled flow gets a listing that says scheduled flows do not run
  on a Free-plan trial.
- Idempotent: a version the marketplace catalog serves is skipped before anything is built, and a version the control
  plane already holds for this package (its `409 … already exists` answer: in review, approved but unlisted, or
  rejected) is skipped, both named as skipped.
- The API key is read from `OS_CLOUD_API_KEY` only. A missing key refuses the run before any network call or child
  process. The key is never on an argv and never in the environment of the installs or the build, which get an
  allowlist of the caller's environment; the publish child's environment is `PATH`, a fresh `HOME`, the key,
  `OS_CLOUD_URL` and `OS_ORG_ID` when set, and its CLI tree must match the fingerprint taken at install. Each child's
  process group is killed when it exits. This is not a sandbox: code in a gallery app or its dependencies can obtain the key, so run it where the key is
  the only secret. The key is
  redacted from every kept line. `--dry-run` prints each app's decision and exact commands with the key redacted, and
  creates nothing. An app removed from the gallery is never unpublished.
- `@objectstack/scenarios/export` gains `mainPublish` (the command's entry, through the `export-check` re-exports) and
  `manifestReadmePath`; the publishing module itself is not exported.
- The gallery export now copies the README `objectstack.manifest.json` names as `readmePath` into `source/`, so
  `os package publish` run there can read it (it exits 1 on an unreadable `readmePath`); a `readmePath` that is missing,
  leaves the project, enters a tree the export never copies, or passes through a symbolic link refuses the app.
