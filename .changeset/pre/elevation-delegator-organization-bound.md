---
'@objectstack/plugin-security': patch
---

fix(plugin-security)!: an app-authored elevation on behalf of a delegator is bounded by the delegator's organization reach as well as the caller's

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no export changes shape. What moves is the answer a data operation gets under an action body's or a system hook's elevation whose envelope acts on behalf of a delegator: no stored row, registry key or authored value changes, so there is nothing for a migration to rewrite and no tombstone. -->

The rule: app-authored elevation (an action body, a hook that runs as system, `ctx.api.sudo()`) under an on-behalf-of envelope is bounded by the delegator's organization reach as well as the caller's (ADR-0090 D10), on every verb, as the same operation through the plain door is.

**BREAKING** for an action body or a system hook whose caller's envelope acts on behalf of a delegator (`onBehalfOf.userId`) and holds organizations the delegator does not, or that names a delegator and carries no principal of its own.

- FROM: such an elevation was judged by the caller's organization wall alone, and one that named a delegator with no user of its own was not judged.
- TO:
  - its reads, predicate writes, by-id writes and inserts are judged by the intersection of the caller's and the delegator's organization walls: a read answers only rows both admit, a predicate write matches only those rows, a by-id write of a row outside them answers `404 RECORD_NOT_FOUND`, and an insert, or a write whose data or tenant options name an organization outside them, is refused with `403 PERMISSION_DENIED`, naming the delegator where the delegator's wall is the one that refuses;
  - an insert's tenant keys are judged every one, the keys a before-hook sets included;
  - the recycle bin's `purge(entryId)` and `empty(object)` remove entries in the organizations both walls admit, and its `restore` is refused with `403 PERMISSION_DENIED` where the delegator's wall narrows the caller's;
  - a delegator who does not exist, or who is not a member of the caller's active organization, refuses the operation with `403 PERMISSION_DENIED`, every verb, with the refusals the plain door gives;
  - an envelope that names a delegator and carries no principal of its own (no user, no position, no permission set) is refused with `403 PERMISSION_DENIED`, as the plain door refuses that context.
- Unchanged: an elevation whose caller acts for nobody, system work that runs for no caller, and the plain door. An agent acting for its own user (`userId` equal to `onBehalfOf.userId`) keeps its reach, the recycle bin's verbs included; under elevation it now meets the delegator refusals above (a delegator who does not exist, or who is not a member of the active organization) as it does at the plain door.
- Cost: the delegator is resolved once per operation, beside the caller's own wall, through the grants resolver's cache, without the explanation-only reads.
- The fix, if an elevation is refused: run it for a caller whose organizations the delegator's memberships back, in an active organization the delegator is a member of, and with the caller's own execution context.
