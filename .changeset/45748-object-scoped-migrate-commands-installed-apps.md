---
'@objectstack/cli': patch
---

fix(cli)!: the four `os migrate` commands that walk one object take an installed app's object, or say why not

Clause-②: yes (narrowing)
Metadata-protocol: none

`os migrate recompute-base-quantities`, `recompute-home-amounts`, `record-currency-codes` and `unit-codes` now compose the apps installed on the deployment (`os package install`, Setup) as the served boot registers them, with their datasources connected as `os serve` connects them. Before, `--object` naming an installed app's object was refused as not found, so the rows of that app could not be converted at all.

Where the object still cannot be read, the run is refused before any row is read, and says why. A name the boot does not declare is refused `OBJECT_NOT_FOUND`, as before, and while an installed app cannot be read (built for another protocol major, refused by the engine, or with an unreadable install record) the refusal names it and says the object may be one of its own; while the host config exists and cannot be loaded, the refusal says which apps are installed is not known. An installed app's object kept in a datasource this run cannot connect is refused too, where before the walk would have read the primary database in its place. A run over an object that is read goes on while an app cannot be read, names the app, and ends with an answer that says it is incomplete in place of "nothing to recompute", "nothing to backfill" or "nothing to convert" (its exit code is unchanged); the report's own "✓ … nothing to …" line is left out then. Each `--json` result document carries `installedPackages` and `incomplete` (`installed_packages_not_read`, `host_config_unloadable`, or `null`), as the eight whole-deployment commands' documents do.

`os migrate meta`'s advice on the data migrations a chain crossing into protocol 17 leaves for each deployment also names, for a deployment with installed apps, the migrations its own metadata does not call for: an installed app's fields call for them, and its objects are not in the project. Under `--json` they are `installedAppsDataMigrations`, present only on such a crossing; `dataMigrations` keeps its meaning.

**BREAKING** These commands now boot the composition the served boot registers. Their `--apply` boots with its schema work held back and runs it before the first write, as `os migrate apply` does: it creates the missing tables and columns of the whole composition, and on PostgreSQL and MySQL it holds the schema-migration lock from boot to shutdown, waiting up to ten minutes for another migrator. On a Turso remote database, whose transport cannot hold schema work back, the `--apply` boot skips schema sync instead and creates no table or column, where the plain boot before ran the sync; it says so before any work, and its `--json` document, an error included, carries `schemaSync: 'skipped'`. A run that found nothing to do is a clean answer only where `incomplete` is `null`.

**What to do:** read `incomplete` before treating a run as clean. When a refusal or `incomplete` names an installed app, uninstall it on the release you are running, or install a version of it that this release loads, then run the command again. When it names the host config, fix the error the config reports so that it loads. When it names a datasource, run the command where that datasource can be reached. On a Turso remote database, start the deployment on this release (`os serve` / `os start` creates the missing tables and columns) before you run `--apply`.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what changes is what four object-scoped `os migrate` commands read and refuse on a deployment with installed apps, and the data-migration advice of `os migrate meta`, none of which a metadata migration can write -->
