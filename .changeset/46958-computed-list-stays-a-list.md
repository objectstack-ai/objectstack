---
"@objectstack/objectql": patch
---

fix(objectql): a computed multiple select is stored as a list on an update too

A multiple select can take its value from an `expression`. Where the expression gives one value, a new record stored it as a list and an update by id stored the bare value. The "contains" filter did not find such a record. A computed list also counted as changed on every save, so a record that held an option since taken off the list refused every edit, even one of another field.

- One computed value is stored as a list on every write: a create, an update by id, an update by condition and a recompute.
- A computed list with the same members in the same order as the stored one is no change. It is not written, and not checked against the options again. An edit that gives the field a new value is checked as before.
- A value sent for the field that is the computed one, as a list or bare, is no longer reported as replaced, and `strictReadonlyWrites` no longer refuses it.

A record stored bare before this release keeps the bare value until it is next updated by id, whatever field that update changes. An update by condition repairs it only where it changes the computed value. `os migrate stored-expressions` counts such records, and stores the list in all of them with `--changed --apply`.

Clause-②: yes
Metadata-protocol: none
