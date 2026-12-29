// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// [ADR-0117 D1] The D3 entry beside the `object-ownership-business-unit-to-org`
// conversion, for the objects that conversion leaves alone. Its id is also the
// id under which a stored or installed object is loaded past the refusal
// (`AT_REST_TOLERATED_RULES`).
export const entry: SemanticMigration = {
  id: 'object-ownership-business-unit-retired',
  surface: "data.object.ownership, the value 'business_unit'",
  replacement:
    "`ownership: 'org'` on an object whose sharingModel is public_read, public_read_write or controlled_by_parent; "
    + '`os migrate meta` makes that edit, except on an object that declares an `owner_id` field of its own: write '
    + "`'user'` there if that field is the owner of a record, or `'org'` if nobody is. On a private object ("
    + "sharingModel: 'private', or no sharingModel) choose: "
    + "`ownership: 'user'`, so each record has a person as its owner, or `ownership: 'org'` with one of the three other "
    + 'models. To record which unit a record belongs to, declare a lookup field to `sys_business_unit` and write it in '
    + 'the app.',
  reason:
    'ADR-0117 D1: the value said that a business unit owns the records, and the platform never read which one. It adds '
    + "no column for it, so the value did what `'org'` does: no owner_id, no owner. A private "
    + "object needs an owner the platform can read, so who should read its records is its author's to decide, and "
    + 'the conversion does not touch it. The runtime code that reads `ownership` still answers "no owner" for the '
    + 'value. Ships at once, no grace window.',
  acceptanceCriteria:
    "No object in your stacks says `ownership: 'business_unit'`, and `os validate` passes. An installed or stored "
    + 'object that is private or declares its own `owner_id`, and still says it, keeps being loaded, and a warning at '
    + 'start names the private ones; its next '
    + 'save and its next publish are refused until its ownership changes. Texts that list the values with no owner name '
    + "`'org'` and `'none'` only; what they say holds for such an object too. An app that never wrote the value "
    + 'needs nothing.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects'] },
};
