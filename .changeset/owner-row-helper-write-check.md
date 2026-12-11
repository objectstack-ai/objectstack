---
'@objectstack/spec': minor
---

fix(spec): the owner-row helper judges the row a write leaves

Clause-②: no
Metadata-protocol: semantic

`RLS.ownerPolicy(object, ownerField)` now declares a `check` equal to its `using` (`ownerField == current_user.id`): every row an insert or an update writes must still name the caller in the owner column. Where the applicable policies' write check is the helper's, a caller cannot hand a row they own to another user.

The bound: declared checks decide, OR-combined (`check` in the RLS protocol). Beside a policy that declares its own `check`, that check still admits what it declares. `RLS.allowAllPolicy` admits every row for the positions it names (below). `RLS.tenantPolicy` admits every row that stays in the caller's organization, so a set carrying both the owner and the tenant helper still admits a move to another member of the same organization.

`RLS.allowAllPolicy(object, positions)` now declares an always-true `check` beside its always-true `using`, so the positions it names keep writing every row beside the owner helper.

What stops being admitted. Where the caller holds a set carrying the owner helper on an object, an update that something other than a declared `check` admitted is now held to the owner check, so the row as written must name the caller:

- record access, such as an `edit` share;
- the edit grant of a `public_read_write` object;
- Modify All, on an object where it does not bypass the write check (not `private` by access default, tenancy on);
- a sibling policy that declares no `check` (a `using`-only `update` or `all` policy that widens writes);
- the platform's ownership floor (the row's creator).

Remedy: give the sibling a `check` of its own; the declared checks OR-combine. Record access, the open model and Modify All have no policy to carry one: a set that must keep those writes writes the owner policy without `check`, which gives back the hand-off this closes.

Stored sets: a permission set built from the earlier helper and stored keeps the earlier shape, with no `check`, until it is rebuilt from this helper and republished. The rule holds for it from then.

A policy spread from the owner helper onto `select` or `delete` is now refused at parse (those operations refuse a `check`; the refusal names the `check` path). Drop `check` with the operation:

FROM `{ ...RLS.ownerPolicy('note', 'created_by'), operation: 'select' }`
TO `const { check, ...ownerScope } = RLS.ownerPolicy('note', 'created_by')`, then `{ ...ownerScope, operation: 'select' }`
