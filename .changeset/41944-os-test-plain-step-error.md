---
'@objectstack/core': patch
'@objectstack/cli': patch
---

fix(core, cli): a failing `os test` scenario prints one plain error line, not a doubled "Error: Error:" prefix and a raw stack

Clause-②: no
Metadata-protocol: none

The runner stored the caught Error object as the scenario and step error, so `os test` printed it as `Error: Error: msg` and dumped the Node stack. It now stores the message string, as the setup and teardown paths already did, and `os test` no longer repeats the step error when it equals the scenario error.
