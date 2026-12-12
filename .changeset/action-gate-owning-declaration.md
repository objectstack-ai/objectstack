---
'@objectstack/runtime': patch
---

fix(runtime)!: an action's gate is judged by the declaration that owns the handler that runs

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes and no stored row is rewritten; what narrows is which callers an action call admits, and a refused call has no rewritten form -->

An action call now also answers with the `requiredPermissions` and activation switch of an installed package's declaration that owns the handler the call runs. A package's declaration is taken for the addressed one only when the addressed declaration is that package's own. A declaration that does not own the handler the call runs does not gate it. A disabled package's declaration answers no call, so it owns no handler that is another package's own code; a shared handler (host code, a plugin), its own package's handler and an override customizing that handler stay gated by it.

**BREAKING**: a call that the declaration owning the handler refuses answers `403 PERMISSION_DENIED` (or `409 ACTION_DISABLED`), and the handler does not run. A caller that the owning declaration admits runs the call as before.
