---
'@objectstack/cli': patch
---

fix(cli)!: an `os migrate` write that would lose or misplace an installed app's data is refused while that app cannot be read

Clause-②: yes (narrowing)
Metadata-protocol: none

**BREAKING** An app installed on the deployment that this release cannot load (built for another protocol major, refused by the engine, or with an unreadable install record) was named and the command went on. These runs now stop, write nothing and exit `1`:

- `os migrate apply --allow-destructive`, when the plan holds a destructive change (`message: refused_installed_packages_not_read`). The fields the app adds to another table are kept by its install record, but a record that cannot be parsed names none, and a change the app made to an existing field is not known while it is unread. `os migrate plan` no longer offers `--allow-destructive` for such a change.
- `os migrate packageless-overlays --apply` and `os migrate stored-references bind` (`error: installed_packages_not_read`). Both first read the installed apps on a boot that writes nothing, so a refused run creates no table or column either.
- `os migrate protocol --to 19`, preview and `--apply`, while a stored form it would move or remove may be the app's: one whose name the app's install record ships; one stored for the app, or for another package this run does not know; one it would remove, which an action of the app may open; and, when the record itself cannot be read, one that would become the environment's own. `canSwitch` is `false` and `formsOfUnreadPackages` lists the forms, in `os migrate stored-forms --json` too.

`os migrate security-catalog-overlays` exits `1` instead of `0` while an installed app is unread: exit `0` says that the cold boot refuses nothing, which is not known then. Its `--apply` no longer deletes a permission set stored for a package it does not know, which may be the unread app's own. Such a row is reported with `outcome: kept` and counted in the new `kept` member. A script that runs these commands with an installed app this release cannot load now sees exit `1`.

Every other run, plain `os migrate apply` included, goes on and names the app as before.

**What to do:** uninstall the app on the release you are running, or install a version of it that this release loads. An install record that cannot be read is repaired, or removed. Before the switch to protocol 19, when no server of the new release starts on the deployment's database, install the new version through a server on an empty database and a copy of the install ledger: the steps are in the CLI documentation, under "When this release cannot load an installed app".

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what narrows is the answer of a few `os migrate` runs on a deployment with an installed app this release cannot load, and the way on is another version of that app, which no metadata migration can write -->
