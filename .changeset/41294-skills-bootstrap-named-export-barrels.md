---
'@objectstack/skills': patch
---

docs(skills): the platform skill's bootstrap reference shows the barrels `os generate` and `os init` write

Clause-②: no
Metadata-protocol: none

`skills/objectstack-platform/references/bootstrap.md` taught three shapes the scaffolders no longer write: a barrel line that re-exports a file's default (`export { default as task } from './task.object'`), a barrel written as `export * from './task.object'`, and config imports of a bare directory (`'./src/objects'`). A generated metadata file has no default export, so a barrel copied from the skill did not compile beside generated files.

The reference now shows what the scaffolders write, text only:

- a metadata file exports its item by name, the PascalCase of the item's name: `export const PmTask = ObjectSchema.create({ name: 'pm_task', … })`;
- the barrel re-exports that name with a `.js` specifier: `export { PmTask } from './pm_task.object.js';`;
- `objectstack.config.ts` imports each barrel as `'./src/objects/index.js'`.

The bytes are paid inside the same file: the Barrel Import Pattern example drops its `apps` import and key (one more repetition of the `objects` line), and the Scaffolding Command paragraph drops its list of the Blank template's barrels, which named eight of the directories the template wires.
