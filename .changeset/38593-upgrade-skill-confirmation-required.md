---
'@objectstack/skills': patch
---

docs(skills): the upgrade skill says what a refused `--stored --apply` prints

Clause-②: no
Metadata-protocol: none

`skills/objectstack-upgrade/SKILL.md`, trap 3, said a non-TTY `os migrate meta --stored --apply` without `--yes` is refused with `confirmation_required`. Such a run exits 1 with or without `--json`, and only `--json` prints that code; without `--json` the output is a warning that does not contain the word. The sentence now reads: without `--yes` any non-TTY exits 1; `--json` says `confirmation_required`. The instruction to pass `--yes` is unchanged.

The file grows from 8996 to 9001 bytes, inside its token ceiling, which is not raised.
