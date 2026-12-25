// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Import mapping match key (`validate-mapping-upsert-key.ts`) ────────────

export const MAPPING_UPSERT_KEY_UNMATCHABLE_EXPLANATION: RuleExplanation = {
  rule: 'mapping-upsert-key-unmatchable',
  covers: 'what an import mapping may match records on',
  paragraphs: [
    'An import mapping in `mode: \'update\'` or `\'upsert\'` finds the stored record of each row by the ' +
      'fields its `upsertKey` names. A key that is blank on a row matches nothing, and an upsert then ' +
      'creates the row. So a key that is blank on EVERY row would create all of them again at each ' +
      'import. The import endpoint refuses it before any row, on the dry run and the commit alike ' +
      '(`INVALID_REQUEST`), and this rule reports the same key when the mapping is written.',
    'Three keys are reported: a name that is no field of the `targetObject` (a misspelled one); a ' +
      'field no `fieldMapping` entry writes, since a mapping writes its targets and nothing else, so ' +
      'that another column of the file is not read either; and a field that holds a list or a ' +
      'structured value (a `multiple: true` lookup, a multiselect, a json field, an address or a part ' +
      'of one), which has no one value to compare. Every field of the key is judged, because one blank ' +
      'field leaves the whole key blank. A field that `blankKeyFields` names is judged too: a row may ' +
      'leave it blank, but the import endpoint wants an entry that writes it.',
    'Not judged: a mapping in `mode: \'insert\'`, which matches nothing; a mapping that names a source, ' +
      'whose key `sourced-mapping-refused` judges; and, for the first and the third, an object this ' +
      'stack does not define or one with no readable field map. An error: a request can send its own ' +
      '`matchFields` instead, but then the declared key is read by nobody.',
  ],
};
