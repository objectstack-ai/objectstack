---
'@objectstack/cli': patch
---

fix(cli)!: eight `os migrate` commands read the apps installed on the deployment, and never answer "nothing to do" while one of them cannot be read

Clause-②: yes (narrowing)
Metadata-protocol: none

`os migrate blank-multi-values`, `blank-single-values`, `option-codes`, `text-scalars`, `summary-nulls`, `stored-expressions`, `duplicates` and `multi-value-columns` now compose the apps installed on the deployment (`os package install`, Setup) as the served boot registers them, with their datasources connected as `os serve` connects them. Their tables are walked with the rest: before, a whole-deployment run left them out and could answer "nothing to clean", "nothing to rewrite" or "nothing to backfill" while an installed app's table still held the old shape.

While an installed app cannot be read (built for another protocol major, refused by the engine, or with an unreadable install record), or the host config exists and cannot be loaded, each command goes on over what loads, names the app (or says the host config could not be loaded), and ends with an answer that says it is incomplete in place of "nothing to do". Nothing is refused: none of these commands records a flag, and rewriting the rows it can read loses nothing of an unread app. Every result document of the seven commands with `--json`, and the `duplicates` report, carries `installedPackages` (what the boot read of the install ledger) and `incomplete`: `installed_packages_not_read`, `host_config_unloadable`, or `null` when the run covered the whole deployment.

An `--apply` run of the six commands that rewrite rows boots with its schema work held back and runs it before the first write, as `os migrate apply` does: only such a boot hands an installed app's objects to their driver, and without it a JSON column of theirs read back as stored text, so an empty list stored as `'[]'` was not found.

**BREAKING** The `duplicates` report is `reportVersion: 3`: it gains the `installedPackages` and `incomplete` members, and a consumer that validates the document strictly against version 2 rejects it. The `--apply` run of the rewriting commands now writes to the tables of every installed app that loads, which it never touched before. An empty `duplicates` list, or a run that found nothing, is a clean answer only where `incomplete` is `null`.

**What to do:** read `incomplete` before treating a run as clean. When it is `installed_packages_not_read`, uninstall the app on the release you are running, or install a version of it that this release loads, then run the command again; an install record that cannot be read is repaired, or removed. When it is `host_config_unloadable`, fix the error the host config reports so that it loads, then run the command again. A consumer of the `duplicates` report accepts `reportVersion: 3`.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, public export or stored row changes; what changes is what eight `os migrate` commands read on a deployment with installed apps, the answer they give while one cannot be read or the host config cannot be loaded, and the version of the `duplicates` report, none of which a metadata migration can write -->
