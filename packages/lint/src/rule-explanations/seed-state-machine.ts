// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Seed datasets (`validate-seed-state-machine.ts`) ──

export const SEED_VALUE_OUTSIDE_STATE_MACHINE_EXPLANATION: RuleExplanation = {
  rule: 'seed-value-outside-state-machine',
  covers: 'which states a seeded value may name',
  paragraphs: [
    'Seed writes are exempt from the `state_machine` validation rule: a curated seed records ' +
      'established facts, so a record may be born mid-lifecycle (a `completed` project, a ' +
      '`closed_won` opportunity) without the entry guard refusing it. The exemption also skips the ' +
      'machine\'s check that a value is a state at all, and a field-level `select` catches only a ' +
      'value outside its `options`, so a typo on a free-text state field, or a valid option that is ' +
      'no declared state, lands silently.',
    // The three sources of the declared set are held to the rule by its test, each one silencing it.
    'So a seeded value need not be an initial state, but it must be a state the machine DECLARES: ' +
      'the union of its `initialStates`, the keys of its `transitions` map and every transition ' +
      'target. The verdict names the first three declared states in alphabetical order and counts ' +
      'the rest. The exemption lets a seed be born mid-lifecycle; it is not a licence to write an ' +
      'unknown state.',
    'Not judged: an absent or empty value, a value that is not a plain string (an unresolved ' +
      'expression envelope, a number), and a `state_machine` rule that declares no state at all. A ' +
      'warning: a curated value the machine does not know is suspicious, not necessarily wrong.',
  ],
};
