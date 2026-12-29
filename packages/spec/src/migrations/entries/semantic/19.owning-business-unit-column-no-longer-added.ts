// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The D3 entry for #45641: the platform stops adding `owning_business_unit_id`
// to any object (ADR-0117, the 2026-12-25 ruling). No key of the metadata
// protocol is removed, so there is no tombstone, and the name stays free for an
// app's own field. No D2 conversion: whether a reference meant "the unit this
// record belongs to" and deserves a field of the app's own, or can simply go, is
// the author's judgment.
export const entry: SemanticMigration = {
  id: 'owning-business-unit-column-no-longer-added',
  surface:
    'a reference to `owning_business_unit_id` on an object that does not declare a field of that name: in a view column, '
    + 'filter or sort, `searchableFields`, a formula, a validation rule, a hook or flow condition, a seed, a roll-up, a '
    + 'report or dataset, a field permission, a row-level rule of a permission set, the criteria of a sharing rule, a page binding, or app code that reads the field from an API answer. The '
    + 'platform added the column to every object with a user or business-unit owner from 17.0.0 to 19.0.0. The value '
    + "`ownership: 'business_unit'` is retired beside it, under `object-ownership-business-unit-retired`",
  replacement:
    'no reference, where it stood for the department of a record: read that from where the owner of the record is now. '
    + 'Where the app stores a unit on the record itself, a field of the object\'s own: '
    + "`owning_business_unit_id: { type: 'lookup', reference: 'sys_business_unit', label: 'Business Unit' }`. The same "
    + 'name takes over the column an earlier version created, with the values in it. For the company a record belongs to, '
    + '`owning_company_id`, which the platform adds and writes',
  reason:
    'ADR-0117: nothing in the platform ever wrote the column, so on every record it was empty unless an app wrote it as '
    + 'the system. The department of a record follows its owner, and the platform keeps no second copy. The column is no '
    + 'longer in the metadata the server serves, in an API answer, in an export or in an import template, and `defineSeed`, '
    + '`os validate`, `os build` and the save door report a reference to it as an unknown field. A stored view, flow or '
    + 'permission set that names it still loads, and fails or is ignored where it is used (a query: 400 `INVALID_FIELD`). '
    + 'A row-level rule that names it is dropped as a rule on an unknown field and stops granting: the people it '
    + 'was the only rule for read and write no records of that object until the field is declared. `os validate` and '
    + '`os build` report it as the error `rls-predicate-unknown-field`; a running server may log nothing. '
    + 'A sharing rule whose criteria name it matches no record, and withdraws what it had shared when a record is saved. '
    + 'Nothing in a database is removed: the column stays with its values, the schema sync neither reports nor drops it, '
    + 'and an artifact-pinned runtime starts over it. A field the app declares under the name is an ordinary field: '
    + 'writable, shown on forms and indexed as a reference, except on a public form, which leaves the name out. '
    + 'Ships at once, no grace window. ADR-0087, ADR-0117.',
  acceptanceCriteria:
    'Search your stacks, your app code and the views and flows stored in the environment for `owning_business_unit_id`. '
    + 'For each hit on an object that does not declare the field, delete the reference, or declare the field on the '
    + 'object if your app writes values into it (a system write, an import, SQL). Write the declaration yourself: a copy '
    + "of the platform's old definition (`system: true` with its description) is taken for the platform's column and is "
    + 'dropped when the object is saved in Studio. Then `os validate` names no unknown field. A deployment that wants '
    + 'the empty column gone drops it by SQL; `os migrate apply` does not. An app with no hit needs nothing.',
};
