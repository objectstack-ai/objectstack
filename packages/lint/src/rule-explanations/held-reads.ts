// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Bodies that hold records (`held-read-support.ts`) ──

export const HELD_READ_NEEDS_DATABASE_EXPLANATION: RuleExplanation = {
  rule: 'held-read-needs-database',
  covers: 'which databases a read with `lockRows` works on',
  paragraphs: [
    'A `find` or `findOne` with `lockRows: true` holds the records it reads: everyone else who changes one of them ' +
      'waits until the transaction ends. Not every database can do that. Where it cannot, the read is refused with ' +
      'NOT_IMPLEMENTED / 501 instead of answering records that nobody holds.',
    'PostgreSQL, MySQL and SQLite hold records. MongoDB and the in-memory driver do not. Turso\'s remote transport ' +
      'holds them only with `shortTransactions: true` on the driver and only inside `ctx.api.transaction`. There a ' +
      '`before*` hook cannot hold a record when one record is saved by itself; it can when the save runs in an ' +
      'action\'s `ctx.api.transaction` or in an atomic batch.',
    'The build does not know where the app will run, so this is one note that names the bodies. The server knows: ' +
      'saving, publishing or installing the app answers the warning `held-read-unsupported` for each body its ' +
      'database refuses. Nothing is refused at that point.',
    'If the app only changes a record on a condition, it needs no hold: an `update` with the condition in `where` ' +
      'does it in one step on every database.',
    'Only a read that names its object and its options in place is seen. An object name or an options object built ' +
      'elsewhere in the body is not.',
  ],
};
