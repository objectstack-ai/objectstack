---
'@objectstack/skills': patch
---

docs(skills): objectstack-data says a kernel object takes no pair extension

Clause-②: no
Metadata-protocol: none

The `objectstack-data` skill taught that an installed package's object is extended from its paired `.custom` package, with no exception. An `object_extension` item whose target a kernel package owns (a package of scope `system` or `cloud`: `sys_user`, `sys_session`) is refused `400 VALIDATION_ERROR` at `extend` on save, publish and restore, so an agent following the skill wrote metadata the platform refuses.

Trap 3 of `SKILL.md` and § Object Extension Model of `references/examples-objects.md` now name the exception, the refusal, and the route the refusal prescribes: keep the data in an object of your own with a lookup to the kernel object. The reference also says `sys_task` is not a kernel object, since the `sys_` prefix does not decide it. Nothing in the platform changes.
