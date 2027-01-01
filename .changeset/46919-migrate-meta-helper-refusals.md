---
'@objectstack/cli': patch
---

`os migrate meta --json` now lists the definitions that still stop the app from loading.

- `schemaValid: true` says that the migrated stack fits the stack schema. `defineSeed` and `defineStack` also hold rules of their own, such as a seed record key the object has no field for, or one object name declared twice. The text output counted those; the JSON did not.
- The new optional field `helperRefusals` lists each one: `helper`, `file` and `line` where the call can be traced, and `reason`. It is absent when there is none.
- `schemaValid`, the text output and the exit codes are as they were. The help of `--json` says what the two fields do not cover.

Clause-②: yes
Metadata-protocol: none
