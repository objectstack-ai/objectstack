---
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
'@objectstack/spec': patch
'@objectstack/core': patch
---

fix(security): the exemption of a `set_null` clear belongs to that one write

Clause-②: yes (narrowing)
Metadata-protocol: none

Deleting a record empties the `set_null` links that point at it, and the person needs no edit right on the record that holds such a link. A write that an app hook makes during that clearing gains nothing from it: it is authorized as an ordinary write of the person, and its own hooks do not receive `ctx.referentialFieldClear`, which says of one write that it is the clear.

**BREAKING** a hook whose write goes beyond what the person may do is refused, and the delete with it. A hook that has to write such a record declares `runAs: 'system'`.

`OperationContext.referentialClear`, which a middleware reads, now also carries `kind` (`clear` for the delete, `relink` for a restore from the recycle bin) and the `value` the engine wrote.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key is added, removed or re-shaped, and no stored metadata has to be rewritten: the rule is about which write of a delete is the platform's own. -->
