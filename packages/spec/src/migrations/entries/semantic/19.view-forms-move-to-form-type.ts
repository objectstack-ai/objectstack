// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// objectstack-ai/objectstack#37112 (ADR-0159 card ⑤b, D7) — the D3 entry of
// `view-forms-to-form-items`. `view` holds lists only from protocol 19: each
// form a stack authors in `views[]` moves to `forms[]`. What the move cannot
// decide is left in place and listed per site by `os migrate meta --from 18`.
export const entry: SemanticMigration = {
  id: 'view-forms-move-to-form-type',
  surface:
    'view.form, view.formViews.<key> and a `viewKind: \'form\'` view item — a form leaves `view` and is a '
    + '`form` item (`forms:`)',
  replacement:
    'a `form` item, `{ name: \'OBJECT.KEY\', object: \'OBJECT\', …body }`, under the name the form is served '
    + 'as today, with its `sharing` block, switch and `overrides` declaration as written. An internal record '
    + 'form (the container\'s `form`, `formViews.default` or `formViews.create`, or an item that is '
    + '`isDefault` or named `OBJECT.create`, with no public link, no `type: \'form\'` action that opens it and '
    + 'no `overrides`) is deleted: New and Edit lay a record out by the object\'s `fieldGroups`',
  reason:
    'From protocol 19 `view` holds lists only. The conversion `view-forms-to-form-items` moves every form it '
    + 'can move without loss, and leaves the rest in place with a line of its own in `os migrate meta`: a form whose `data.object` disagrees with '
    + 'the object its container binds, a `data` binding that is not a plain object binding, a key a `form` '
    + 'item does not carry (an audience gate among them, which a move would drop), a name `forms:` already '
    + 'holds, and a body that cannot be read. Each is a decision about the form, not a rewrite. Two moved '
    + 'cases are listed too: two forms that declare one public address (a retired form that keeps its link '
    + 'beside its successor), where the retired one\'s `sharing.publicLink` is cleared by hand; and a form '
    + 'that declares `overrides`, which moves whatever its body because this command cannot read the base '
    + 'package — `os validate` refuses it where the base ships no form of that name. ⛔ A form that declares '
    + 'a `sharing.publicLink`, switched on or off, is never deleted: a switched-off form that keeps its link '
    + 'is the withdrawal that keeps its address closed. Stored `view` rows are not rewritten by this '
    + 'conversion: `os migrate protocol --to 19 --apply` moves them, and switches only when nothing is left',
  acceptanceCriteria:
    'No `views[]` entry carries `form`, `formViews` or `viewKind: \'form\'`; the protocol 19 run of `os migrate '
    + 'meta` lists no form left in place; `os validate` passes, with no `declared_package_ships_no_such_item` error on a '
    + 'moved override; every public address answers as it did before the upgrade (a switched-off form still '
    + 'refuses); and `os migrate protocol --to 19` previews a deployment that can switch.',
  conversionIds: ['view-forms-to-form-items'],
};
