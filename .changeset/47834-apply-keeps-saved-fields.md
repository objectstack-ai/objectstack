---
'@objectstack/cli': patch
'@objectstack/objectql': patch
'@objectstack/metadata-protocol': patch
---

fix(cli,objectql,metadata-protocol)!: `os migrate apply --allow-destructive` no longer deletes the columns of fields added in Studio

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: follow-up owed — content/docs/deployment/cli.mdx

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is what one command does while the saved changes are not all read, and the operator repairs the record and runs it again -->

A field added in Studio is declared by its saved record and by nothing else. Where `os migrate` did not have that record, the field's column looked like one nobody uses: `os migrate plan` proposed to drop it, and `os migrate apply --allow-destructive` dropped it with its values.

- **A project whose config brings its own `ObjectQLPlugin`.** The `os migrate` commands never read the saved changes there, so this happened on a healthy database. They read them now, and the saved fields and objects are part of the plan.
- **BREAKING: a saved object or object extension that cannot be read, or a `sys_metadata` table that cannot be read.** `os migrate apply --allow-destructive` refuses the whole run when its plan holds a destructive change: exit code 1, and nothing is written. The message names each record and says how to repair it. Without the flag every other change is applied as before. `os migrate plan` and `os migrate unmapped-columns` name the records, call the answer incomplete and do not offer the command. Repair the record, or restore the table, and run it again.
- **A field that an earlier release saved on an app's object in a record of the whole object.** Such a record no longer takes effect. The columns of its fields, and the indexes over them, are now kept whatever the flags, and listed with the ways to use the field again. Every other change goes ahead. The start log says to keep them too. A column is kept until the app or its customization package declares the field.

A column that nothing declares is dropped as before once everything is read.

The `--json` documents of `os migrate plan`, `apply` and `unmapped-columns` have a new member `savedChanges`: `state` (`read`, `rows_unread`, `store_unread` or `not_asked`), `unread` (`type`, `name`, `packageId` of each record) and, where there is one, `unservedObjects` (`name`, `packageId`, `fields`). `plan` and `apply` also have `keptSavedFields` (`table`, `column`, `index`, `object`). A refused `apply` answers `message: 'refused_saved_changes_not_read'` with the sentence in `detail`.
