---
'@objectstack/cli': patch
---

fix(cli): a command that fails delivers its whole output to a pipe

Clause-②: no
Metadata-protocol: none

A long report from a command that exits non-zero could lose its end when the output went to a pipe (`os validate | tee report.txt`, a script reading `os migrate meta --write`), with nothing saying so. The `os` entry point now waits until stdout and stderr have been taken before it ends a failed command. Exit codes are unchanged, a closed pipe (`| head -1`) still ends the command at once, and a reader that takes nothing for 10 seconds is no longer waited for.

A command that calls `process.exit()` itself does not pass through this path. `os lint` without `--json` is one: send a long report of a failing run to a file, or read it from `--json`.
