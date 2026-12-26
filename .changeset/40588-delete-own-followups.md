---
'@objectstack/core': patch
'@objectstack/plugin-security': patch
---

fix(security): two follow-ups of `allowDeleteOwn`, in the access preview and in how its driver is found

Clause-②: no
Metadata-protocol: none

- **The access preview.** It left out one kind of change to `allowDeleteOwn`. It lists it now.
- **A legacy `namespace__name` object.** Whether the object's driver can delete by a condition is now asked by the storage name, the name the delete itself is routed by. A `datasourceMapping` rule that matches one spelling and not the other no longer gives the two questions different drivers.

Nothing to migrate.
