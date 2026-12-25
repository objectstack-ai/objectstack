// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #45166 — an accept-set narrowing with no conversion: which field identifies a
// record is the author's to say. The import door refuses the same key before
// any row; this is that verdict where the mapping is written.
export const entry: SemanticMigration = {
  id: 'mapping-upsert-key-unmatchable-refused',
  surface:
    'an import mapping in `mode: \'update\'` or `\'upsert\'` whose `upsertKey` names something no row can be matched '
    + 'by: no field of the `targetObject`, a field no `fieldMapping` entry writes, or a field that holds a list or a '
    + 'structured value (`mapping-upsert-key-unmatchable`). A mapping that names a source is judged by '
    + '`sourced-mapping-judged-at-the-door`, and an insert mapping is not judged',
  replacement:
    'name, in `upsertKey`, fields of the target object that hold one value and that the mapping writes (a code, an '
    + 'email), or add the `fieldMapping` entry that writes the field. A mapping that is meant to only add records '
    + 'declares `mode: \'insert\'` and no key.',
  reason:
    'Such a key is blank on every row, and a blank key matches no record, so an upsert created every row again at '
    + 'each import and reported success. The import endpoint now answers `400 INVALID_REQUEST` before any row, and '
    + '`os validate` and `os build` report the mapping. There is no mechanical rewrite: a conversion cannot know '
    + 'which field identifies the record. Records that earlier imports duplicated stay as they are. A request that '
    + 'sends its own `matchFields` is judged on those.',
  acceptanceCriteria:
    'os validate reports no mapping-upsert-key-unmatchable error; importing one file twice by the mapping creates '
    + 'nothing the second time.',
  relevantWhen: { kind: 'stack-declares', keys: ['mappings'] },
};
