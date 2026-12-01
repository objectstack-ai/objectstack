// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Liveness ledgers (`lint-liveness-properties.ts`) ─────────────────────────

export const LIVENESS_LEDGER_UNREADABLE_EXPLANATION: RuleExplanation = {
  rule: 'liveness-ledger-unreadable',
  covers: 'why a missing liveness ledger switches warnings off',
  paragraphs: [
    'A metadata type\'s author warnings about declared-but-inert properties are read from its ' +
      'liveness ledger, the `TYPE.json` file `@objectstack/spec` ships in its `liveness/` directory. ' +
      'When that file is missing, or does not parse as a ledger, every such warning for the type is ' +
      'switched off, and this finding is reported once per run for the type.',
    'This is a packaging fault in the platform, not an authoring error: nothing in the metadata being ' +
      'linted caused it, and the rule\'s silence about that type means nothing until it is fixed. ' +
      'Reinstall or repair `@objectstack/spec` so its `liveness/` directory ships intact.',
  ],
};
