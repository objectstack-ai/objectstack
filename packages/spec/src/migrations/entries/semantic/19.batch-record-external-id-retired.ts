// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

export const entry: SemanticMigration = {
  id: 'batch-record-external-id-retired',
  surface: 'api.batch.records[].externalId',
  replacement: 'the request-level `matchFields` beside `operation: \'upsert\'` (e.g. `matchFields: [\'erp_ref\']`), each row carrying the key field in its `data`',
  reason:
    'The per-row `externalId` promised upsert matching by an external key, but the batch upsert '
    + 'never read it: a row was matched by `id` alone, so the first send of a key created the record '
    + 'and the second was refused as a duplicate instead of updating it. Nothing stored carries it '
    + '(it only ever appeared in an HTTP request body), so there is nothing to rewrite: a caller must '
    + 'decide which field the external key lives in and name that field in `matchFields`.',
  acceptanceCriteria:
    'No /batch call sends `records[].externalId`; a request that does answers 400 VALIDATION_FAILED '
    + 'with the retirement prescription. An upsert that identifies its records by a field sends '
    + '`matchFields` naming it, and a second send of the same key updates the record.',
};
