---
'@objectstack/skills': patch
---

docs(skills): the data-hooks reference says a hook condition binds only `record` and `previous`, and which `previous` reads are refused on an insert event

Clause-②: no
Metadata-protocol: none

The `condition` section of `skills/objectstack-data/references/data-hooks.md` and the hooks guide now state what build and publish refuse: a condition that reads any root other than `record` / `previous`, the acting user included (`current_user`, `user`, `ctx.user`; read the user in the hook body as `ctx.user`), and an unguarded `previous.<field>` read on a hook with an insert event (`previous != null && …`, `previous == null || …`, `has(previous.<field>)` and `previous.?<field>.orValue(…)` are safe, `previous.<field> != null` is not a guard). Nothing in the platform changes.
