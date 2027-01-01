---
'@objectstack/skills': patch
---

docs(skills): `objectstack-platform` says that flows, pages, permission sets and positions of a syncable package sync

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

Text only. Nothing an author can write changes, and no check is added.

- `references/operations.md` § Syncable packages no longer says that flows and pages stay in `src/`, or that a permission set goes in a second package. It lists flows, pages, permission sets and positions among what a syncable package holds, with their files (`flows/NAME.flow.ts`, `pages/NAME.page.ts`, `permissions/NAME.permission.ts`, `positions/NAME.position.ts`) and types (`Automation.Flow`, `UI.Page`, `Security.PermissionSet`, `Identity.Position`).
- A `script` step of a flow carries its script as text in `config.body`, or names a function of the package's `logic/` in `config.handler`. A step with `config.function` is refused by file and line.
- A page's `object` names an object of the package, and an `html` page leaves `requires` out. A permission set gives rights on objects of the package and of the platform, never on `'*'`.
- `os generate TYPE NAME --package ID` writes a file into the package.
