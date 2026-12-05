---
'@objectstack/cli': patch
---

feat(cli): `os g` prints one hint when the project declares locales other than its source locale

Clause-②: no
Metadata-protocol: none

Who sees it: a developer running `os g <kind>` in a project whose `i18n` block declares more languages than the source language (the blank template and the Starter declare every platform locale).

- After a successful write, `os g` prints one line: the scaffold's labels were written in the source locale only, run `os i18n check` to list what is untranslated, and translations go in the stack's `translations` bundles (`os i18n extract` scaffolds them).
- The declared locales are read the way `os i18n check` reads them: `i18n.supportedLocales`, plus the users' `i18n.defaultLocale` on a stack that also declares `i18n.sourceLocale`, minus the source locale (`sourceLocale`, else `defaultLocale`, else `en`).
- A single-locale project, a project with no `i18n` block, a `--dry-run` and a refused generation print no such line.
- No translation stub is written: coverage counts any string in a bundle as translated, so a stub would hide the gap.
