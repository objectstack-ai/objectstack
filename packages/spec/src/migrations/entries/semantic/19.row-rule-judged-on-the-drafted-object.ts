// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #46713 — the runtime publish gate judges a row rule against the object as the
// write will leave it, so one the engine's filter check refuses is refused beside
// a drafted object too (`rls-predicate-unenforceable`, @objectstack/lint). It narrows
// what the publish door accepts; no key is removed, so there is no tombstone.
// `os validate` has refused the same rule since it was given the engine's
// judge. Not converted: which stored column the rule meant is the author's.
export const entry: SemanticMigration = {
  id: 'row-rule-judged-on-the-drafted-object',
  surface:
    'permissions[].rowLevelSecurity[].using for operation select or all, objects[].defaultRowScope.using and '
    + 'objects[].membershipKeys.KEY.filter, published through the metadata doors, where the object the rule reads is new '
    + 'or changed in the same write: a package published with its drafts, or the object itself saved or published with '
    + 'its own scope or key',
  replacement:
    'Compare a stored column. Write the formula out as the comparison it stands for (record.is_big == true becomes '
    + 'record.amount > 100), or store the value in a field of its own and filter on that. A text test belongs on a text '
    + 'field, and a date field is compared with a date. A field that the package\'s own extension draft takes off the object '
    + 'is one no rule may read. Refused at error as `rls-predicate-unenforceable`, or `rls-predicate-unknown-field` for a '
    + 'field the object will not have (422 INVALID_METADATA), and the draft answers publishable: false.',
  reason:
    'The gate asked the engine about the object the registry already held. For an object only this write creates there '
    + 'was none, and for one it changes it was the old definition. So a rule on a formula field was called publishable, '
    + 'and every read by a holder of the permission set answered INVALID_FILTER (400) once it was published. The same '
    + 'reading refused a rule on a stored field the write adds; that rule is accepted now. The object is judged with the '
    + 'fields that published extensions of enabled packages add to it, as it will be served. What only the database driver '
    + 'refuses is not judged, such as a plain comparison on a field that holds a list or json. Stored metadata still loads '
    + 'and is not rewritten, and no read decides differently.',
  acceptanceCriteria:
    'Run os validate over the package, or read the publish verdict of each permission set and object draft: no '
    + '`rls-predicate-unenforceable` finding. Then read each object as a user who holds the set: the read answers 200.',
  relevantWhen: { kind: 'stack-declares', keys: ['permissions', 'objects'] },
};
