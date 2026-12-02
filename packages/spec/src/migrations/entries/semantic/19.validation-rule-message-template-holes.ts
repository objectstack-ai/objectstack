// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A validation rule's `message`, and each of its translations, is an ADR-0032
// `{{ }}` template over the judged record (`record`, and `previous` on
// update); the doors refuse a single-brace token there. Semantic only: the
// message was plain text and a brace in it was shown as written, so no
// conversion knows whether a brace was prose or meant as a hole; the message
// stays a string, so a stored rule keeps loading until its next save.
export const entry: SemanticMigration = {
  id: 'validation-rule-message-template-holes',
  surface: 'a validation rule\'s `message` (an object\'s `validations[]`, a nested `conditional` branch\'s, and an '
    + '`objectExtensions[]` entry\'s `validations[]`) and each `objects.OBJECT._validations.RULE.message` translation '
    + '— a sentence carrying a single-brace `{…}` or `${…}` token, or a `{{ }}` hole',
  replacement: 'a sentence with no braces, or a `{{ }}` hole naming one of the object\'s own fields under `record` '
    + '(the merged record the rule judged) or `previous` (the stored row before an update), one segment deep, with '
    + 'an optional whitelisted formatter: `Total {total_price} is below {received_amount}` becomes `Total {{ '
    + 'record.total_price | currency }} is below {{ record.received_amount | currency }}`, and a brace that was '
    + 'prose (`must be { tier: standard|premium }`) is reworded without it (`must name a tier: standard or '
    + 'premium`).',
  reason: 'A rule message could not name the record\'s values, so a refusal could say that a limit was crossed '
    + 'but not by how much. The message is now a `{{ }}` template over the judged record, and `objectstack '
    + 'validate`, `compile` and the publish gate (an object, object extension or translation write) refuse a '
    + 'single-brace or `${…}` token, a hole over another root, a hole that reads through a field or names a field '
    + 'the object does not declare, and a hole holding logic or an unknown formatter, each named with its remedy '
    + 'or its `{{ }}` spelling. Before, every brace was shown to the person as written. The message stays a '
    + 'string and the parse does not judge it, so a stored rule or bundle keeps loading and is judged at its next '
    + 'save. No conversion is registered: a brace in a stored message was prose or a placeholder that never '
    + 'rendered, and only the author knows which.',
  acceptanceCriteria: 'Run `objectstack validate`: it reports no `expression-invalid` finding at a validation '
    + 'rule\'s `message` (`objects[N].validations[M].message`, `.then.message`, `objectExtensions[N].validations[M]'
    + '.message`) or at a `translations[N].LOCALE.objects.OBJECT._validations.RULE.message`. Trigger each rule whose '
    + 'message you reworded and confirm the refusal reads as intended in every locale the bundle carries.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions', 'translations'] },
};
