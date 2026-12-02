// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// objectstack-ai/objectstack#37112 (ADR-0159 card ⑤b, D8) — the D3 entry of
// `translation-view-form-tails-to-forms`. The two form-only tails under
// `objects.OBJECT._views.KEY` move to the translation bundle's `forms` family.
export const entry: SemanticMigration = {
  id: 'translation-form-tails-move-to-forms',
  surface:
    'translation objects.<object>._views.<key>.title and ._views.<key>.submitBehavior — the form tails '
    + 'move to forms.<object>.<key>',
  replacement:
    '`forms[\'OBJECT.KEY\'].title` and `forms[\'OBJECT.KEY\'].submitBehavior.title` / `.message`, beside '
    + '`forms[\'OBJECT.KEY\'].label`, `.description` and `.sections`',
  reason:
    'The conversion `translation-view-form-tails-to-forms` moves `title` and `submitBehavior`, which only a '
    + 'form carries, so it needs no other signal (ADR-0159 D8), and only for a form that is a `forms[]` item '
    + 'after the stack conversion. Three things stay with the author. The tails of a form still in `views[]`, '
    + 'or named by no `forms[]` item (a deleted record form, another package\'s form), are left in place and '
    + 'listed: move them with the form, or delete them. A key `forms` already holds with a different value is '
    + 'left in place and listed: decide which wording stands. And `label` and `description` under `_views.KEY` are not moved, because a list carries them '
    + 'too and the key alone cannot tell the two apart: where `KEY` names a form the stack conversion '
    + 'moved, the protocol 19 run of `os migrate meta` lists the key, and you re-author it as `forms[\'OBJECT.KEY\'].label` '
    + '/ `.description`',
  acceptanceCriteria:
    'No translation bundle carries `title` or `submitBehavior` under `objects.OBJECT._views` for a form that '
    + 'is a `forms[]` item; the protocol '
    + '19 run of `os migrate meta` lists no form-tail conflict and no `_views` label or description of a moved form; '
    + '`os i18n check` passes; and each moved form shows its translated title and submit message in every '
    + 'locale you ship.',
  conversionIds: ['translation-view-form-tails-to-forms'],
  relevantWhen: { kind: 'stack-declares', keys: ['translations'] },
};
