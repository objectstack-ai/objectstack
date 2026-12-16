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
    + 'deletes `\'primary\'`, adding a group naming the list to the parent where the parent is in the same stack '
    + 'and no group of it already does, so the table stays in the body. What it cannot do is edit a parent that '
    + 'another package or the platform defines: there the site is listed as a TODO in sources, and at rest the '
    + 'key is deleted, so the list shows as a tab until the parent\'s owner adds the group. A group-placed table '
    + 'also keeps a tab on a parent that declares no `relatedLists`, where a `\'primary\'` one had none; the '
    + 'author decides whether to declare `relatedLists` to drop it. Code that builds object definitions (a host, '
    + 'a generator) must also stop emitting the two values, which no conversion reaches.',
  acceptanceCriteria: 'No lookup or master_detail field carries `relatedList: true` or `\'primary\'`; the parse '
    + 'refuses both. Every child table meant for the parent\'s record body is named by a field group of the '
    + 'parent (`fieldGroups[].relatedList`), and `os validate` reports no new issue.',
  conversionIds: ['field-related-list-placement-removed'],
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
