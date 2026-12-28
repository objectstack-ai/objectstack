---
'@objectstack/cli': patch
---

fix(cli): the `os migrate` data commands work on a deployment that has only installed apps

Clause-②: yes (widening)
Metadata-protocol: none

On a deployment that consists of installed apps alone, with no `objectstack.config.ts` and no compiled artifact, twelve `os migrate` commands stopped with "Run os build in your project root first", which such a deployment cannot do: `value-shapes`, `files-to-references`, `option-codes`, `text-scalars`, `blank-multi-values`, `blank-single-values`, `summary-nulls`, `stored-expressions`, `recompute-base-quantities`, `recompute-home-amounts`, `record-currency-codes` and `unit-codes`. They now read the installed apps there and convert their rows. `duplicates` and `multi-value-columns`, which ran but named each installed app as not examined, now examine them. A dry run still writes nothing. `os migrate plan`, `apply` and `unmapped-columns` are unchanged: with no project they examine the platform's metadata tables alone.

A run from a wrong directory looks the same as such a deployment, so these commands check the database as well. When a table that nothing here declares holds rows, the run names it and calls its answer incomplete (`incomplete: 'tables_not_declared'`). A full `value-shapes --apply` or `files-to-references --apply` is then refused with `error: 'tables_not_declared'` and writes nothing, because the flag it records vouches for every table. Such a run was refused before too. A run narrowed with `--object` is not refused.

The same two commands also check that they reach the datasource an installed app keeps its objects in. Where it cannot be connected they read nothing in its place, name each such object (`objectsOutOfReach` under `--json`), call the answer incomplete and refuse a full `--apply` with `error: 'installed_packages_not_read'`. In a project this is not checked yet.

Where an object made in Studio is loaded beside the installed apps, those two commands already ran without a project and recorded the flag. They still do, also when a table that nothing declares holds rows or an installed app is one this release cannot load or cannot reach the datasource of. They now scan the installed apps that load first, so a bad value in one of them fails the run where it went unseen before, and they name each app, object and table that was not examined instead of closing as a clean pass. An install record that cannot be read at all refuses the run, as before. Under `--json` the two commands list such tables in `undeclaredTables`.

Where a command still finds no object to work on, its message says what is missing on this deployment: a config that does not load, an installed app that cannot be read, an empty install ledger, or a missing build.
