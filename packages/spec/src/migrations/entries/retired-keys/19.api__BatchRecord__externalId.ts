// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#41614, ruling 7777750322] `BatchRecord.externalId` promised upsert matching
// by an external key and nothing ever read it; the request-level `matchFields`
// replaces it (the import's key shape, matched by the import's rule).
export const entry = 'api/BatchRecord:externalId';
