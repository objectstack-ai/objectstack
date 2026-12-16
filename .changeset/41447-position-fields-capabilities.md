---
'@objectstack/spec': patch
'@objectstack/plugin-security': patch
'@object-ui/app-shell': patch
---

feat(security): a position's 能做什么 tab shows field access and system functions

Clause-②: yes (widening)
Metadata-protocol: none

Setup → positions → a position → 能做什么 (What they can do) now shows the two parts the approved mockup draws beside the per-object table:

- **字段 (Fields) column.** For each object, how many fields a holder of the position is not served whole (「N 个受限」 / "N restricted"), or 全部 (All) when there are none. A field counts when it is hidden, served masked by its masking rule, or locked on an object the position can create or edit.
- **系统功能 (System functions) list.** Under the table, each capability the position's permission sets grant, with the sets it comes from. Sets that reach the position through everyone are marked, as in the 来自 (From) column.

Both come from the server's per-position answer (`GET /api/v1/security/positions/:name/object-access`, `ISecurityService.describePositionObjectAccess`). The answer gains two fields, and nothing is removed:

- `objects[].fields`: the object's fields a holder is not simply served by the object grant, as `{ field, read, editable }` sorted by field name. `read` is `readable`, `masked` (the key is served with its value replaced by the field's masking rule) or `hidden`. The states come from the compositions the access explanation's field layer reads, for a principal holding exactly these sets: the permission evaluator's field merge (row-blind) with per-field capability requirements folded in, the masking rules the read path serves, and computed fields withheld for reading a hidden or masked field on the same record. A computed field withheld only for what it reads through a reference is not reported: that depends on the reader's grants on the other object, which the access explanation reports for a named user. A field not listed follows the object grant.
- `capabilities`: the union of the sets' `systemPermissions` the evaluator reads, as `{ name, grantedBy }`.

The new contract types are `PositionObjectAccessField` and `PositionCapabilityAccess` in `@objectstack/spec/contracts`. Who may read the answer is unchanged (`studio.access` holders and system callers), and authorization itself is unchanged.
