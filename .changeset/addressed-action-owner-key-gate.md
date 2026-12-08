---
'@objectstack/runtime': patch
---

fix(runtime)!: an addressed action call is judged as the item its resolved owner key names

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no spec key, authorable spelling, accepted value, export, type or stored shape is added, removed or renamed, and no stored row is read or rewritten, so `objectstack migrate meta` has nothing to rewrite. What narrows is which callers an addressed `/actions` call admits: the owner gate judges the invoked declaration by the owner key its resolution picked, so the handler the dispatch reaches answers with the gates of every other declaration that owns it. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id covers the owner gate (not already-registered or registered); and the change is a runtime gate, not an interface, a type, a member or an export (not runtime-interface-only, type-surface-only, runtime-export-retired or runtime-member-retyped). -->

**BREAKING** for a caller of an addressed action route (`POST /api/v1/actions/_env/OBJECT/ACTION`, and the package-addressed form) whose call reaches a handler another declared action owns.

- **The rule.** An addressed action call is judged and run as the item its resolved owner key names — identity by owner key, never by a bare name. The handler its dispatch reaches answers with the `requiredPermissions` and activation switch of every other declaration that owns it (ADR-0066 D4).
- **What is refused.** A caller that owning declaration refuses gets its `403 PERMISSION_DENIED` (or `409 ACTION_DISABLED`), and the call runs nothing.
- **Unchanged.** The bare route, a call whose resolved item owns the handler it reaches, and every caller the owning declaration admits.
- **The fix.** Grant the caller the owning action's `requiredPermissions`, or address the item that owns the handler.
