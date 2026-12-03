---
'@objectstack/skills': patch
---

docs(skills): the upgrade skill says what a refused `--stored --apply` prints

Clause-②: no
Metadata-protocol: none

`skills/objectstack-upgrade/SKILL.md`, trap 3, said a non-TTY `os migrate meta --stored --apply` without `--yes` is refused with `confirmation_required`. The run is refused with exit 1 either way, and only `--json` prints that code; without `--json` the output is a warning that never contains the word. The sentence now says both. The instruction to pass `--yes` is unchanged.

The second spelling of the command in that sentence is shortened to its flags, as the Quickstart already writes it, so the file stays at 9002 bytes.
