// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The D3 entry for #44081: `owning_business_unit_id` holds the company a record
// belongs to, written by the platform, and an app's own field of that name is
// refused, and so is a system write that stores a unit which is no company. It
// narrows the field names an object accepts and the values the column takes; no
// key is removed, so there is no tombstone. No D2 conversion: the new name of
// the app's field, the data move behind it, and the company a seed or a flow
// means are the author's judgment.
export const entry: SemanticMigration = {
  id: 'owning-company-column-reserved',
  surface:
    'an object field named owning_business_unit_id that an app declares itself, on an object whose records have a user '
    + 'owner: ownership user (the default), not a managed or sys_ object, not an external object. An object with '
    + 'ownership business_unit, org or none may keep its field. And the same field in the fields of an objectExtensions '
    + 'entry, whatever it extends, because the entry does not say which ownership the extended object has. And a seed, a '
    + 'flow or a plugin that stores in that column, on an object whose records have a user owner, a business unit which is '
    + 'not a company of the record\'s organization: a department, a division, or the top unit of a group with companies below it',
  replacement:
    'a field under another name (for example `responsible_unit`), with its data copied across. Where the field said which '
    + 'company a record belongs to, no field at all: the platform writes that itself, and '
    + "`owningBusinessUnit: { inheritFrom: ['sales_order'] }` on the object names the lookups whose record gives a new "
    + 'record its company. For a stored value: the id of a unit of kind Company, or no value',
  reason:
    'ADR-0117: every new record of a user-owned object is marked with the company it belongs to, in the column '
    + '`owning_business_unit_id`, which the platform adds. A declared field of that name used to win over the platform\'s '
    + 'column, so on such an object the mark would have been the app\'s value, silently. The declaration is refused at '
    + '`defineStack`, `os build`, `os validate` and the save door, and at registration with `422 INVALID_METADATA` '
    + '(`ObjectOwningCompanyColumnRefusedError`), naming the object and the remedy. An extension of such an object registered unparsed '
    + 'keeps its other fields: its field of that name is ignored and a warning names it. A body that carries the '
    + 'platform\'s own column (a served document coming back) passes. A system write used to store any unit there; one that '
    + 'names a unit which is not a company is refused with `400 VALIDATION_FAILED` on the field, when it runs. Ships at once, no grace window. ADR-0087, ADR-0117.',
  acceptanceCriteria:
    'Search every user-owned object your stacks declare, and every `objectExtensions` entry, for a field named '
    + '`owning_business_unit_id`. Rename each one and copy its data to the new column. Then `os validate` names none, and '
    + 'the stack boots with no `ObjectOwningCompanyColumnRefusedError` and no warning that an extension\'s '
    + '`owning_business_unit_id` is ignored. Search your seeds, flows and plugins for `owning_business_unit_id` as well, '
    + 'where they write to an object without such a field of its own: each value they store is a unit of kind Company, or '
    + 'they leave the column out. `os validate` cannot tell, because a unit\'s kind is data, so load the seeds into an empty '
    + 'database and run those flows once. A stack that neither declares nor writes the column needs nothing.',
};
