---
'@objectstack/cli': patch
---

feat(cli): `objectstack generate form NAME --object OBJECT` scaffolds a data-entry form bound to one object

Clause-②: no
Metadata-protocol: none

`objectstack generate form` (alias `os g form`) writes `src/forms/NAME.form.ts`, a `defineForm` item that creates a record of the bound object, and adds its export line to `src/forms/index.ts`. The object comes from `--object`, or is the stack's only object; the form's name is `OBJECT.NAME`, as the form schema requires. One section lists every field the object declares, in order: delete the ones the form should not collect. `sharing` is written out and off (`enabled: false`, `allowAnonymous: false`); set both to `true` to serve the form at its `publicLink` to anyone with the link. `objectstack init` now wires the `forms` barrel the way it wires every other generator directory, so a generated form reaches the stack with no edit to `objectstack.config.ts`.
