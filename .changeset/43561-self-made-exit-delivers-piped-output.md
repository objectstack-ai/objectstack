---
'@objectstack/cli': patch
---

fix(cli): a command that ends itself, or succeeds, delivers its whole output to a pipe

Clause-②: no
Metadata-protocol: none

`os lint` in text mode, and the other commands that call `process.exit()` themselves, could lose the end of a long report on a pipe. Their exit now waits until stdout and stderr have been taken, and keeps its code. A command that succeeds no longer gives its reader 10 seconds in total: a slow reader that keeps reading gets everything and exit 0. A reader that takes nothing for 10 seconds is given up on, and the command then exits non-zero with one line on stderr instead of a "timed out" stack.

`os serve`, `os dev` and `os start` still exit at once, so a stuck log reader does not hold back a stop. A long refusal printed by one of them right before it exits can still lose its end on a pipe.
