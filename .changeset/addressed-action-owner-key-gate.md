---
'@objectstack/runtime': patch
'@objectstack/objectql': patch
---

fix(runtime)!: an addressed action call is judged as the item its resolved owner key names

Clause-②: no (narrowing)
The admitted call is the removal of a refusal ADR-0066 D4 does not grant: D4 reads "the server rejects the call when the caller lacks the capability" an action declares, and a declaration whose own dispatch never reaches the handler a call runs is not that handler's owner, so its gates do not apply to that call.
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no spec key, authorable spelling, accepted value, export, type or stored shape is added, removed or renamed, and no stored row is read or rewritten, so `objectstack migrate meta` has nothing to rewrite. What changes is which callers an action call admits: the owner gate judges the invoked declaration by the owner key its resolution picked, and counts a declaration as an owner of the dispatched handler only when its own dispatch reaches that handler, so the handler answers with the gates of exactly the other declarations that own it; the engine's unqualified handler listing reports, per key, the handler its unqualified dispatch runs, with the same keys and row shape. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id covers the owner gate (not already-registered or registered); and the change is a runtime gate, not an interface, a type, a member or an export (not runtime-interface-only, type-surface-only, runtime-export-retired or runtime-member-retyped). -->

**BREAKING** for a caller of an action call on any route — the bare `POST /api/v1/actions/OBJECT/ACTION`, the addressed `POST /api/v1/actions/_env/OBJECT/ACTION`, the package-addressed form and the MCP `run_action` call — whose call reaches a handler another declared action owns.

- **The rule.** An addressed action call is judged as the item its resolved owner key names — identity by owner key, never by a bare name. On every route, the handler a call's dispatch reaches answers with the `requiredPermissions` and activation switch of every other declaration that owns it (ADR-0066 D4), and a declaration owns a handler exactly when its own dispatch — read in the handler listing that dispatch reads: the unqualified one, or its own package's — reaches that same handler. A call that names no package is therefore also gated by a declaration whose own package's dispatch reaches the handler that call runs.
- **What is refused.** A caller that owning declaration refuses gets its `403 PERMISSION_DENIED` (or `409 ACTION_DISABLED`), and the call runs nothing.
- **Also admitted.** A call whose handler is reached by no other declaration's own dispatch answers with its resolved item's gates alone, on the addressed routes, the package-addressed routes and the MCP `run_action` qualified call, even where another package's object declares an action of the same name.
- **The handler listing.** `ObjectQL#listRegisteredActions()` with no package reports, per key, the handler a call that names no package runs — the engine's own unqualified resolution — so a disabled package's handler held under a key while an enabled owner remains is reported as that owner's. Keys are unchanged.
- **Unchanged.** Which handler a call's dispatch runs, and every caller the owning declarations admit.
- **The fix.** Grant the caller the owning action's `requiredPermissions`, or address the item that owns the handler.
