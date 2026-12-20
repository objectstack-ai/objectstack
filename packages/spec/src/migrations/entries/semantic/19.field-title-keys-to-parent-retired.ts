// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #41414 PR 2b (ADR-0049 enforce-or-remove; the layout ruling of #41407) — the
// D3 entry of the `field-title-keys-to-parent` family. The keys are registered
// in RETIRED_KEYS_BY_MAJOR as `data/Field:relatedListTitle`,
// `data/Field:inlineTitle`, `system/FieldTranslation:relatedListTitle` and
// `system/FieldTranslation:inlineTitle`.
export const entry: SemanticMigration = {
  id: 'field-title-keys-to-parent-retired',
  surface: 'object.fields.<fk>.relatedListTitle and object.fields.<fk>.inlineTitle on a lookup or master_detail '
    + 'field, and their translations at objects.<child>.fields.<fk>.relatedListTitle / .inlineTitle',
  replacement: 'A related list\'s title is the `label` of the parent\'s `relatedLists` entry `{ list, label }` '
    + '(`list` is the child, or `child.field` when the child has several relationships to the parent; add `\'*\'` '
    + 'after it to keep the other lists). The heading of a placed child\'s table is the `label` of the parent\'s '
    + 'field group that places it. Translations move to `objects.<parent>._relatedLists.<list>.label` and '
    + '`objects.<parent>._sections.<group>.label`.',
  reason: 'A related list\'s title and a placed table\'s heading are the parent\'s layout, not the '
    + 'relationship\'s. The D2 conversion `field-title-keys-to-parent` moves each title where the parent is in '
    + 'the same stack: `relatedListTitle` onto the parent\'s `relatedLists` entry for the list (a parent with no '
    + '`relatedLists` gets the entry and `\'*\'`, which keeps every other list; an entry\'s own label stands), and '
    + '`inlineTitle` onto the placing group\'s label where the group holds only the table (a group holding other '
    + 'fields keeps its label, which then heads the table). The bundle strings follow to the same place. What it '
    + 'cannot do is edit a parent another package or the platform defines, nor add a tab to a parent whose '
    + 'declared `relatedLists` has no `\'*\'` and no entry for the list: those sites are TODOs in sources and '
    + 'deleted with a notice at rest. Code that builds object definitions must stop emitting the two keys.',
  acceptanceCriteria: 'No field carries `relatedListTitle` or `inlineTitle` and no bundle carries them under '
    + '`fields`; the parse refuses each with its prescription. Every related list and placed table that showed an '
    + 'FK title shows the same title from the parent\'s `relatedLists` entry or field group label, in every '
    + 'locale the bundle covered, and `os validate` reports no new issue.',
  conversionIds: ['field-title-keys-to-parent'],
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions', 'translations'] },
};
