// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #37936 — the `dependsOn` filter-key check of
// `lookup-depends-on-param-computed-field-refused` now judges every type the
// importer scopes an import cell by `dependsOn` on (the spec's reference types,
// `REFERENCE_VALUE_TYPES`), which adds `tree`: its filter key, on the object
// that declares it (a tree is a self-reference, with or without `reference`),
// is refused when it names a field computed on read or no field at all. Measured first-party exposure at this change: zero — no tree
// field in objectstack, hotcrm or cloud writes `dependsOn`. Not converted:
// which stored field holds the value the author meant is the author's call.
export const entry: SemanticMigration = {
  id: 'lookup-depends-on-param-computed-field-refused-on-tree',
  surface:
    'object.fields.<field>.dependsOn[] on a tree field, with or without `reference` — the filter key the entry scopes the object that declares '
    + 'the tree by (`param` in the { field, param } form, else the bare name or `field`), when it names no field of '
    + 'that object, or a field of it computed on read (a formula)',
  replacement:
    'a stored field of the object that declares the tree, holding the same value, written as { field: '
    + '\'this_record_field\', param: \'stored_field\' }; fix a misspelt name; or drop the entry when the picker and '
    + 'the import need not be scoped.',
  reason:
    'An import scopes a tree cell by this key, as it does a lookup cell, and the console renders a tree field with '
    + 'the lookup picker, which filters its candidates by it; the engine refuses every filter on a field computed on '
    + 'read. The check judged the key only on lookup, master_detail and user fields, so on a tree field such an entry '
    + 'published clean and every import of the column failed its lookup. object-field-ref-unknown now reports it as '
    + 'an error, on objectstack validate and at the runtime publish gate; a tree field that names no `reference` is '
    + 'judged against the object that declares it, the self-reference the registry stamps on it. No D2 conversion '
    + 'exists: only the author knows which stored field carries the value.',
  acceptanceCriteria:
    'Run objectstack validate: no object-field-ref-unknown finding at fields.NAME.dependsOn[N] of a tree field. For '
    + 'each entry it named, the filter key is a stored field of the object that declares the tree, or the entry is '
    + 'gone, and importing the column resolves its cells within the scope.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
