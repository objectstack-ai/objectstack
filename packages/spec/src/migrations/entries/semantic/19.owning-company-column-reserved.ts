// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The D3 entry for #44081: `owning_company_id` holds the company a record
// belongs to, a new column the platform adds and writes, and an app's own field
// of that name is refused. It narrows the field names an object accepts; no key
// is removed, so there is no tombstone. No D2 conversion: the new name of the
// app's field and the data move behind it are the author's judgment.
export const entry: SemanticMigration = {
  id: 'owning-company-column-reserved',
  surface:
    'an object field named owning_company_id that an app declares itself, on an object whose records have a user '
    + 'owner: ownership user (the default), not a managed or sys_ object, not an external object. An object with '
    + 'ownership business_unit, org or none, and an external object, may keep its field, but a public form no longer '
    + 'offers it: the anonymous form door leaves the name out on every object. And the same field in the fields of an objectExtensions '
    + 'entry, whatever it extends, because the entry does not say which ownership the extended object has',
  replacement:
    'a field under another name (for example `selling_company`), with its data copied across. Where the field said which '
    + 'company a record belongs to, no field at all: the platform writes that itself, and '
    + "`owningCompany: { inheritFrom: ['sales_order'] }` on the object names the lookups whose record gives a new "
    + 'record its company',
  reason:
    'ADR-0117: every new record of a user-owned object is marked with the company it belongs to, in the column '
    + '`owning_company_id`, which the platform adds. A declared field of that name would win over the platform\'s '
    + 'column, so on such an object the mark would be the app\'s value, silently. The declaration is refused at '
    + '`defineStack`, `os build`, `os validate` and the save door, and at registration with `422 INVALID_METADATA` '
    + '(`ObjectOwningCompanyColumnRefusedError`), naming the object and the remedy. An extension of such an object registered unparsed '
    + 'keeps its other fields: its field of that name is ignored and a warning names it. A body that carries the '
    + 'platform\'s own column (a served document coming back) passes. Ships at once, no grace window. ADR-0087, ADR-0117.',
  acceptanceCriteria:
    'Search every user-owned object your stacks declare, and every `objectExtensions` entry, for a field named '
    + '`owning_company_id`. Rename each one, copy its data to the new column and empty the old one: `owning_company_id` is the '
    + 'platform\'s from then on, and it does not check values stored before. Then `os validate` names none, and '
    + 'the stack boots with no `ObjectOwningCompanyColumnRefusedError` and no warning that an extension\'s '
    + '`owning_company_id` is ignored. A seed, a flow or a plugin that wrote to your field writes to its new name. '
    + 'Where an object may keep its field and a public form offers it, rename the field too: the form neither shows it nor '
    + 'stores a value sent for it, and nothing refuses that at build. '
    + 'A stack that declares no such field needs nothing; `owning_business_unit_id` is a different column, with an entry of its own '
    + '(`owning-business-unit-column-no-longer-added`).',
};
