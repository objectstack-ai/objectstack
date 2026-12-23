---
'@objectstack/spec': minor
'@objectstack/plugin-approvals': minor
'@objectstack/platform-objects': minor
'@object-ui/fields': minor
'@object-ui/types': minor
---

feat(spec,approvals,console): an action param may declare its own `lookupFilters`, and the Reassign and Set manager pickers no longer offer a person the server refuses

Clause-②: yes
Metadata-protocol: added
Skills-docs: follow-up owed — skills/objectstack-ui/rules/actions.md, skills/objectstack-data/rules/field-types.md

An action param may now declare `lookupFilters`, the entry shape of `FieldSchema.lookupFilters` (`{ field, operator, value, orEmpty }`). On a field-backed param the entries apply after the borrowed field's own, so a param narrows the picker it borrows and never widens it. A `{ $record: 'path' }` value reads the one row the action's dialog was opened on (a record page's header or a list row), as the server served it, so the path may also name a leaf of the object's `attachedOnRead` block (such as `viewer.reassign_refused_user_ids`). With no single row (a bulk action) or an empty value, the entry is left out. The key is refused on a param that draws no picker (a `type` other than `lookup`, `master_detail`, `user` or `tree`, or an inline param with no `type`).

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

The approval request row now serves `viewer.reassign_refused_user_id`: the submitter's user id when the step sets `excludeSubmitter`, or when the viewer may reassign only through the administrator override; `null` otherwise. The Reassign action's picker filters on `viewer.reassign_refused_user_ids`, the list that holds that person and everyone already waiting on the request, so it no longer offers a person the reassign door refuses, and still offers the submitter where the door accepts them. The Set manager action's picker leaves out the user being edited. The door's refusals are unchanged; the pickers only stop offering what they refuse.

New export from `@objectstack/spec/data`: `LookupFilterEntrySchema` with its `LookupFilterEntry` and `LookupFilterEntryParsed` types, the one entry schema both `FieldSchema.lookupFilters` and `ActionParamSchema.lookupFilters` use. In `@object-ui/fields`, `resolveActionParams` resolves a param's own entries against the dialog's row and no longer names `lookupFilters` as a resolved-only key; `@object-ui/types`' `ActionParam` admits the key by reference to the spec. Nothing to migrate.
