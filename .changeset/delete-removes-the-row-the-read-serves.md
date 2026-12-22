---
"@objectstack/metadata-protocol": patch
"@objectstack/spec": patch
"@objectstack/client": patch
"@objectstack/cli": patch
---

fix(metadata-protocol): deleting a customized item removes the customization its address serves, and never a disabled package's version

Clause-②: no
Metadata-protocol: none

Resetting a dashboard, report, view, translation or email template while naming the package that ships it (`DELETE /api/v1/meta/:type/:name?package=ID`, Studio's reset, `os meta delete --package`) now removes the environment's own customization when that is what the package's address shows, and answers `reset: true` with a message saying so. It used to answer success and change nothing. Where the address shows something else, or the item cannot be read there, the answer is still `reset: false` and nothing is removed. A read-only package (one deployed as code) is such a case: its customizations belong to its `<package>.custom` package and are removed there.

A delete or a draft discard that names no package no longer removes the version a disabled package stored while an enabled package ships the item: it removes the environment's own customization instead, and the disabled package's version is back when the package is enabled again.
