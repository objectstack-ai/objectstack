---
'@objectstack/cli': patch
---

fix(cli): `os migrate value-shapes` and `files-to-references` read the apps installed on the deployment, and record no verified run while one of them cannot be read

Clause-②: no
Metadata-protocol: none

Both commands now compose the apps installed on the deployment (`os package install`, Setup) as the served boot registers them, with their datasources connected as `os serve` connects them. Their tables are scanned with the rest: before, a value an installed app stored was never read, and `--apply` recorded the deployment as verified anyway, which switched the stricter check on.

While an installed app cannot be read (built for another protocol major, refused by the engine, or with an unreadable install record), a full-scope `--apply` of either command stops before it writes anything, names the app and exits `1` (`--json`: `error: installed_packages_not_read`). So does one whose host config cannot be loaded (`error: host_config_unloadable`), since which apps are installed is not known then. A dry run, and a run narrowed by `--object`, goes on, names the app and says the answer is incomplete. Every `--json` document of both commands carries the `installedPackages` member.

A directory with neither an `objectstack.config.ts` nor a compiled artifact composes no installed app, and both commands refuse to run there as before.

**What to do:** uninstall the app on the release you are running, or install a version of it that this release loads, then run the command again. An install record that cannot be read is repaired, or removed.
