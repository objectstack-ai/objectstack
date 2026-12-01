// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Managed-object API methods (`validate-managed-api-methods.ts`) ─────────

export const MANAGED_API_METHOD_UNAFFORDABLE_EXPLANATION: RuleExplanation = {
  rule: 'object/managed-api-method-unaffordable',
  covers: 'why an advertised write verb needs its affordance',
  paragraphs: [
    // The verb table is held to `MANAGED_WRITE_VERB_AFFORDANCE` by the rule's test.
    'A managed object (`managedBy` set) resolves its affordances from its bucket\'s default row and ' +
      'its own `userActions` (ADR-0092, ADR-0103), and each generic write verb in ' +
      '`enable.apiMethods` needs one: `create` needs `create`, `update` and `upsert` need `edit`, ' +
      '`delete` and `purge` need `delete`. Reads are never affordance-gated. The verdict comes from ' +
      'the shared predicate `checkManagedApiMethodAffordances` (`@objectstack/spec/data`), the same ' +
      'call objectql\'s registry makes at registration, so the two never disagree about a verb.',
    'The registry strips each refused verb at registration and logs a warning, so the declaration ' +
      'advertises an API surface the object does not serve, and the only trace is a boot-log line ' +
      'read after an incident. Boot stays warn-and-strip on purpose, so a metadata typo cannot kill ' +
      'a control-plane boot; this rule refuses the same contradiction where the author is: at every ' +
      'CLI door, judged before the parse, and at the runtime publish gate for an `object` write.',
    'One finding per object, not per verb: several refused verbs on one object are one mistake and ' +
      'one edit. The fix line offers both ways out: drop the verbs, or open the affordance, and only ' +
      'for a write a user context may really perform, once the guard that enforces it exists ' +
      '(ADR-0092 D4: an affordance never ships ahead of its guard).',
    'On a `synced` object `userActions` cannot open a write at all (ADR-0153 D4: the parse refuses ' +
      'it), so the fix line offers only the removal, and a write goes through a declared action ' +
      '(ADR-0153 D5).',
  ],
};
