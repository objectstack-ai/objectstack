---
'@object-ui/cli': patch
---

fix(ui-cli): the app that `objectui dev`, `serve` and `build` generate writes route paths and the title as data

Clause-②: no
Metadata-protocol: none

A route path taken from a page file's name is written as an attribute value holding exactly that path, and the `title` of `app.json` is written as escaped HTML text. An ordinary path is written as before.
