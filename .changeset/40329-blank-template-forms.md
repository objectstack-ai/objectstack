---
'create-objectstack': patch
---

feat(create-objectstack): the blank template wires a `src/forms` barrel, so `objectstack generate form` reaches the stack

Clause-②: no
Metadata-protocol: none

A project made by `npm create objectstack` now ships an empty `src/forms/index.ts`, and its `objectstack.config.ts` hands that barrel to the stack's `forms` key, as it does for every directory `objectstack generate` writes into. A form written by `objectstack generate form` is part of the stack with no edit to the config. An existing project adds the same two lines by hand: `import * as forms from './src/forms/index.js';` and `forms: exportsOf(forms),`.
