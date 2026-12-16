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

The object files the data skill shows follow the same shape, so one copied from there compiles behind that barrel line: `skills/objectstack-data/references/examples-objects.md` (two examples) and `skills/objectstack-data/rules/security.md` (one) now declare `export const Account = ObjectSchema.create({ … })`, `SupportCase` and `AccountMember` in place of a default export. The examples in `rules/relationships.md` are not part of this change.

Two statements in `bootstrap.md` about the scaffolders are corrected from their source. The Blank template scaffolds no object (its `src/objects/index.ts` is `export {};`), declares `requires: ['automation', 'triggers', 'approvals']` and lists no `plugins:`; the reference said one example object, two capabilities and the generic connector executors. The Complete Working Example pointed at a `note.object.ts` no scaffolder writes; it now names `os generate object task`.

These bytes are paid in each file too: `examples-objects.md` shortens its pointer to `data-hooks.md`, and `security.md` drops the word "Roster" from a comment above the object that is now named `AccountMember`.
