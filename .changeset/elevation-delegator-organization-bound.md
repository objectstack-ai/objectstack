---
'@objectstack/plugin-security': patch
---

fix(plugin-security): an app-authored elevation on behalf of a delegator is bounded by the delegator's organization reach as well as the caller's

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no export changes shape. What moves is the answer a data operation gets under an action body's or a system hook's elevation whose envelope acts on behalf of a delegator: no stored row, registry key or authored value changes, so there is nothing for a migration to rewrite and no tombstone. -->

The rule: app-authored elevation (an action body, a hook that runs as system, `ctx.api.sudo()`) under an on-behalf-of envelope is bounded by the delegator's organization reach as well as the caller's (ADR-0090 D10), as the same operation through the plain door is.

**BREAKING** for an action body or a system hook whose caller's envelope acts on behalf of a delegator (`onBehalfOf.userId`) and holds organizations the delegator does not.

- FROM: such an elevation was judged by the caller's organization wall alone.
- TO:
  - its reads, predicate writes, by-id writes and inserts are judged by the intersection of the caller's and the delegator's organization walls: a read answers only rows both admit, a predicate write matches only those rows, a by-id write of a row outside them answers `404 RECORD_NOT_FOUND`, and an insert, or a write whose data or tenant options name an organization outside them, is refused with `403 PERMISSION_DENIED`;
  - an insert's tenant keys are judged every one, the keys a before-hook sets included;
  - a delegator who does not exist, or who is not a member of the caller's active organization, refuses the operation with `403 PERMISSION_DENIED`, every verb, with the refusals the plain door gives.
- Unchanged: an elevation whose caller acts for nobody, an agent acting for its own user (`userId` equal to `onBehalfOf.userId`), system work that runs for no caller, and the plain door.
- The fix, if an elevation is refused: run it for a caller whose organizations the delegator's memberships back, or in an active organization the delegator is a member of.
