---
'@objectstack/cli': patch
---

fix(cli)!: an `os migrate` write that would lose or misplace an installed app's data is refused while that app cannot be read

Clause-②: yes (narrowing)
Metadata-protocol: none

**BREAKING** An app installed on the deployment that this release cannot load (built for another protocol major, refused by the engine, or with an unreadable install record) was named and the command went on. These runs now stop, write nothing and exit `1`:

- `os migrate apply --allow-destructive`, when the plan holds a destructive change (`message: refused_installed_packages_not_read`). The fields the app adds to another table are kept by its install record, but a record that cannot be parsed names none, and a change the app made to an existing field is not known while it is unread. `os migrate plan` no longer offers `--allow-destructive` for such a change.
- `os migrate packageless-overlays --apply` and `os migrate stored-references bind` (`error: installed_packages_not_read`).
- `os migrate protocol --to 19`, preview and `--apply`, when a stored form that would move or be removed belongs to the app, by the names in its install record; or, when the record itself cannot be read, when a form would become the environment's own. `canSwitch` is `false` and `formsOfUnreadPackages` lists the forms, in `os migrate stored-forms --json` too. A row already in the app's `.custom` package used to pass the preview and fail on `--apply`.

`os migrate security-catalog-overlays` does its work and exits `1` instead of `0` while an installed app is unread: exit `0` says that the cold boot refuses nothing, which is not known then. A script that runs these commands with an installed app this release cannot load now sees exit `1`.

Every other run, plain `os migrate apply` included, goes on and names the app as before.

**What to do:** install a version of the app that this release loads. Before the switch to protocol 19, when no server of the new release starts on the deployment's database, install it through a server on an empty database with the deployment's `OS_HOME`: the steps are in the CLI documentation, under "When this release cannot load an installed app".

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what narrows is the answer of four `os migrate` writes on a deployment with an installed app this release cannot load, and the way on is another version of that app, which no metadata migration can write -->
