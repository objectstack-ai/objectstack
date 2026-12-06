---
'@objectstack/plugin-security': patch
'@objectstack/objectql': patch
---

fix(plugin-security): a write's tenant options never reach past the caller's organization wall

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no metadata an author writes changes; a write is refused only where its option bag asks for an organization outside the caller's own wall, so there is nothing stored for an upgrader to migrate -->

Who sees it: a non-system write (insert, update, delete, purge) on a tenant-scoped object under a walled tenancy posture (`isolated`, `group`), whose option bag carries `tenantId` or `tenantIds`, whether the caller passed them or a before-hook set them.

- The option bag, as the write's before-hooks leave it, is held to the caller's organization wall (ADR-0095 D1) where the engine builds the driver's options: the caller's own Layer 0 for the operation, intersected with the delegator's for an on-behalf-of write. Keys inside the wall pass as before.
- On an insert, every key the bag carries is held to that wall, the active organization and, under `group`, the caller's memberships included: an on-behalf-of insert lands only in an organization the delegator's membership also backs. On an update, a delete or a purge, a key is held to it where it asks beyond the scope the engine projects for that write: on a predicate write, the wall's recorded verdict for the predicate, intersected with the delegator's for an on-behalf-of write; on a by-id write, the caller's active organization (under `group`, its memberships).
- A key that names an organization outside the wall, or clears the scope (`null`, `''`, a value that is not an organization id), refuses the whole write with `403 PERMISSION_DENIED` before the driver is handed the bag. It is refused, never narrowed.
- Not reached: system contexts (an app-authored elevation keeps its own wall, unchanged), a platform operator on a posture-permitting object, objects outside the tenancy machinery, and the `single` posture. A write that sets no tenant option is unchanged. A caller the wall denies is answered as before, except that a predicate delete naming a tenant key is refused with `403 PERMISSION_DENIED`, where without one it matches nothing.
- `@objectstack/objectql`: a check on `OperationContext.driverTenantScopeCheck` may opt in (`judgesEveryExplicitKey: true`) to be asked about every explicit tenant key on an insert's landing; every other build, and every check that does not opt in, is asked as before. The docblock names the ordinary write as a second installer.

**BREAKING** for a non-system caller whose write's option bag names an organization outside its organization wall, or clears the scope: it answers `403 PERMISSION_DENIED` and writes nothing. For an on-behalf-of insert, predicate update or predicate delete, the wall is the delegator's as well as the caller's.
The fix for a caller: keep a write's `tenantId` / `tenantIds` inside the caller's organizations, or leave them unset so the write lands in the active organization.
