---
'@objectstack/cli': patch
---

fix(cli): `os package export` refuses a package id that is not a single path segment, before writing anything

Clause-②: no
Metadata-protocol: none

- Each exported package's directory is one path segment directly inside `--out`. An entry whose id is not a package id (reverse-domain, like `com.acme.crm`) is refused, the export exits 1 and nothing is written.
- Every entry is checked before the first directory is made, so the export stays all-or-nothing.
