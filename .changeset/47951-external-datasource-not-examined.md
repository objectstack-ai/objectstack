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

- **BREAKING**, no switch restores it: an object with an `external` block and a field the command checks, whose datasource has no `schemaMode`, `'managed'` or a mistyped one, and is not connected. `files-to-references` in a project recorded a verified run over it without a word, and without a project, beside an object made in Studio, both commands named it and recorded one. Each now names the object, records the flag as **not** verified and exits 1, as for any other datasource that is down. A mistyped `schemaMode` is never connected, also when its database is up. Write `schemaMode: 'external'` in the definition of a datasource that another system owns. The same holds for a datasource made in Setup, whose definition is the one stored there: one stored without a mode or as `'managed'`, under an object with the block, closes the check now while it cannot be connected. Store it with the mode it has.
- An object without the `external` block in an external datasource stops nothing any more.

Under `--json` the objects stand in the new list `externalObjects` (`object`, `package`, `datasource`), no longer in `objectsOutOfReach`, and `incomplete` stays `null` when nothing else is missing. The details of the stored record list their names, so the record does not claim that they were checked.

A file of this platform that only a row of an external object names, by an id the other system wrote or in an older form (a URL or inline metadata), is not counted as in use: its bytes can be deleted once the last record of this platform lets it go. Before `--apply`, keep a copy of such a file. Where this server is allowed to write to that object, you can write the value again as the id of a stored file instead. For an object with the `external` block it was so before in a project, in silence. It is new for an object without the block, and on installed apps alone, where `--apply` was refused. `files-to-references` now says it, in the dry run too, and names the external objects with a file field. A row written through the server owns a file it names by its id, and that file is kept.

`@objectstack/service-storage`: `runFilesToReferencesMigration` takes one more option, `externalObjects`, the names that the stored details list.
