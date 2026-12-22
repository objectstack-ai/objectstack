// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #42738 — a line grid is totalled only where the metadata names the column
// (#41386, maintainer ruling 7720512413, 「元数据明确写了合计的才合计」). The
// change shipped with no entry here, so the upgrade took a total away and said
// nothing. No D2 conversion writes the guessed column back: 19.0 picked it by
// type and name, and could sum quantities or unit prices, so which column is a
// total is the author's to say. `os migrate meta` lists the grids one by one
// (`packages/cli/src/utils/lost-grid-totals.ts`), keyed on this id being in the
// run's notices. The printed guidance below names no tracker id (the os migrate
// meta guidance pin).
export const entry: SemanticMigration = {
  id: 'inline-grid-total-only-where-declared',
  surface:
    'a field group that places a child (`fieldGroups[].relatedList` of an object or an object extension, and '
    + '`objectExtensions[].place[].group`), and each `object-master-detail-form` `details[]` entry of a page, '
    + 'that names no `amountField`, where the child\'s line grid has a number or currency column',
  replacement:
    'To keep the total, write `amountField` on that field group or detail entry, naming the child column to '
    + 'sum: `{ key: \'lines\', label: \'Lines\', relatedList: \'invoice_line\', amountField: \'amount\' }`. To accept the change, '
    + 'write nothing: the grid then shows no total. `os migrate meta --from 19.0` lists each such grid in the '
    + 'stack with the path to edit and the column 19.0 summed there; check that the column is one worth adding '
    + 'up before keeping it. A JSX page\'s `subforms` entry is not in that list and takes the same '
    + '`amountField`',
  reason:
    'Up to 19.0.0 a line grid summed a column the metadata never named: a computed number or currency column, '
    + 'else one named amount, total, subtotal, line_total, line_amount or net_amount, else the last currency '
    + 'column, else the last number column. The forms guessed over the grid\'s own columns, and drew no total '
    + 'where every one of them stated a `type`; the record page\'s edit state guessed over the columns derived '
    + 'from the child, so the two could sum different columns. A grid of quantities or unit prices could show their sum as if it '
    + 'were the amount owed. A total is now drawn only where it is declared. That covers the running total under '
    + 'the grid on the parent\'s create and edit forms and in the record page\'s edit state, and the Subtotal, '
    + 'Tax and Total block those forms draw for a parent with a `tax_rate` field. The metadata is unchanged and '
    + 'still parses, so `os validate` and `os build` report nothing, which is why this is registered. No stored '
    + 'value changes: the totals are drawn, not saved. Measured on the 19.0.0 example apps: the showcase loses '
    + 'the total of five grids, its invoice form\'s Subtotal, Tax and Total among them, and the CRM app, which '
    + 'declares its total, loses none. Deployed metadata was NOT measured. ADR-0087',
  acceptanceCriteria:
    'Every grid the upgrade listed either names an `amountField`, and the parent\'s create form shows that '
    + 'column\'s total under the lines (with Subtotal, Tax and Total where the parent has a `tax_rate` field), '
    + 'or is meant to show no total. `os validate` reports no new issue.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions', 'pages'] },
};
