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
//
// #42393 widened it to the narrowing the same rule took first (the
// `placing-group-column-refs` changeset): an object's placing group whose
// `formColumns[].name` or `amountField` names no field of the child at all. On
// 19.0.0 that value sat on the FK as `inlineColumns[].name` /
// `inlineAmountField`, which nothing judged against the child (the stack's
// hydrated-column check skips an unresolved name and every typed column), and
// `field-inline-grid-keys-to-placing-group` copies it verbatim. Measured on the
// published 19.0.0 tarballs: a typed computed column naming no child field
// (`{ name: 'line_total', type: 'number', computed: true, expr: 'quantity *
// unit_price' }`) with `inlineAmountField: 'line_total'` parses and validates
// with no finding, and the Console drew it as a live, read-only column with a
// footer total while the save dropped the key as no field of the child. That
// display-only computed column is the shape the replacement names a remedy
// for: a stored child field carrying an `expression` (tableColumns is no home
// for it, as its names are judged against the child the same way).
export const entry: SemanticMigration = {
  id: 'placing-group-entry-and-total-columns-plain-child-field',
  surface:
    'objects[].fieldGroups[].formColumns[].name and objects[].fieldGroups[].amountField '
    + '(data.ObjectFieldGroupSchema) on a group whose relatedList places a child, naming no field of that '
    + 'child (a misspelt name, or a display-only computed column such as { name: \'line_total\', type: '
    + '\'number\', computed: true, expr: \'quantity * unit_price\' } that names no child field, and an '
    + 'amountField totalling it; on 19.0.0 these were a relationship field\'s inlineColumns[].name and '
    + 'inlineAmountField, which the 18-to-19 conversion field-inline-grid-keys-to-placing-group copies onto '
    + 'the group verbatim), or written as a dotted path through a relationship of the child (lead_id.name) '
    + 'even where the path resolves; and an object extension\'s placing groups, '
    + 'objectExtensions[].fieldGroups[] and objectExtensions[].place[].group, whose tableColumns, '
    + 'formColumns[].name or amountField name no field of the child, or write an entry or total column as a '
    + 'dotted path',
  replacement:
    'Name a plain field of the child itself in formColumns[].name and amountField: the child field the '
    + 'cell writes, or the number or currency child field the grid totals. A misspelt name: correct it to '
    + 'the child field it meant. A display-only computed column that names no child field: declare the value '
    + 'as a number or currency field of the child carrying an expression (expression: '
    + 'F`record.quantity * record.unit_price`), which the server computes and stores on every write and the '
    + 'grid still computes live as the row is edited, and name that field in formColumns[].name and '
    + 'amountField; or remove the column, and the amountField that totals it. Moving it to tableColumns does '
    + 'not keep it: a read column names a child field too. A value read through a relationship of the child '
    + 'belongs in tableColumns, the read columns, where a dotted path stays accepted where it resolves. On an '
    + 'object extension\'s placing group, name fields of the child the group\'s relatedList places, or remove '
    + 'the key and let the columns derive',
  reason:
    'The entry grid a placing group draws on the parent\'s create and edit forms writes each cell into a '
    + 'field of the child row itself, and its total sums a field of the child row, so a formColumns[].name or '
    + 'amountField naming no child field, or a dotted one, parsed, published and gave a cell that is never '
    + 'saved and a total of nothing stored — silently. On 19.0.0 the same value on the relationship field '
    + '(inlineColumns[].name, inlineAmountField) was judged against nothing: a typed computed column naming '
    + 'no child field drew a live read-only column whose footer total summed it, and the save dropped the '
    + 'value as no field of the child. The group\'s tableColumns are read columns and keep resolving a dotted '
    + 'path. `related-list-column-unknown` now refuses the unknown or dotted entry or total column at error: '
    + 'on `os validate`, `os build` and `os lint`, and at the runtime metadata write door, where a save of the '
    + 'object (Studio, REST, MCP) is refused 422 INVALID_METADATA at fieldGroups[i].formColumns[j].name or '
    + 'fieldGroups[i].amountField. An object extension\'s placing groups are now judged against the child the '
    + 'same way, with the extended object as the parent: on `os validate`, `os build` and `os lint`, and at '
    + 'the runtime metadata write door, where a save of the object extension (Studio, REST, MCP) is refused '
    + '422 INVALID_METADATA at objectExtensions[0].fieldGroups[i] or objectExtensions[0].place[k].group, '
    + 'followed by .tableColumns[j], .formColumns[j].name or .amountField (the save door\'s side is entry '
    + 'object-extension-placing-group-judged-at-save). There is no D2 conversion: which child field the '
    + 'author meant is not recorded. A STORED sys_metadata object row carrying such a group is not rewritten '
    + 'and still loads and registers unchanged; its next save through the metadata write door is refused until '
    + 'it is fixed. A value the 18-to-19 conversion field-inline-grid-keys-to-placing-group moved from a '
    + 'field\'s inline grid keys onto the placing group is copied verbatim, so an inline column or total naming '
    + 'no child field, or a dotted one, written there is refused here too. In-repo census before the change: no '
    + 'source outside tests writes an amountField, formColumns[].name, inlineAmountField or inlineColumns name '
    + 'that is dotted or names no child field, and the example apps lint with no finding of this rule; '
    + 'deployed metadata was NOT measured. ADR-0087',
  acceptanceCriteria:
    'os validate reports no related-list-column-unknown finding at a placing group\'s formColumns[].name, '
    + 'amountField or tableColumns, on an object or an object extension, and a save of each changed object or '
    + 'object extension through the metadata write door answers 200 instead of 422. On the parent\'s create '
    + 'and edit forms each '
    + 'entry cell saves into the child row, a computed value moved onto a child field is stored with the row, '
    + 'and the grid footer shows the total of the named child field. A group whose tableColumns read a '
    + 'resolving dotted path parses and publishes byte-identically to before.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
