---
'@objectstack/cloud-connection': patch
'@objectstack/cli': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

fix(cloud-connection): installed apps and switched-off packages are in the database every replica shares

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — no published skill says where an install record is kept

- On a database server (PostgreSQL, MySQL or a remote libSQL database) an app installed with `os package install` or in Setup, and a package somebody switched off, are now records of the default database (`sys_package_record`, one row per package). Every server of that database starts with the same apps, and so does a container whose disk is new. Before, both were files under one server's `OS_HOME`: after an install in a maintenance window the other replicas did not have the app, and on a platform that gives a container a new disk nobody had it after the next restart. This holds with one replica too.
- The files under `OS_HOME/installed-packages` stay, as each server's copy of the records, and are brought up to date when it starts. A removed app keeps its row, marked removed, so an old file on another disk does not bring it back. A file the server cannot write or delete is an error in the log that names the app and the directory.
- Nothing to migrate. The first start of this release stores the installs and the switched-off packages it finds under its `OS_HOME`; start the server that holds them first. A record copied into the directory by hand is taken when its install is the later one and the app was not removed since; a file the database held before is an old copy, whatever time it carries.
- `os migrate` and `os audit verify` find the installed apps from a machine that does not have the deployment's `OS_HOME`. Under `--json`, `installedPackages.readFrom` then says where the records came from.
- A start on a new disk no longer reports an installed app's columns as orphaned, and a start pinned to an artifact no longer refuses over them. A project that mounts its own database driver plugin is not covered: there the report runs before the database is connected.
- The refusal of a package change while several replicas are declared (`MULTI_REPLICA_PACKAGE_CHANGE_REFUSED`) no longer asks for one shared directory. Its steps are the same: one replica, the change, then every replica again.
- On a SQLite file, and where a host names its own install directory, the files stay the only record. A switch made on this release is not written to the file an older release reads: after going back to one, switch the package off again.
- For a host that builds its own server: `SharedPackageStatePlugin` (`@objectstack/cloud-connection`) keeps the switches in the shared database, and `FILE_PACKAGE_STATE_STORE` (`@objectstack/runtime`) is the file store it starts from. `os serve` composes the first one unless the host brings a store. A project that mounts its own database driver plugin keeps its switches in the file, and the server logs a warning that says so.
