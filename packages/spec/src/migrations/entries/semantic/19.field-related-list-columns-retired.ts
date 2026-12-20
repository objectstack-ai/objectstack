// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #41415 (ADR-0049 enforce-or-remove; the layout ruling of #41407) — the D3
// entry of the `field-related-list-columns-to-parent` family. The key is
// registered in RETIRED_KEYS_BY_MAJOR as `data/Field:relatedListColumns`.
export const entry: SemanticMigration = {
  id: 'field-related-list-columns-retired',
  surface: 'object.fields.<fk>.relatedListColumns and objectExtensions[].fields.<fk>.relatedListColumns on a lookup '
    + 'or master_detail field',
  replacement: 'A related list\'s columns are `columns` on the parent\'s `relatedLists` entry `{ list, columns }` '
    + '(`list` is the child, or `child.field` when the child has several relationships to the parent; add `\'*\'` '
    + 'after it to keep the other lists), or `tableColumns` on the field group of the parent that places the child '
    + 'as a table with no tab. A child another package brings declares them on that package\'s object extension of '
    + 'the parent: `place: [{ list, columns }]`. Columns equal to the child\'s `highlightFields`, led by its name field, need no key.',
  reason: 'A related list\'s columns are the parent\'s layout, not the relationship\'s. The D2 conversion '
    + '`field-related-list-columns-to-parent` moves them: onto the parent\'s `relatedLists` entry for the list '
    + '(a parent with no entry for it gets one, with the lists drawn before it named ahead and `\'*\'` after, so '
    + 'none of the lists the stack carries moves; a bare entry naming several lists of one child is split into '
    + '`child.field` entries in field order, at its position, so each keeps its own columns), onto the placing group\'s `tableColumns` where the parent\'s declared `relatedLists` gives the '
    + 'table no tab, and, for a parent another package defines, onto a list placement on this package\'s '
    + 'extension of it. What it cannot prove: a list placement\'s columns apply only where the parent declares '
    + '`relatedLists`, so under a parent that declares none the tab draws the child\'s derived columns until the '
    + 'parent\'s package declares the list or `\'*\'`, and under a parent whose entry only covers the list (the bare '
    + 'child for `child.field`, or a relationship of the child for the bare child) that entry keeps its own display '
    + 'and the placement\'s columns stay unapplied; two tabs can move: a list placement another package writes with '
    + 'no anchor stands right before `\'*\'`, so after the lists this pass names there, and a parent this pass turns '
    + 'from undeclared to declared starts applying the list placements other packages write on it; the '
    + 'registration order is the stack\'s view, so a list of another package\'s child that this stack does not carry '
    + 'stays at `\'*\'`, after the lists named ahead of it, even where its package registers first, and the lists '
    + 'this stack\'s extensions add to other packages\' children are taken in extension order; a new list placement '
    + 'with no anchor stands at the end of the named tabs, ahead of the other packages\' lists no entry names; and a stored row read alone, whose parent is not beside it, has its columns '
    + 'deleted with a notice. Code that builds object definitions must stop emitting the key.',
  acceptanceCriteria: 'No field carries `relatedListColumns`, and the parse refuses it with its prescription. Every '
    + 'related list and placed table that drew the FK\'s columns draws the same columns, with every list the stack '
    + 'carries in the same tab order (other packages\' list placements excepted, as the reason says), from '
    + 'the parent\'s `relatedLists` entry, the placing group\'s `tableColumns` or the bringing package\'s list '
    + 'placement, and `os validate` reports no new issue.',
  conversionIds: ['field-related-list-columns-to-parent'],
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
