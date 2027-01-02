// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of `owningCompany.inheritFrom` and `unique: 'company'`
// being read at a second moment (objectstack#47830): when an update gives an
// owner to a record that has no company. No conversion: nothing an author wrote
// is refused or rewritten.
export const entry: SemanticMigration = {
  id: 'owning-company-filled-at-first-owner',
  surface:
    'data.Object.owningCompany.inheritFrom, and a field or an index that is `unique: \'company\'`, on an object whose records '
    + 'can be without an owner at first (a queue, a public form, an import, a system write). Only an organization with a '
    + 'business unit of kind `company` is concerned',
  replacement:
    'Nothing has to be rewritten. Where a hook or a flow of the app fills `owning_company_id` of a record that was taken '
    + 'from a queue, remove it: FROM a system update of `owning_company_id` after the owner changed TO no update. A record '
    + 'that must stay without a company is given its owner by a system write that also sends `owning_company_id: null`',
  reason:
    'The company was read at create alone, so a record that had no owner then never got one, and the managers of the '
    + 'company whose person took it did not see it. An update that gives an owner to a record with no company now writes '
    + 'the company in the same statement: of the first source document `inheritFrom` lists that has one, or of the master, '
    + 'else of the new owner. A record that has a company keeps it. Two things change for an app. A record whose value is '
    + 'already held in that company is refused (`UNIQUE_VIOLATION`) when it gets its owner, where it was stored beside '
    + 'the other one before; and it is no longer among the records without a company, which the top of every group reads',
  acceptanceCriteria:
    'In an organization with two companies, a record taken from a queue shows the company of who took it, its history names '
    + 'the company beside the owner, and a manager of that company with the record scope `company` reads it. Records that '
    + 'were taken before the upgrade are filled by `os migrate owning-companies`.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects'] },
};
