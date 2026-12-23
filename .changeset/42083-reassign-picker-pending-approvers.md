---
'@objectstack/spec': minor
'@objectstack/plugin-approvals': minor
'@objectstack/lint': minor
'@object-ui/fields': minor
---

feat(spec,approvals,lint,console): a `notIn` lookup filter may read a list off the record, and the Reassign picker no longer offers a person who is already a pending approver

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up owed — skills/objectstack-data/rules/field-types.md, skills/objectstack-ui/rules/actions.md

The approval request row now serves `viewer.reassign_refused_user_ids`: every user id the reassign door refuses as a target for this viewer. It holds each person already waiting on the request, and the submitter where `viewer.reassign_refused_user_id` names them; it is empty once the request is no longer pending. The Reassign action's picker leaves all of them out. The door's refusals are unchanged, and `viewer.reassign_refused_user_id` is still served as before.

Two declarations widen to carry it, on `FieldSchema.lookupFilters` and `ActionParamSchema.lookupFilters` alike, and on `attachedOnRead`:

- A `{ $record: 'path' }` value now pairs with `notIn` as well, where the path names a list: a multi-valued field, or an `attachedOnRead` leaf declared as a list. The picker leaves out every candidate the list holds. An empty list leaves the entry out. `in` still takes no reference, and `orEmpty` still pairs only with the six one-value operators.
- An `attachedOnRead` leaf may be declared `'tags'`, a list of text values, beside the four one-value types.

```ts
params: [
  {
    field: 'submitter_id',
    name: 'to',
    lookupFilters: [
      { field: 'id', operator: 'notIn', value: { $record: 'viewer.reassign_refused_user_ids' } },
    ],
  },
],
```

`os validate` checks the pairing: a list under a one-value operator is refused, as before, and so is one value under `notIn`. For an action param it now reads the declared type of an `attachedOnRead` leaf too. Nothing to migrate.
