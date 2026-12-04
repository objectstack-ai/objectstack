---
'@objectstack/cli': patch
---

fix(cli): `os package export` refuses a package id that is not a single path segment, before writing anything

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) a CLI command's accepted export entries narrow; no metadata key, value or stored row changes, so there is nothing for an upgrader to migrate -->

**BREAKING** (CLI command, no metadata surface): FROM `os package export` writing an entry under any non-empty package id TO each entry's id required to be a package id (reverse-domain, like `com.acme.crm`), its directory one path segment directly inside `--out`, with any other id refused before anything is written.

- Each exported package's directory is one path segment directly inside `--out`. An entry whose id is not a package id is refused, the export exits 1 and nothing is written.
- Every entry is checked before the first directory is made, so the export stays all-or-nothing.
