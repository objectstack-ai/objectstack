---
'@objectstack/cli': patch
---

fix(cli)!: `os migrate value-shapes` and `files-to-references` read the apps installed on the deployment, and record no verified run while one of them cannot be read

Clause-②: yes (narrowing)
Metadata-protocol: none

Both commands now compose the apps installed on the deployment (`os package install`, Setup) as the served boot registers them, with their datasources connected as `os serve` connects them. Their tables are scanned with the rest: before, a value an installed app stored was never read, and `--apply` recorded the deployment as verified anyway, which switched the stricter check on.

**BREAKING** While an installed app cannot be read (built for another protocol major, refused by the engine, or with an unreadable install record), a full-scope `--apply` of either command stops before it writes anything, names the app and exits `1` (`--json`: `error: installed_packages_not_read`). So does one whose host config cannot be loaded (`error: host_config_unloadable`), since which apps are installed is not known then. A dry run, and a run narrowed by `--object`, goes on, names the app (or says the host config could not be loaded), says the answer is incomplete and does not suggest `--apply`. Every `--json` document of both commands carries the `installedPackages` member, and the `incomplete` member: the error a full-scope `--apply` is refused with on that deployment, or `null`.

A directory with neither an `objectstack.config.ts` nor a compiled artifact composes no installed app, and both commands refuse to run there as before.

**What to do:** uninstall the app on the release you are running, or install a version of it that this release loads, then run the command again. An install record that cannot be read is repaired, or removed. When the refusal is `host_config_unloadable`, fix the error the host config reports so that it loads, then run the command again. A script that runs either command with `--apply` on such a deployment now sees exit `1`.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what narrows is the answer of a full-scope `--apply` of `os migrate value-shapes` and `os migrate files-to-references` on a deployment with an installed app this release cannot load, or whose host config cannot be loaded, and the way on is another version of that app or a loadable config, which no metadata migration can write -->
