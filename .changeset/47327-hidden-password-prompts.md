---
'@objectstack/cli': patch
---

Clause-②: no
Metadata-protocol: none

`os register` and `os cloud login` accept a password pasted with its Enter at once. The hidden prompt took the whole paste for one character and waited for an Enter that had already come. The terminal also no longer shows a password pasted right as the prompt appears. Both commands now use the same prompt as `os login`, which already did this.
