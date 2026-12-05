// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// ADR-0161 K4 (row 4), the `where` sibling of
// `knowledge-source-publish-refuses-missing-references-and-gated-objects`: a
// field a knowledge source's `source.where` reads that its object does not
// define is refused by `os validate` / `build` / `lint` and the runtime publish
// gate (`knowledge-source-where-field-unknown`), and at the metadata API's save
// door as the same reference mistake (it was a `403` there, or admitted with no
// security service). No key is removed, so there is no tombstone. Not converted:
// which field the author meant is a judgement only they can make.
export const entry: SemanticMigration = {
  id: 'knowledge-source-where-field-unknown-refused',
  surface:
    'knowledgeSources[].source.where, when a condition key, a key under `$and` / `$or` / `$not`, or a '
    + '`{ $field }` comparand names (by its first segment) no field of the source\'s object: neither declared nor '
    + '`id` nor an injected system column. A `where` key that is no field and no logical key (`$and`, `$or`, '
    + '`$not`), such as an unsupported `$nor`, is judged the same way.',
  replacement:
    'Name a field the object defines (check the spelling), or remove the condition from `where`. The error '
    + '(`knowledge-source-where-field-unknown`) names the field and the object.',
  reason:
    'A filter on a field no record has selects the source\'s records by nothing. The save door answered it as a '
    + 'permission refusal ("you may not query") where a security service was mounted, sending the author after a '
    + 'grant that does not exist, and admitted it where none was; `os validate` did not judge `where` at all. Both '
    + 'doors now name it as a reference mistake.',
  acceptanceCriteria:
    'os validate reports no `knowledge-source-where-field-unknown`; every knowledge source the stack carries reads '
    + 'only fields its object defines in `where`, and its publish and save succeed.',
  relevantWhen: { kind: 'stack-declares', keys: ['knowledgeSources'] },
};
