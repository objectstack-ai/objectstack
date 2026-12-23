---
"@objectstack/metadata-protocol": patch
---

fix(metadata-protocol): a delete that names a read-only package says where the environment's customization is removed

Clause-②: no
Metadata-protocol: none

A package deployed as code ships a view, dashboard, report, translation or email template, and the environment stores its own customization of it in a row bound to no package. A delete that names the package (`DELETE /api/v1/meta/:type/:name?package=ID`) removes nothing there, answers `200` with `reset: false`, and said only "so nothing was deleted: its package-less row remains".

Its `message` now goes on with the sentence the same delete answers when it names no package (`403 NOT_OVERRIDABLE`): the customization is removed from the package's `<package>.custom` package, and `os migrate packageless-overlays` moves the stored row there. Run that command with `--apply` first (without it, it only lists the rows), then send the delete with `?package=<package>.custom`. For a platform package, which has no `.custom` package, the message says that instead.

Only the text of `message` changes, and only where the read naming the package serves that customization. The status, `reset` and what is removed are the same.
