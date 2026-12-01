// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Semantic-role provenance (`validate-semantic-roles.ts`) ────────────────

export const SEMANTIC_ROLE_FIELD_UNPROVISIONED_EXPLANATION: RuleExplanation = {
  rule: 'semantic-role-field-unprovisioned',
  covers: 'why an injected anchor on an external object is blank',
  paragraphs: [
    'An object\'s semantic roles point into its own field map (ADR-0085): `stageField` (stage ' +
      'detection) and each `highlightFields` entry (the default list columns, record cards, ' +
      'previews, the hover card and the record picker). A pointer at a system column the registry injects ' +
      '(`owner_id`, `created_by`, `organization_id` and the rest) resolves on every object that gets ' +
      'the column, so naming one is legitimate.',
    // The external arm, the local twin and the declared column are held to the rule by its test.
    'An `external` object (ADR-0015) is the exception: the platform registers the injected anchors, ' +
      'but the remote schema owns the table and no column backs them, so a role pointing at one ' +
      'drives its consumers off a column that is blank on every record. A column the author declares ' +
      'in the object\'s own `fields` (mapped through the external binding\'s `columnMap`) is the ' +
      'author\'s and never reported.',
    'Existence and provenance are separate questions: whether an entry names a field at all is ' +
      '`object-field-ref-unknown` at `highlightFields` and `semantic-role-field-unknown` at ' +
      '`stageField`, and this rule asks only about the storage behind a name that resolves. A ' +
      'warning, like the other semantic-role rules: every consumer degrades to an empty value and ' +
      'nothing breaks.',
  ],
};
