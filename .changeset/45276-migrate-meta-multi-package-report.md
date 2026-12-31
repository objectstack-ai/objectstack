---
"@objectstack/cli": patch
---

fix(cli): `os migrate meta` reports what is left to change in an app of several packages

Clause-②: no
Metadata-protocol: none

On a stack composed with `composeStacks([…], { manifest: 'preserve' })`, `os migrate meta` ended with exit 1 and "Release artifact `packages[0]` is not a package entry" as soon as one package needed a change by hand. It printed no report, named only the first such package, and `--write` wrote nothing. An app whose parent and child objects are in different packages met this on the way from 19.0 to 19.1, on `relatedList: 'primary'`.

The command now prints the report that an app of one package gets: the edits it applies, every refusal left, in every package, and the notes. `--json` answers the same payload, and `--write` writes the edits it can prove.

Nothing to migrate.
