// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #43253 — a page's `row-table` row actions join the copy rule the other
// actions already answer (#24814 ruling A, #25680): `confirmText` and an `api`
// entry's `successMessage` are filled by the console's action runner as
// `{{ }}` templates, and nothing judged them. Only the doors move: the block's
// shape lives in `@object-ui/types` and is unchanged. Semantic only: which
// root a refused hole should have named is the author's to say.
export const entry: SemanticMigration = {
  id: 'row-table-row-action-copy-templates-refused',
  surface: 'pages[] `row-table` block `properties.rowActions[]`: `confirmText` on a `url` or `api` entry, and '
    + '`successMessage` on an `api` entry — a string, or each value of an inline locale map — that is blank, holds a '
    + '`{{ }}` hole over a root the entry does not bind, a `${…}` or single-brace `{x}` token, a hole holding logic, '
    + 'or an unknown formatter',
  replacement: 'the `{{ }}` hole over a root the text reads: `confirmText` reads `record`, the clicked row, and, when '
    + 'the entry declares `values`, `params`, those values; `successMessage` reads `result`, the endpoint\'s answer, '
    + 'and `record`. `Remove ${record.name}?` becomes `Remove {{ record.name }}?`, and `Invited by {{ user.name }}` '
    + 'names a field of the row or of the answer instead, or drops the hole. Remove a blank key.',
  reason: 'The console fills these two texts as templates, so a hole over any other root was a blank in the sentence '
    + 'and a `{x}` token was shown raw to the person who clicked, with no word from any door. The same sentence on an '
    + 'object\'s action, on an `action:button` or on an `action:menu` member was already refused; now `objectstack '
    + 'validate`, `compile` and the publish of a page refuse it here too (422 INVALID_METADATA at the publish door). '
    + 'A stored page keeps loading and is judged at its next publish.',
  acceptanceCriteria: 'Run `objectstack validate`: it reports no finding at '
    + '`(row-table) · rowActions[N] confirmText` or `successMessage`. Run each row action once from its row and confirm '
    + 'the question and the success toast carry the values they name, with no blank where a hole stood.',
  relevantWhen: { kind: 'stack-declares', keys: ['pages'] },
};
