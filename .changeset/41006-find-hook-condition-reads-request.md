---
'@objectstack/skills': patch
---

docs(skills): the data-hooks reference says a `beforeFind` / `afterFind` hook `condition` reads only the request

Clause-②: no
Metadata-protocol: none

A read event carries no row, so on `beforeFind` / `afterFind` a hook `condition` binds the read's request as `record` and leaves `previous` unbound: only `record.ast` and `record.options` evaluate, and validation accepts them on `object: '*'`, not on a named object. Any other `record.` or `previous` read is refused at validation and publish; decide in the hook body (`ctx.input`, `ctx.user`) or split the read event into its own hook. The data-hooks reference and the hooks guide now say so. Nothing in the platform changes.
