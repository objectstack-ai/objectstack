// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #42462 — an object extension's placing group (`fieldGroups[]`,
// `place[].group`) whose `relatedList` names a relationship it cannot place
// (an FK declaring relatedList: false, or record pointers only) is refused
// with `related-list-group-not-body`, the extended object as the parent, on
// os validate, os build and os lint and at the object_extension save door (`@objectstack/lint`,
// `validate-related-list-refs.ts`; the sentence is
// `extensionGroupNotBodyRefusal` in `@objectstack/spec/data`). Same family as
// `object-extension-placing-group-judged-at-save`, which judges the group's
// name and columns; this entry carries what the name places. Semantic only,
// with no D2 conversion: whether the author meant to un-hide the FK, name
// another list or drop the group is not recorded anywhere. Measured on
// 19.0.0: the object_extension door judged the group's name and columns and
// stored such a group. The printed guidance below names no tracker id (the
// os migrate meta guidance pin).
export const entry: SemanticMigration = {
  id: 'object-extension-placing-group-not-body-refused',
  surface:
    'objectExtensions[].fieldGroups[] and objectExtensions[].place[].group (data.ObjectFieldGroupSchema) '
    + 'carrying a relatedList that names a relationship of the extended object no group can place: a lookup '
    + 'or master_detail field declaring relatedList: false, or record pointers only (a text field declaring '
    + 'referenceVia); saved through the object_extension metadata write door (Studio\'s layout editor on a '
    + '.custom extension, REST, MCP) as well as checked by os validate, os build and os lint',
  replacement:
    'Remove relatedList: false from the child\'s FK so it derives its list, name only a list the group may '
    + 'place as object.field, or remove the group\'s relatedList; a record pointer list is shown as a tab by '
    + 'naming it in relatedLists, never by a group',
  reason:
    'A placing group draws the body table its relatedList names inside the extended object\'s record page and '
    + 'forms. A list suppressed by relatedList: false does not exist, and a record pointer list is never a body '
    + 'table, so such a group draws nothing. An object\'s own group naming one was already refused '
    + '(related-list-group-not-body); the same group on an object extension was not: on 19.0.0 the '
    + 'object_extension write door judged only the group\'s name and columns and saved it 200, and no command '
    + 'reported it. related-list-group-not-body now refuses it at error, with the extended object as the '
    + 'parent: on os validate, os build and os lint, and at the runtime metadata write door, where a save of '
    + 'the object extension is refused 422 INVALID_METADATA at objectExtensions[0].fieldGroups[i].relatedList '
    + '(or .place[k].group.relatedList). The sentence is the object\'s, opened by the extension\'s position. '
    + 'There is no D2 conversion: what the author meant is not recorded. A STORED sys_metadata object_extension '
    + 'row carrying such a group is not rewritten and still loads and registers unchanged; its next save through '
    + 'the metadata write door is refused until it is fixed. A save of another item (the extended object, the '
    + 'child, another package\'s extension) is not charged with it. In-repo census before the change: no '
    + 'extension under examples/ declares a placing group; deployed metadata was NOT measured. ADR-0087',
  acceptanceCriteria:
    'os validate reports no related-list-group-not-body finding on an object extension\'s fieldGroups[] or '
    + 'place[].group, and a save of each changed object extension through the metadata write door answers 200 '
    + 'instead of 422; on the extended object\'s record page each such group draws the child list it names, or '
    + 'the group is gone.',
  relevantWhen: { kind: 'stack-declares', keys: ['objectExtensions'] },
};
