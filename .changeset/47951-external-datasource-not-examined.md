---
"@objectstack/cli": patch
"@objectstack/service-storage": patch
---

fix(cli,service-storage)!: an external datasource no longer stops `os migrate value-shapes` and `files-to-references`

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted spelling, export or stored shape is removed or renamed. What changes is when two commands record a verified run and exit 0; no stored row has to be rewritten for it. -->

These commands never connect a datasource whose definition says `schemaMode: 'external'` or `'validate-only'`: another system owns that database. They treated it as a fault all the same. Now every object kept there is named as not examined, by design, and stops nothing:

- **In a project**, `value-shapes` exited 1 over an external object with a reference or structured field, in a dry run and with `--apply`, and cleared an earlier flag, although the database was up. It now exits 0 and records the flag when the rest is clean.
- **On a deployment of installed apps alone**, `--apply` of both commands was refused over any external object, one that holds only text too. It now runs.
- `files-to-references` in a project went on and did not say that it left such an object out. It now names it.

What makes an object external is the definition of its datasource, and nothing else. Two answers change with that:

- **BREAKING**, no switch restores it: an object with an `external` block whose datasource has no `schemaMode`, or a mistyped one, and cannot be connected. `files-to-references` in a project recorded a verified run over it without a word; it now names the object, records the flag as **not** verified and exits 1, as for any other datasource that is down. Write `schemaMode: 'external'` in the definition of a datasource that another system owns.
- An object without the `external` block in an external datasource stops nothing any more.

Under `--json` the objects stand in the new list `externalObjects` (`object`, `package`, `datasource`), no longer in `objectsOutOfReach`, and `incomplete` stays `null` when nothing else is missing. The details of the stored record list their names, so the record does not claim that they were checked.

A file that only a row of an external database names, written there by the other system, is not seen: with the flag recorded its bytes can be deleted once it is released elsewhere. That was so in a project before. `files-to-references` now says it where an external object has a file field. A file that an external record took through the server has an owner and is kept.

`@objectstack/service-storage`: `runFilesToReferencesMigration` takes one more option, `externalObjects`, the names that the stored details list.
