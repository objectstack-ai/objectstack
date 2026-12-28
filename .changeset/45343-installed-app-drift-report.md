---
'@objectstack/cli': patch
'@objectstack/driver-sql': patch
---

**`os start` no longer advises dropping what an installed app added to another app's table, and a boot pinned with `OS_ARTIFACT_URL` no longer refuses to start over it.**

An app installed on the deployment is registered late in the start, after the schema sync has compared the database with the metadata. So every column and index the app adds to a table it does not own was reported at each start as `[schema-drift] … orphaned — "os migrate apply --allow-destructive" to drop it`, and a boot with `OS_ARTIFACT_URL` stopped with `Refusing to boot`. Running that command with an older release dropped columns in use.

On a deployment with installed apps, what no metadata explains is now reported, and judged by that boot, once the installed apps are registered:

- the columns and indexes an installed app declares are not reported and never stop a boot;
- a column or index nothing declares is still reported once, and still stops a pinned boot;
- while an installed app cannot be loaded, or its install record cannot be parsed, each such line says to keep the column or index and names the app. A pinned boot warns and starts. Any other destructive change still stops it, and the message then says to settle that app before the command that applies the change;
- what an uninstalled app left behind is reported as before.

No start drops, adds or changes a column because of this. Nothing changes on a deployment with no installed app.

Clause-②: no
Metadata-protocol: none
