---
'@objectstack/spec': minor
'@objectstack/metadata-core': patch
'@objectstack/metadata-protocol': patch
'@objectstack/rest': patch
'@object-ui/data-objectstack': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(rest): the audit trail of an item can be read by package

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — no published skill teaches the audit or the history read of a metadata item

- `GET /api/v1/meta/:type/:name/audit` takes `?package=`, for the types and by the rule of `/history`: the records of that package's item, including the changes saved in its customization package, while they are still a draft and after they are removed too. `limit` counts those records. Where two packages hold an item of the same name, this is how to read either trail. Naming no package answers as before: for a dashboard, app, book, doc or view two packages hold it is refused `409` with both named.
- A record that names no package belongs to the item while one package holds the name, a package that ships it in code or stores only a draft of it included. Otherwise it is left out, unless it was recorded as the environment's own and that stored item is the one the package serves, and `omittedWithoutPackage` in the answer says how many were. Old records are never assigned to a package by guess.
- In Studio the audit log opens for the package the item is opened under. Two dashboards of the same name each show their own records, where the tab used to show an error, and the panel says how many records were left out.
- The record of a save refused because the item had changed meanwhile (`metadata_conflict`) now names the item's package. A delete that names an empty package records none.
- A record still names no package where it was written before records carried one, where a refused write named none, where the lock refused a write that named none, and where a draft save that named none was given a parent version by the caller. An item that belongs to no package is recorded as the environment's own.
