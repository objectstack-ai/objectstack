// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #38140 (ADR-0049 enforce-or-remove, maintainer ruling on the card: retire) —
// the D3 entry of the `form-view-subforms-removed` family. The key is
// registered in RETIRED_KEYS_BY_MAJOR as `ui/FormView:subforms` and
// `ui/Form:subforms`.
export const entry: SemanticMigration = {
  id: 'ui-form-view-subforms-retired',
  surface:
    'view.form.subforms, view.formViews.<key>.subforms and form.subforms — removed from the form view and '
    + 'the `form` item (the React `ObjectForm` block keeps its own prop, and the `object-master-detail-form` '
    + 'page block keeps `details`)',
  replacement:
    'a field group on the PARENT object whose `relatedList` names the child: '
    + '`{ key: \'lines\', label: \'Lines\', relatedList: \'<child>\' }` (or `\'<child>.<fk>\'` when the child '
    + 'points at the parent more than once), in the `fieldGroups` order where the table should sit. A group '
    + 'places only a body table, so when the child points at the parent through a lookup, that FK declares '
    + '`relatedList: \'primary\'` (a master_detail FK that declares no `relatedList` needs nothing); otherwise '
    + 'the stack refuses the group. Every New '
    + 'and Edit form of the object then draws the child table at that group and saves the record and its rows '
    + 'together. What an entry set beside `childObject` goes on the child\'s relationship field: `title` is '
    + '`inlineTitle`, `columns` is `inlineColumns` and `amountField` is `inlineAmountField`. `totalField` '
    + 'has no twin there: a parent total is a `summary` field on the parent, computed from the child rows. '
    + '`addLabel`, `minRows` and `maxRows` have none either. A React page that draws its own master-detail '
    + 'form writes the prop on the block: `ObjectForm` with `subforms`. Delete the key from the form',
  reason:
    'ADR-0049: the readers of a form\'s `subforms` were the console\'s record create and edit surfaces, which '
    + 'copied it from the object\'s internal form view. At 19.0.0 those stopped loading a form view (the '
    + 'protocol-19 semantic entry `internal-record-forms-not-loaded` records that change) and take a '
    + 'record\'s child tables from the object\'s field groups. The page a form opened by name or by a public '
    + 'link gets never read the key, and the public submit route writes one record, so from 19.0.0 a stored '
    + '`subforms` saves, is served and draws no table. One master-detail spelling is left, on the object. '
    + 'The D2 conversion `form-view-subforms-removed` makes each stored or existing source parse by deleting '
    + 'the key, which changes nothing a reader sees on 19. What it cannot do is place the table: whether '
    + 'the object\'s record forms inline that child, and where among the field sections, is a decision about '
    + 'the object, and a group it added would change every New and Edit form of that object. A child the '
    + 'form listed and no field group places is entered from the parent record\'s related list after the '
    + 'upgrade, not inside the parent\'s form',
  acceptanceCriteria:
    'No form view and no `form` item declares `subforms`; it is refused at parse with its prescription, and '
    + 'TypeScript rejects it at a `FormView` or `Form` position. The React `ObjectForm` block still publishes '
    + 'the prop. For each child table a form listed, either a field group of the parent object names it in '
    + '`relatedList` and New and Edit on that object draw the table where you want it, or you accept that its '
    + 'rows are entered from the record\'s related list.',
  conversionIds: ['form-view-subforms-removed'],
  relevantWhen: { kind: 'stack-declares', keys: ['views', 'viewItems', 'forms'] },
};
