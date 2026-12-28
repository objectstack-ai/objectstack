---
"@objectstack/cli": patch
---

Clause-②: no
Metadata-protocol: none

`os migrate organization-ownership --apply` finishes on MySQL when an administrator has edited a webhook or a sharing rule that a package declares.

The step that settles such a copy writes the declaration's switch, and bound its two timestamps in a form MySQL refuses in strict mode ("Incorrect datetime value"). The command stopped at `declared-webhooks` or `declared-rule-copies`, and the server then refused to start. The timestamps are now written in the form the database driver stores them in. PostgreSQL and SQLite were not affected.

If your database stopped there, run the same `--apply` again with this release. It finishes the steps that are left. If the earlier run stopped in one of these two steps, it also looks for a copy that run had already renamed to `<name>_custom`, switches the declared original off as that run should have done, and names each one in the report. For a sharing rule it goes by that name, and only when no stored rule holds the declared name any more: read those lines of the report if you keep a rule of your own named that way. The declaration is now switched off before the copy is renamed, so a run stopped between the two can be repeated.

If you already ran `--apply` a second time on MySQL with an earlier release and it reported the ceremony complete, this release does not run those steps again. Check once by hand: where a webhook or a sharing rule is named `<name>_custom` and the declared `<name>` is still on, switch the declared one off if the copy is meant to replace it.
