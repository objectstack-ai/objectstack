---
'@objectstack/cli': patch
---

fix(cli): every `os migrate` command that depends on what packages declare reads the apps installed on the deployment, and names the ones it could not read

Clause-②: yes
Metadata-protocol: none

An app installed on a deployment (`os package install`, Setup) is not in the compiled artifact, and only `os migrate record-depth` read it. The other commands composed the deployment without it and answered as if it were not there. `os migrate apply --allow-destructive`, a step of the 18 to 19 upgrade, dropped a live field such an app had added to one of the host app's tables, with its data. `os migrate protocol --apply` moved the app's own form as the environment's. `os migrate organization-ownership --apply` could not finish while people held one of its permission sets. `security-catalog-overlays`, `packageless-overlays`, `stored-forms` and `stored-references` found nothing to do.

`plan`, `apply`, `unmapped-columns`, `security-catalog-overlays`, `packageless-overlays`, `stored-forms`, `protocol`, `stored-references`, `stored-references bind` and `organization-ownership --apply` now register the installed apps from the install ledger under `OS_HOME`, as the served boot does, and write nothing to it. Every run prints the directory it read and the apps it found there. Run them with the `OS_HOME` the deployment runs with: the database does not record which apps are installed, so a run with another home finds none and cannot tell.

**`plan` and `apply` now cover the installed apps' own tables.** A missing table or column is planned and created, and a change the app declares is applied as for your own tables. A leftover column there (one the app no longer declares) is listed with the app's name and kept: `apply` does not drop it, with `--allow-destructive` either.

**An installed app this release cannot load is named**, with the reason, and the command says that its answer is incomplete instead of "nothing to do" or "in sync". Exit codes are unchanged.

`--json` gains `installedPackages` on these commands: the directory read (`ledger`), the packages read (`read`) and the ones that could not be (`notRead`, each with `file`, `id`, `version`, `reason` and `message`), or `null` where no install record was looked at. `plan` and `apply` gain `keptInstalledColumns` (`table`, `column`, `package`, `version`), which are in neither `changes`, `applied` nor `skipped`. `apply` answers `in_sync_partial` instead of `in_sync` while an installed app could not be read.
