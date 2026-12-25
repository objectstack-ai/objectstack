---
'@objectstack/cli': patch
---

fix(cli): `os migrate plan`, `apply` and eight more migrate commands read the apps installed on the deployment, and name the ones they could not read

Clause-②: yes
Metadata-protocol: none

An app installed on a deployment (`os package install`, Setup) is not in the compiled artifact, and only `os migrate record-depth` read it. The other commands composed the deployment without it and answered as if it were not there. `os migrate apply --allow-destructive`, a step of the 18 to 19 upgrade, dropped a live field such an app had added to one of the host app's tables, with its data. `os migrate protocol --apply` moved the app's own form as the environment's. `os migrate organization-ownership --apply` could not finish while people held one of its permission sets. `security-catalog-overlays`, `packageless-overlays`, `stored-forms` and `stored-references` found nothing to do.

`plan`, `apply`, `unmapped-columns`, `security-catalog-overlays`, `packageless-overlays`, `stored-forms`, `protocol`, `stored-references`, `stored-references bind` and `organization-ownership --apply` now register the installed apps from the install ledger under `OS_HOME`, and write nothing to it. Every run that boots names the directory it read and the apps it found there. Run them with the `OS_HOME` the deployment runs with: the database does not record which apps are installed, so a run with another home finds none and cannot tell. The other `os migrate` commands (`value-shapes`, `files-to-references`, `duplicates`, `multi-value-columns` and the rest) still do not read installed apps.

**`plan` and `apply` now cover the installed apps' own tables**, in the datasource the app declares for them or in the primary. A missing table or column is planned and created, and a change the app declares is applied as for your own tables. If the app's datasource cannot be connected, its tables there are named as not examined. A leftover column (one the app no longer declares) is listed with the app's name and kept: `apply` does not drop it, with `--allow-destructive` either.

**An installed app this release cannot load is named**, with the reason, and the command says that its answer is incomplete. A field that such an app adds to another table is read from its install record and kept, so `apply --allow-destructive` does not drop it; a record that cannot be parsed says nothing about its fields.

**Not covered:** a deployment that consists of installed apps alone, with no `objectstack.config.ts` and no compiled artifact. `plan`, `apply` and `unmapped-columns` examine only the platform's metadata tables there, as before, and name each installed app as not examined.

`os migrate organization-ownership --apply` now also acts on the installed apps' own tables: their organization column becomes `NOT NULL` with the others.

`--json` gains `installedPackages` on these commands: the directory read (`ledger`), the packages read (`read`) and the ones that could not be (`notRead`, each with `file`, `id`, `version`, `reason` and `message`), or `null` where no install record was looked at. `plan` and `apply` gain `keptInstalledColumns` (`table`, `column`, `package`, `version`, and a `reason` of `leftover` or `app_not_read`), which are in neither `changes`, `applied` nor `skipped`. `apply` answers `in_sync_partial` instead of `in_sync` while an installed app could not be read.
