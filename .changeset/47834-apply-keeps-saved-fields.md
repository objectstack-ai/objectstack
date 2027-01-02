---
'@objectstack/cli': patch
'@objectstack/objectql': patch
'@objectstack/metadata-protocol': patch
---

fix(cli,objectql,metadata-protocol)!: `os migrate apply --allow-destructive` no longer deletes the columns of fields added in Studio

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: follow-up #47945

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is what one command does while the saved changes are not all read, and the operator repairs the record and runs it again -->

A field added in Studio is declared by its saved record and by nothing else. Where `os migrate` did not have that record, the field's column looked like one nobody uses: `os migrate plan` proposed to drop it, and `os migrate apply --allow-destructive` dropped it with its values.

- **A project whose config brings its own `ObjectQLPlugin`.** The `os migrate` commands never read the saved changes there, so this happened on a healthy database. They read them now, and the saved fields and objects are part of the plan.
- **BREAKING: a saved object or object extension that cannot be read, or a `sys_metadata` table that cannot be read.** An extension whose `package_id` is empty counts as not read: it was left out without a word. `os migrate apply --allow-destructive` refuses the whole run when its plan holds a destructive change: exit code 1, and nothing is written. The message names each record and says how to repair it. Without the flag every other change is applied as before. `os migrate plan` and `os migrate unmapped-columns` name the records, call the answer incomplete and do not offer the command. Repair the record, or restore the table, and run it again.
- **BREAKING: a host that does not read the saved changes.** The same refusal, on a database where nothing is damaged. The message says which case it is and what ends it:
  - the project's `@objectstack/objectql` is older than its `@objectstack/cli`, and does not say what it read: update it to the same version. Where only its `@objectstack/metadata-protocol` is older, update that;
  - its `ObjectQLPlugin` has an `environmentId` and not `hydrateMetadataFromDb: true`, and `sys_metadata` holds a saved object or object extension: set the option, if that table is in the kernel's own database and no other kernel shares its registry;
  - its `ObjectQLPlugin` has `registerProtocol: false` with no protocol plugin in its place, and `sys_metadata` holds such a record: remove the option, or add `createMetadataProtocolPlugin()`.

  In the last two cases, with no such record saved, nothing is refused.
- **A field that an earlier release saved on an app's object in a record of the whole object.** Such a record no longer takes effect. The columns of its fields, and the indexes over them, are now kept whatever the flags, and listed with the ways to use the field again. Every other change goes ahead. The start log says to keep them too. A column is kept until the app or its customization package declares the field.

A column that nothing declares is dropped as before once everything is read.

**A start pinned to an artifact (`OS_ARTIFACT_URL`) follows the same reading.** It refused to run over such columns and told the operator to run `os migrate apply --allow-destructive`, which now keeps them or refuses. It names them, leaves them alone and starts. Every other destructive change still refuses the start, and so does a column that nothing declares once everything is read.

The `--json` documents of `os migrate plan`, `apply` and `unmapped-columns` have a new member `savedChanges`: `state` (`read`, `record_not_read`, `store_not_read` or `not_asked`), `reason` (beside `not_asked`: `hydration_off`, `no_protocol`, `protocol_does_not_say` or `engine_does_not_say`; otherwise `null`), `notRead` (`type`, `name`, `packageId` of each record) and `unservedObjects` (`name`, `packageId`, `fields`). `plan` and `apply` also have `keptSavedFields` (`table`, `column`, `index`, `object`). A refused `apply` answers `message: 'refused_saved_changes_not_read'` with the sentence in `detail`.
