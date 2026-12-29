// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A narrowing of what a roll-up may name, not of any key. No D2 conversion:
// which column the total should read instead is the author's call.
export const entry: SemanticMigration = {
  id: 'roll-up-over-unreturned-column-refused',
  surface:
    'objects[].fields and objectExtensions[].fields: a summary field whose summaryOperations names, in relationshipField, '
    + 'field or filter, a column no read returns (a field declared internal: true, or a secret or password field) '
    + 'or no field declares, on the child object or on one its filter reaches',
  replacement:
    'Name a column that reads return: a field the object declares, or one the platform provisions. '
    + 'In a filter, a secret or password field may still be asked whether it holds a value: { api_token: { $null: false } }.',
  reason:
    'A roll-up names no column the platform never returns, and declared columns only: a field its object '
    + 'declares, or a column the platform provisions. The engine does not compute any other: '
    + 'it names it once in an error line, a parent keeps the value it holds, a new parent gets none, and writes of the '
    + 'child object succeed. '
    + 'Not convertible: which column to read instead is the author\'s call. ADR-0087.',
  acceptanceCriteria:
    '`os validate` and `os build` report no rollup/unreturned-column finding, which names each roll-up over a column '
    + 'no read returns whose child object, and each object its filter reaches, is in the project '
    + '(one that two packages define at the same priority is not judged). '
    + 'The server starts with no [summary-index] line that says a roll-up is NOT computed. Saving, publishing or restoring an '
    + 'object or an object extension with such a roll-up answers 422 INVALID_METADATA at '
    + 'fields.FIELD.summaryOperations.KEY, and the corrected one is stored; the next write of a child record that can move '
    + 'the roll-up computes its value.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
