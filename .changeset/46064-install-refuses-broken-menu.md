---
'@objectstack/cloud-connection': patch
'@objectstack/objectql': patch
---

fix(cloud-connection)!: a package with a menu entry that saving the app would refuse is no longer installed

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill says what the install door does with a broken menu entry

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted spelling or stored shape changes: the schema is the one a save has always been judged by. What narrows is which packages the install door takes, and nothing that is installed already is read or rewritten. -->

**BREAKING** `POST /api/v1/marketplace/install-local` refuses a package whose app has a navigation entry that fails the app schema, with `422 INVALID_METADATA`. The message names the app and the entry, `error.details.refusals` lists every menu at fault, and nothing is installed or written. A dry run answers the same. Until now such a package was installed and the app was served with the broken entry.

- **Judged:** the `navigation` and `areas` of every app in the package, nested entries included, and the items of its `navigationContributions`. A package with any other fault in an app is installed as before.
- **An unmanaged install** already refused a broken app, but only in the middle of the copy, which it then rolled back. It now refuses before the first write.

Whom this reaches: packages whose artifact was made by hand, and packages built on an older release under a rule that has been tightened since. `os build` refuses such an entry today.

FROM a package with a refused entry TO one that installs: repair the entry the message names, build the package on the current release, and publish it again. An export file (`os package export`) carries contributed menu entries unchecked, so one that holds a refused entry is no longer installed either. Whoever holds such a file exports the author's repaired version, or repairs or removes the named entry in the file's `navigationContributions`. An older version that is installed already goes on running, and it still loads at a restart: only its install, its reinstall and its upgrade to another broken version are refused.

The log now also reports a broken `navigationContributions` entry of an installed package at the start, as `[metadata_spec_invalid]`. It reported only the apps.
