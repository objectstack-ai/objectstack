---
"@objectstack/cli": patch
---

Clause-②: no
Metadata-protocol: none

`os migrate organization-ownership --apply` finishes on MySQL when an administrator has edited a webhook or a sharing rule that a package declares.

The step that settles such a copy writes the declaration's switch, and bound its two timestamps in a form MySQL refuses in strict mode ("Incorrect datetime value"). The command stopped at `declared-webhooks` or `declared-rule-copies`, and the server then refused to start. The timestamps are now written in the form the database driver stores them in. PostgreSQL and SQLite were not affected.

If your database stopped there, run the same `--apply` again with this release. It finishes the steps that are left. It also finds a copy the stopped run had already renamed to `<name>_custom`, switches the declared original off as that run should have done, and says so in the report. The declaration is now switched off before the copy is renamed, so a run stopped between the two can be repeated.
