// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The D3 entry for #46052 (ruling record 8108424808, 「都按空值算」): a stored
// expression reads a field that a create left out as null, so `has()` is true
// for it. No D2 conversion: the expression still parses, and only its author
// can say what the value is when the field is empty. No check names such an
// expression (`validate-null-guards.ts` leaves a field's `expression` out), so
// this notice is what tells the author.
export const entry: SemanticMigration = {
  id: 'stored-expression-reads-a-left-out-field-as-null',
  surface:
    'The `expression` of a stored field (every field type except `formula`), on an object or an object extension, '
    + 'that guards a field which may be empty with has() alone, such as '
    + '`has(record.discount) ? record.price - record.discount : record.price`',
  replacement:
    'Handle the empty value: write `coalesce(record.discount, 0)`, or compare with null, '
    + '`record.discount != null ? record.price - record.discount : record.price`. An expression that already does so '
    + 'needs no change. has() stays right for a key inside a json field, which can really be absent',
  reason:
    'A stored expression is computed from the row the write stores, and a declared field without a value is stored '
    + 'empty. On a create, a field the caller left out was a missing key, so has() answered false there, while it '
    + 'answered true for the same record on a create that sent null. The field now reads null on every create and '
    + 'every edit, so has() answers true and the guarded arithmetic has no value. Where the stored field is '
    + '`required`, a create that leaves the input out is now refused with 400 VALIDATION_FAILED; where it is not, the '
    + 'field stays empty. On a SQL database an edit already did this, so there such a record could be created and then '
    + 'never edited, or lost its value at the first edit. On the in-memory and MongoDB drivers, which keep only the '
    + 'keys that were written, an edit used to compute the value and now answers as the create does. A create in an '
    + 'external object is as before. The expression is unchanged and still parses, so `os validate` and `os build` '
    + 'report nothing. ADR-0087',
  acceptanceCriteria:
    'Search the stored fields\' expressions for has(. For each one that asks for a declared field of the record, '
    + 'decide what the value is when that field is empty and write it with coalesce() or a comparison with null. '
    + 'Then create a record without the field and edit another field of it: both are stored, with the same computed '
    + 'value. After an expression changes, run `os migrate stored-expressions` to list the records that hold no value '
    + 'yet, and again with --apply to fill them.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
