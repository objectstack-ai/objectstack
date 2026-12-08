---
'@objectstack/objectql': minor
---

fix(objectql)!: a disabled package's picklist extension values leave the served list, and a write of one to a bound field is refused

Clause-②: no (narrowing) — while a package is disabled, the values its picklist extension adds (a code `picklistExtensions` entry, or a stored `picklist_extension` row) leave every field bound to the extended list and the registry's resolved list, so a `/data` insert or update that supplies one of those values to a bound field is refused as outside the list (`400 VALIDATION_FAILED`, issue `invalid_option`), where it was accepted before.
Metadata-protocol: semantic
Skills-docs: none — `skills/**` names the `picklistExtensions` key of `defineStack()` and teaches nothing about which values a disabled package's extension serves or accepts.

<!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and nothing stored changes: the extension, its rows and the records holding its values stay as they are, and enabling the package serves the values again. -->

**BREAKING** accept-set narrowing on fields bound to a shared option list, under package disable (`@objectstack/objectql`).

Who sees it: an administrator who disables an installed package that adds values to another package's shared option list, and every user picking a value on a field bound to that list.

- **Before.** The values the disabled package added stayed on every bound field and in the registry's resolved list, and the write door accepted them.
- **Now.** They are withheld while the package is disabled, the same way its `objectExtensions` fields are withheld from the served object. Enabling the package serves the values again with nothing re-registered, and while it is disabled no other package can add the same value, so the enable cannot serve one value twice.
- **Kept.** Records that already hold such a value keep it; nothing stored is rewritten.
- **Who moves.**
  - An edit of a record that holds a withheld value, and does not supply that field, still lands: the validator checks only the fields a write supplies.
  - A write that re-sends the withheld value is refused while the package is disabled: a full-form resubmit, an import or sync that writes every field back, or a client that copies a record's current values into its update. Such a caller drops the field from the write, picks a value the list still serves, or waits until the package is enabled again.
  - A client that reads the option list of a bound field gets it without the disabled package's values.
