---
'@objectstack/objectql': patch
'@objectstack/driver-sql': patch
---

Clause-②: no
Metadata-protocol: none

The start log no longer advises dropping the column of a field added in Studio.

At every start the log named the columns of fields that people had added in Studio, and the indexes of those fields, as "in the database but not in metadata", with `os migrate apply --allow-destructive` to drop them. The schema was compared before the saved changes were read. These findings now wait until the saved changes are in place. `os serve`, `os dev`, and the `os migrate` commands that start the app all behave the same.

A column or an index that nothing declares is reported as before, once, with the same command.

When a start cannot read all the changes saved in Studio, or the schema sync of a table fails, it is not known what uses the column. The line then says to keep it, gives the reason, and names no command.

No table is changed by this, and `os migrate plan` and `os migrate apply` decide as they did.
