// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #42394 — an object extension's placing groups (`fieldGroups[]`,
// `place[].group`) are judged at the object_extension save door, and their
// `relatedList` name is judged at every door (`@objectstack/lint`,
// `validate-related-list-refs.ts`, dispatched through the reference-integrity
// suite entry in `authoring-rules.ts`). Same family as
// `placing-group-entry-and-total-columns-plain-child-field`, which judges the
// group's columns on the CLI; this entry carries the save door on its own.
// Semantic only, with no D2 conversion: which child the author meant the group
// to place is not recorded anywhere. Measured on 19.0.0: the object_extension
// door ran no reference-integrity rule and stored a group naming no inbound
// relationship. The printed guidance below names no tracker id (the os migrate
// meta guidance pin).
export const entry: SemanticMigration = {
  id: 'object-extension-placing-group-judged-at-save',
  surface:
    'objectExtensions[].fieldGroups[] and objectExtensions[].place[].group (data.ObjectFieldGroupSchema) '
    + 'carrying a relatedList: a relatedList naming no inbound relationship of the extended object (no '
    + 'lookup / master_detail field of that child references it, nor a record pointer), and tableColumns, '
    + 'formColumns[].name or amountField naming no field of the child, or an entry or total column written '
    + 'as a dotted path; saved through the object_extension metadata write door (Studio\'s layout editor on a '
    + '.custom extension, REST, MCP) as well as checked by os validate, os build and os lint',
  replacement:
    'Name in relatedList a child object holding a lookup or master_detail field that references the extended '
    + 'object, or object.field when that child has more than one; name in tableColumns, formColumns[].name '
    + 'and amountField fields of that child (plain child fields for the entry and total columns), or remove '
    + 'the key and let the columns derive',
  reason:
    'A placing group an object extension adds draws the child list its relatedList names inside the '
    + 'extended object\'s record page and forms. On 19.0.0 the object_extension write door ran no reference '
    + 'check, so a group naming no inbound relationship, or columns no field of the child carries, saved '
    + '200 and drew nothing (or a column never filled) — silently. On the CLI, `os validate` and `os build` '
    + 'already refused a place[].group relatedList naming no child of the extension\'s own package that points '
    + 'at the extended object, but an extension\'s fieldGroups[] relatedList name was judged by no command, '
    + 'and the lint rule judged neither. `related-list-ref-unknown` now refuses the relatedList name '
    + 'and `related-list-column-unknown` the columns, at error, with the extended object as the parent: on '
    + '`os validate`, `os build` and `os lint`, and at the runtime metadata write door, where a save of the '
    + 'object extension is refused 422 INVALID_METADATA at objectExtensions[0].fieldGroups[i].relatedList, '
    + '.tableColumns[j], .formColumns[j].name or .amountField (and the same under place[k].group). Under a '
    + 'package scope the door judges a child it can see: one of the writing package\'s closure; a child '
    + 'outside it is left unjudged. A built artifact reports each extension group once. There is no D2 '
    + 'conversion: which child the author meant is not recorded. A STORED sys_metadata object_extension row '
    + 'carrying such a group is not rewritten and still loads and registers unchanged; its next save '
    + 'through the metadata write door is refused until it is fixed. In-repo census before the change: no '
    + 'extension under examples/ declares a placing group; deployed metadata was NOT measured. ADR-0087',
  acceptanceCriteria:
    'os validate reports no related-list-ref-unknown or related-list-column-unknown finding on an object '
    + 'extension\'s fieldGroups[] or place[].group, and a save of each changed object extension through the '
    + 'metadata write door answers 200 instead of 422; on the extended object\'s record page each such group '
    + 'draws the child list it names, with the named columns filled.',
  relevantWhen: { kind: 'stack-declares', keys: ['objectExtensions'] },
};
