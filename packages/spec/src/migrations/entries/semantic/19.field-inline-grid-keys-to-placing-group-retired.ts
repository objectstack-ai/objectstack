// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #41414 (ADR-0049 enforce-or-remove; the layout ruling of #41407) — the D3
// entry of the `field-inline-grid-keys-to-placing-group` family. The keys are
// registered in RETIRED_KEYS_BY_MAJOR as `data/Field:inlineEdit`,
// `data/Field:inlineColumns` and `data/Field:inlineAmountField`.
export const entry: SemanticMigration = {
  id: 'field-inline-grid-keys-to-placing-group-retired',
  surface: 'object.fields.<fk>.inlineEdit, object.fields.<fk>.inlineColumns and object.fields.<fk>.inlineAmountField '
    + 'on a lookup or master_detail field — the form grid the parent draws for a placed child',
  replacement: 'Write them on the field group of the parent that places the child (`fieldGroups[].relatedList` '
    + 'names it): `inlineEdit` (`\'grid\'` or `\'form\'`), `formColumns` (the same column entries) and '
    + '`amountField` (the same column name). Each value is unchanged.',
  reason: 'How the parent\'s form edits a placed child is the parent\'s layout, not the relationship\'s. The D2 '
    + 'conversion `field-inline-grid-keys-to-placing-group` moves each value onto the group the served parent '
    + 'draws for the list (a `.custom` extension\'s `fieldGroups` first, then the parent\'s own, then a group an '
    + 'extension places) where the parent is in the same stack. Where that group already declares the key, the '
    + 'FK value is deleted: the group\'s already won. Where no group places the child, the parent\'s form never '
    + 'inlined it, so the keys are deleted. What it cannot do is edit a parent that another package or the '
    + 'platform defines: there the site is listed as a TODO in sources, and at rest the key is deleted with a '
    + 'notice naming the group key to write. A relationship with two foreign keys to one parent placed by a '
    + 'bare child name moves the first one met; the author checks the group keeps the values meant. Code that '
    + 'builds object definitions (a host, a generator) must also stop emitting the three keys, which no '
    + 'conversion reaches.',
  acceptanceCriteria: 'No field carries `inlineEdit`, `inlineColumns` or `inlineAmountField`; the parse refuses '
    + 'each with its prescription and TypeScript rejects it at a `Field` position. Every placed child whose form '
    + 'grid declared a form factor, columns or a totals column declares them on the parent\'s placing field group, '
    + 'and `os validate` reports no new issue.',
  conversionIds: ['field-inline-grid-keys-to-placing-group'],
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
