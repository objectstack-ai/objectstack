---
'@objectstack/cli': patch
'@objectstack/cloud-connection': patch
---

fix(cli): `os migrate record-depth` reads the packages installed on the deployment, and names the ones it could not read

Clause-②: yes
Metadata-protocol: none

`os migrate record-depth` composed the deployment without the packages installed on it (`os package install`, Setup), so it did not know the permission sets they bring and could end with `Nobody's reach changes` where an installed app's people do change. It now registers them as the served boot does, from the install records under `OS_HOME` (or, where no ledger is there yet, the project's own `.objectstack/installed-packages`), and lists what their permission sets change. It writes no record and copies none. Every run prints the directory it read; when no package is there, it says to run the check with the `OS_HOME` the deployment runs with, which `os start` prints as `Home`.

An installed package the release would not load is named with the reason: one built for another protocol major, one whose metadata was refused, or an install record that cannot be read. The command then says that the list is incomplete, and no longer answers "nobody". The exit status is unchanged: `0` when the list was made.

`--json` gains `installedPackages`: the directory read (`ledger`), the packages read (`read`) and the ones that were not (`notRead`, each with `file`, `id`, `version`, `reason` and `message`). It is `null` where the composition cannot install packages. `notCovered` names the latter too.

`@objectstack/cloud-connection`: `MarketplaceInstallLocalPlugin.registerInstalledPackagesForReading(ctx)` registers the install ledger on a boot that only reads the deployment, and `LocalManifestSource.listWithoutAdopting()` lists what the next boot would load without copying an earlier ledger.
