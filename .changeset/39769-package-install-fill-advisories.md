---
'@objectstack/cli': patch
---

fix(cli): `os package install` prints the stored-expression fill advisories the install answer carries

Clause-②: no
Metadata-protocol: none

Who sees it: an operator installing or upgrading a package from the command line, where the version adds or changes a stored computed field over existing rows.

- **Before:** the install-local answer's `advisories` (`stored-expression-filled`, `stored-expression-fill-incomplete`, one per field) was dropped; the command printed only that the package was installed.
- **Now:** after the install summary, each advisory prints on one line with its rule and message (the field, the rows written and the rows left), a filled field as information and an unfinished fill as a warning, then its hint (for an unfinished fill, the `os migrate stored-expressions` command that fills the rest). An answer without the list prints nothing new, and the exit code is unchanged.
