---
'@objectstack/cli': patch
---

fix(cli): `os generate` names the module with `.js` in the barrel line it appends, and `os dev` declares the Console default-on with a working `--no-ui`

Clause-②: no
Metadata-protocol: none

`os generate <type> NAME` appends `export { … } from './NAME.TYPE.js';` to the directory's `index.ts`, the shape every line of the starter's barrels already carries (`export { Company } from './company.object.js'`). It wrote the line without the extension before, which compiled only under the starter's `moduleResolution: "bundler"`; a project on `NodeNext` (Node's own ESM resolution) got TS2835 on exactly the generated lines. Lines already in a barrel are not rewritten.

`os dev --ui` is declared as `os serve` declares it: on by default, with `--no-ui` to turn it off, and `os dev --help` now says so. `os dev` already served the Console without the flag, so nothing changes for a project's `dev` script. What changes is that `os dev --no-ui`, refused before as a nonexistent flag, now starts the dev server without the Console. `--ui` is still accepted.
