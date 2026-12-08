---
'@objectstack/runtime': patch
---

fix(runtime)!: an addressed action call is judged as the item its resolved owner key names

Clause-②: no (narrowing)
The admitted call is the removal of a refusal ADR-0066 D4 does not grant: D4 reads "the server rejects the call when the caller lacks the capability" an action declares, and a declaration whose own dispatch never reaches the handler a call runs is not that handler's owner, so its gates do not apply to that call.
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no spec key, authorable spelling, accepted value, export, type or stored shape is added, removed or renamed, and no stored row is read or rewritten, so `objectstack migrate meta` has nothing to rewrite. What changes is which callers an action call admits: the owner gate judges the invoked declaration by the owner key its resolution picked, and counts a declaration as an owner of the dispatched handler only when its own dispatch reaches that handler, so the handler answers with the gates of exactly the other declarations that own it. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id covers the owner gate (not already-registered or registered); and the change is a runtime gate, not an interface, a type, a member or an export (not runtime-interface-only, type-surface-only, runtime-export-retired or runtime-member-retyped). -->

**BREAKING** for a caller of an addressed action route (`POST /api/v1/actions/_env/OBJECT/ACTION`, and the package-addressed form) whose call reaches a handler another declared action owns.

- **The rule.** An addressed action call is judged as the item its resolved owner key names — identity by owner key, never by a bare name. The handler its dispatch reaches answers with the `requiredPermissions` and activation switch of every other declaration that owns it (ADR-0066 D4), and a declaration owns a handler only when its own dispatch — read in the handler listing that dispatch reads — reaches that handler.
- **What is refused.** A caller that owning declaration refuses gets its `403 PERMISSION_DENIED` (or `409 ACTION_DISABLED`), and the call runs nothing.
- **Also admitted.** A call whose handler is reached by no other declaration's own dispatch answers with its resolved item's gates alone, on the addressed routes, the package-addressed routes and the MCP `run_action` qualified call, even where another package's object declares an action of the same name.
- **Unchanged.** Which handler a call's dispatch runs, and every caller the owning declarations admit.
- **The fix.** Grant the caller the owning action's `requiredPermissions`, or address the item that owns the handler.
