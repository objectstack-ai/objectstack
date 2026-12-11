---
'@objectstack/runtime': patch
---

fix(runtime)!: an action's gate is judged by the declaration that owns the handler that runs

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes and no stored row is rewritten; what narrows is which callers an action call admits, and a refused call has no rewritten form -->

An action call now also answers with the `requiredPermissions` and activation switch of every other declaration that owns the handler the call runs, whichever holder (an installed package, or the environment) declares it under the same object and name. A declaration of one holder is never taken for another holder's declaration of the same name.

**BREAKING** for a call that the declaration owning the handler refuses: it ran that handler; it now answers `403 PERMISSION_DENIED` (or `409 ACTION_DISABLED`), and the handler does not run. A caller that the owning declaration admits runs the call as before.
