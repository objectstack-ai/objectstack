---
"@objectstack/objectql": patch
---

fix(objectql)!: a switched-off package's object hooks do not run

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, no export changes shape, and no stored row changes. What moves is whether a bound hook runs under a reversible package state, so there is nothing for a migration to rewrite. -->

**BREAKING** for an environment where a package that holds an object hook is switched off: that hook no longer runs. Before, `PATCH /api/v1/packages/ID/disable` stopped the package's flows and hid its objects, and its hooks kept running on every write, also after a restart.

What stops while the package is off:

- The hooks the package ships and the hooks saved in it, `before*` and `after*`, on its own objects and on another package's.
- For every writer: a request, a flow, an action, and code that runs inside the server.
- What such a hook does: a check it makes is not made, a value it sets is not set, a record it writes is not written. A write it would have refused is stored.

What does not stop:

- Another package's hook, one of the same name included. An app's `.custom` package is a package of its own, with its own switch.
- A hook that no package holds, and a hook a plugin registers in code.
- The write itself. A write from inside the server to a switched-off module's own object still lands, without the module's hooks.

**Check on upgrade.** `GET /api/v1/packages` shows which packages are off. If you relied on a hook of one of them, switch the package on: `PATCH /api/v1/packages/ID/enable`. Its hooks run from the next write, with no restart. Records written while it was off are not run through them.
