// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #42314 items 4–5 (layout ruling 7732150933 Q4/Q5 on #41407: read columns on
// `tableColumns`, entry columns on `formColumns`, the total on `amountField`) —
// `related-list-column-unknown` (`@objectstack/lint`,
// `validate-related-list-refs.ts`) refuses a placing group's dotted entry or
// total column, and judges an object extension's placing groups. Same family as
// `field-group-related-list-side-card-refused`: a cross-object judgement, not a
// parse. Semantic only, with no D2 conversion: which child field the author
// meant to enter or total is not recorded anywhere. The printed guidance below
// names no tracker id (the os migrate meta guidance pin).
export const entry: SemanticMigration = {
  id: 'placing-group-entry-and-total-columns-plain-child-field',
  surface:
    'objects[].fieldGroups[].formColumns[].name and objects[].fieldGroups[].amountField '
    + '(data.ObjectFieldGroupSchema) on a group whose relatedList places a child, written as a dotted path '
    + 'through a relationship of the child (lead_id.name) even where the path resolves; and an object '
    + 'extension\'s placing groups, objectExtensions[].fieldGroups[] and objectExtensions[].place[].group, '
    + 'whose tableColumns, formColumns[].name or amountField name no field of the child, or write an entry or '
    + 'total column as a dotted path',
  replacement:
    'Name a plain field of the child itself in formColumns[].name and amountField: the child field the '
    + 'cell writes, or the number or currency child field the grid totals. A value read through a '
    + 'relationship of the child belongs in tableColumns, the read columns, where a dotted path stays '
    + 'accepted where it resolves. On an object '
    + 'extension\'s placing group, name fields of the child the group\'s relatedList places, or remove the key '
    + 'and let the columns derive',
  reason:
    'The entry grid a placing group draws on the parent\'s create and edit forms writes each cell into a '
    + 'field of the child row itself, and its total sums a field of the child row, so a dotted '
    + 'formColumns[].name or amountField parsed, published and gave a cell that is never saved and no total '
    + '— silently. The group\'s tableColumns are read columns and keep resolving a dotted path. '
    + '`related-list-column-unknown` now refuses the dotted entry or total column at error: on `os validate`, '
    + '`os build` and `os lint`, and at the runtime metadata write door, where a save of the object (Studio, '
    + 'REST, MCP) is refused 422 INVALID_METADATA at fieldGroups[i].formColumns[j].name or '
    + 'fieldGroups[i].amountField. An object extension\'s placing groups are now judged against the child the '
    + 'same way, with the extended object as the parent, on `os validate`, `os build` and `os lint` only: an '
    + 'object_extension write does not run this check. There is no D2 conversion: which child field the '
    + 'author meant is not recorded. A STORED sys_metadata object row carrying such a group is not rewritten '
    + 'and still loads and registers unchanged; its next save through the metadata write door is refused until '
    + 'it is fixed. A value the 18-to-19 conversion field-inline-grid-keys-to-placing-group moved from a '
    + 'field\'s inline grid keys onto the placing group is copied verbatim, so a dotted inline column or total '
    + 'written there is refused here too. In-repo census before the change: no source outside tests writes a '
    + 'dotted amountField, formColumns[].name, inlineAmountField or inlineColumns name, and the example apps '
    + 'lint with no finding of this rule; deployed metadata was NOT measured. ADR-0087',
  acceptanceCriteria:
    'os validate reports no related-list-column-unknown finding at a placing group\'s formColumns[].name, '
    + 'amountField or tableColumns, on an object or an object extension, and a save of each changed object '
    + 'through the metadata write door answers 200 instead of 422. On the parent\'s create and edit forms each '
    + 'entry cell saves into the child row and the grid footer shows the total of the named child field. A '
    + 'group whose tableColumns read a resolving dotted path parses and publishes byte-identically to before.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
