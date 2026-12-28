---
"@objectstack/spec": minor
"@objectstack/lint": minor
"@objectstack/plugin-sharing": minor
"@objectstack/rest": patch
"@objectstack/client": patch
---

feat(sharing)!: one sharing rule shares each record with the business unit the record names

Clause-②: yes (narrowing)
Metadata-protocol: added
Skills-docs: updated here — the three ADR-0169 D6 documentation pages; skills text follows in #46449

<!-- adr-0087: not-required (no-migration-prescription) the one authorable key is added, none is removed or re-shaped and no stored row is converted; what narrows is which updates of a record are accepted, and the remedy is one option where a hook is registered in code -->

An application with forty business units wrote forty sharing rules to let each unit see its own orders. One rule does it now. It names the field of the record that holds the unit, and says how far below that unit it reaches:

```ts
defineSharingRule({
  type: 'criteria',
  name: 'orders_with_their_unit',
  object: 'crm_order',
  condition: 'record.status != "cancelled"',
  sharedWith: { type: 'field', value: 'owning_unit', expandAs: 'unit_and_subordinates' },
  accessLevel: 'read',
});
```

- `expandAs: 'business_unit'` reaches the members of the unit in the field, `'unit_and_subordinates'` those of the units below it too. Neither reaches the units above. A record whose field is empty is shared with nobody by the rule. When the unit of a record changes, the access moves in the same save.
- The field is a lookup or a master-detail to `sys_business_unit` that holds one value and that the application declares. **Whoever may write that field chooses who sees the record**, so protect it with its own write permission. A column the platform adds, and a field of a platform object, are refused.
- The key belongs to `type: 'field'` alone. `os validate`, `os build`, `POST /sharing/rules` (`expandAs`), the data API and the pass of a rule judge the field by one function and give one sentence. The new lint rule is `sharing-rule-unit-field-invalid`. On an object with `tenancy.enabled: false`, `org-axis-cross-org-bu-grant` refuses the key as it refuses the two recipient types of the same names. A field that only the recipient of a sharing rule reads, with the key or without, is no longer reported as unused.
- It is served on PostgreSQL, MySQL 8.0.1 or later, and SQLite in a local file, for objects on the default datasource. Elsewhere, hosted environments included for now, the rule is refused when it is saved, and a declared one shares nothing and is named in the log.
- `client.shares.rules.save` takes `expandAs`.

A rule without the key is as it was.

**When you upgrade**

- Create such a rule only after the last server of the earlier release has stopped. Ship a declared one in a version of the app that you install after that.
- If servers of both releases run beside such a rule, for example after a step back, its grants may lag behind a change of a record. The start of a server of this release settles them, and they stay settled from the first start after the last earlier server has stopped.
- While both run, change, switch and delete such a rule only through a server of this release. Through the earlier one, a record can stay shared after the rule stopped giving it: usually for some minutes, and until the next start of a server of this release where no job service runs, or where the rule was deleted while a pass of it was owed.

**BREAKING: what changes for saves of an object that declares such a field** (a lookup or a master-detail to `sys_business_unit` with one value), with a rule on it or not. FROM: `registerHook('beforeUpdate', handler, { object })` in code, where the handler sets that field. TO: `registerHook('beforeUpdate', handler, { object, requireTransaction: 'savepoint' })`.

- An update that carries the field, or the organization of the record, runs in one transaction with its hooks and the grant, also inside a transaction that is already open. If the old grant cannot be withdrawn, the update fails. It waits up to 10 seconds while a rule on the object is being written, or while the write of one waits for its turn.
- An update to which a hook registered in code, or a middleware, gives the field is refused until that hook is registered with `requireTransaction: 'savepoint'`. Every update of the object then runs in a transaction and pays for it. A hook an app declares in its metadata needs nothing.
- Every other save is settled right after the write and does not fail for it. If settling fails, a record that no longer meets the condition of a rule can stay shared until the platform has caught up: usually some minutes, with no fixed bound, and until the next start if the server stopped before that.
- An update by condition that matches more than 10,000 rows is refused, also on an object that had no update hook before.
- Where a call of `updateEach` carries the field, a refused entry inside a caller's transaction undoes the whole call.
- Deleting a business unit updates each record that names it, one by one, in this way, and fails if one of them does.

**What changes for writes of a rule**

- A write of such a rule waits up to 60 seconds, at the default limits, for the transactions that have written a record of the object. Behind a longer one, such as a large batch saved as one transaction, it fails with an error that says to try again.
- Inside a transaction that is already open, a refused write of such a rule, or of its switch, now leaves the rule and its grants as they were. For that, the hooks of `sys_sharing_rule` and of `sys_metadata_activation` run in a savepoint there, so what another hook of these objects wrote for a refused write is undone with it.
