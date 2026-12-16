---
'@objectstack/spec': patch
'@objectstack/plugin-security': patch
'@object-ui/app-shell': patch
---

feat(security): a position's 能做什么 tab shows field access and system functions

Clause-②: yes (widening)
Metadata-protocol: none

Setup → positions → a position → 能做什么 (What they can do) now shows the two parts the approved mockup draws beside the per-object table:

- **字段 (Fields) column.** For each object, how many fields are restricted for a holder of the position (「N 个受限」 / "N restricted"), or 全部 (All) when none is.
- **系统功能 (System functions) list.** Under the table, each capability the position's permission sets grant, with the sets it comes from. Sets that reach the position through everyone are marked, as in the 来自 (From) column.

Both come from the server's per-position answer (`GET /api/v1/security/positions/:name/object-access`, `ISecurityService.describePositionObjectAccess`). The answer gains two fields, and nothing is removed:

- `objects[].fields`: the object's field mask for these sets, as `{ field, readable, editable }` sorted by field name. It is the permission evaluator's field merge (row-blind) with the object's per-field capability requirements folded in, the same field layer the access explanation reports. A field it does not name follows the object grant.
- `capabilities`: the union of the sets' `systemPermissions` the evaluator reads, as `{ name, grantedBy }`.

The new contract types are `PositionObjectAccessField` and `PositionCapabilityAccess` in `@objectstack/spec/contracts`. Who may read the answer is unchanged (`studio.access` holders and system callers), and authorization itself is unchanged.
