---
"@objectstack/cli": patch
---

fix(cli): `os pull` takes a flow step that changed its type and kept its id

Clause-②: no
Metadata-protocol: none

When a step of a flow was given another type in Studio, nothing of its old settings stayed, and `os pull` left the flow on the server with "every key of this literal is replaced; rewrite it by hand". The pull now empties the settings and writes the new ones in their place, and the rest of the file stays as it is, its comments included. The same holds for any other object of a file whose keys are all replaced. `os migrate meta --write` adds a key below the comments of an object that holds comments alone, which it refused before.
