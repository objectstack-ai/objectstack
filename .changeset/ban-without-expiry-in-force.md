---
'@objectstack/plugin-auth': patch
---

fix(auth): a ban with no expiry is in force until it is lifted

Clause-②: no
Metadata-protocol: none

An administrator's ban that names no expiry now always writes the expiry as empty, so it is in force on every door until an administrator lifts it, whatever expiry an earlier timed ban left on the person's row. A ban that names an expiry still lifts when it passes.
