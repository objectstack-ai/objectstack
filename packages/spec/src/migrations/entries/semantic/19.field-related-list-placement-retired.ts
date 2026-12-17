// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #41413 (ADR-0049 enforce-or-remove; the layout ruling of #41407) — the D3
// entry of the `field-related-list-placement-removed` family. The key stays
// live (`relatedList: false`); only its layout values leave, so no
// RETIRED_KEYS_BY_MAJOR row exists for it.
export const entry: SemanticMigration = {
  id: 'field-related-list-placement-retired',
  surface: "object.fields.<fk>.relatedList: true | 'primary' on a lookup or master_detail field — the "
    + "relationship's layout values",
  replacement: 'Delete the key. To draw the child\'s table in the parent\'s record body (and inline it in the '
    + 'parent\'s form), name it in a field group of the parent: `fieldGroups: [{ key, label, relatedList: '
    + '\'<child object>.<field>\' }]` on the parent object. A list no group names is a tab. `relatedList: false` '
    + 'stays: this relationship derives no related list.',
  reason: 'Where a child\'s table sits is the parent\'s layout, not the relationship\'s. The D2 conversion '
    + '`field-related-list-placement-removed` deletes `true` (it drew a tab, which an absent key draws too) and '
    + 'deletes `\'primary\'`, inserting a group naming the list into the parent (before its trailing collapsed '
    + 'groups) where the parent is in the same stack and no group of it already does, so the table stays in the '
    + 'body. Three things change at such a site: the table keeps a tab, where a `\'primary\'` one had none (the '
    + 'author decides whether to declare `relatedLists` to drop it); the child is inlined in the parent\'s New and '
    + 'Edit forms; and on a parent with fields no group holds, the table draws above them, where the '
    + '`\'primary\'` table drew after them (a group for those fields keeps them first). What it cannot do is edit '
    + 'a parent that another package or the platform defines: there the site is listed as a TODO in sources. At '
    + 'rest the key is deleted, and the stored-row door converts each row alone, so even a parent in the same '
    + 'environment gets no group: the list shows as a tab until a field group of the parent names it. Either '
    + 'value on a field that is not a relationship is deleted too, since the parse refuses it on every type. '
    + 'Code that builds object definitions (a host, a generator) must also stop emitting the two values, which no conversion reaches.',
  acceptanceCriteria: 'No lookup or master_detail field carries `relatedList: true` or `\'primary\'`; the parse '
    + 'refuses both. Every child table meant for the parent\'s record body is named by a field group of the '
    + 'parent (`fieldGroups[].relatedList`), and `os validate` reports no new issue.',
  conversionIds: ['field-related-list-placement-removed'],
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
