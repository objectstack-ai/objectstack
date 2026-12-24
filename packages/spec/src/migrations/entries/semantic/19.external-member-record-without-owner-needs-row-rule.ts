// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// ADR-0090 D11 (the external member's own floor): a change of what a stored
// grant answers, not of any key. Nothing is rewritten, because which rows a
// portal opens is the administrator's to say.
export const entry: SemanticMigration = {
  id: 'external-member-record-without-owner-needs-row-rule',
  surface:
    'a permission set held by external members (organization role `external`: portal customers, partners) that grants '
    + "read or edit on a business object whose records have no owner: ownership: 'org', 'none' or 'business_unit', "
    + "managedBy: 'synced' or another managed value, or systemFields: false, with no owner_id field of its own. Every "
    + 'sharingModel but controlled_by_parent, which follows its master. A platform object (a name that starts with '
    + '`sys_`, or `isSystem: true`) is not one of them.',
  replacement:
    'Add a row rule for the object to a permission set the external members hold: `rowLevelSecurity: [{ name: '
    + "'portal_catalogue', object: 'NAME', operation: 'select', using: '1 == 1' }]` opens every row for reading, and a "
    + "condition such as `status == 'published'` opens the rows it names. On a public_read_write object the same rule "
    + "together with allowEdit lets them edit those rows, so leave allowEdit out where they should only read. A rule "
    + "on object '*' opens every object the external member's sets grant, those whose records have an owner included. "
    + 'Members of the organization are not affected.',
  reason:
    'An external member reads a record without an owner only by a row rule in a permission set or position they hold. '
    + 'Which rows a portal shows is a decision of its administrator, so none is written for you.',
  acceptanceCriteria:
    'Signed in as an external member, each object the portal shows lists the rows you meant to open and no others. The '
    + 'server start names, in one warning, each such object an external member holds read on with no row rule; it names '
    + 'none when you are done.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'permissions'] },
};
