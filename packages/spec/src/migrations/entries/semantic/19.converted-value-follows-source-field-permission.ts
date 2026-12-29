// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// Maintainer ruling of 2026-12-29 (ADR-0144 D5 and ADR-0158 U7, notes of that
// day): a stored home amount and a stored base quantity follow the field
// permissions of the amount or quantity that declares them, as a computed
// field follows its inputs. No D2 conversion: whether the holders of a
// permission set should read the amount or quantity is an access decision only
// the app's administrator can make. Stored rows and stored metadata need none.
export const entry: SemanticMigration = {
  id: 'converted-value-follows-source-field-permission',
  surface:
    'objects[].fields.<amount>.currencyConfig.homeAmount.field on a record-currency amount, and '
    + 'objects[].fields.<quantity>.unitConfig.baseQuantity.field on a record-unit quantity (data.FieldSchema; the '
    + 'same two keys in objectExtensions[].fields), on an object where a permission set hides the amount or '
    + 'quantity (`readable: false`), or the amount or quantity declares `requiredPermissions` or a `maskingRule`, or '
    + 'is itself a computed field',
  replacement:
    'Decide, for each permission set, whether its holders should read the converted value. If they should: grant '
    + 'the set read on the amount or quantity that declares it (delete the `readable: false` row, or grant the '
    + 'capability its `requiredPermissions` or its masking rule\'s `requiredPermissions` names). If they should not: '
    + 'change nothing. FROM a set with `fields: { \'invoice.amount\': { readable: false } }` whose holders read '
    + '`amount_home` TO the same set (its holders are no longer served `amount_home`), or to the set without the '
    + 'row (they read both). No key turns the rule off',
  reason:
    'The home amount is the amount converted, and the base quantity is the quantity converted, so each is served '
    + 'by the field permissions of the amount or quantity that declares it, as an `expression` field is served by '
    + 'those of the fields it reads. A caller who is not served the amount or quantity whole (hidden by every set '
    + 'they hold, a `requiredPermissions` capability they lack, served masked, or itself computed from a field they '
    + 'may not read) is not served the converted value: it is absent from records, from the answer of a write and '
    + 'from an expanded reference; a filter, sort, group or aggregate that names it is refused with '
    + 'PERMISSION_DENIED, so a dashboard widget or a dataset measure over it is refused for that caller; it is '
    + 'left out of the object\'s served fields and writable fields; and a stored computed field that reads it '
    + 'follows it in turn. `os validate` reads the two keys the same way in `security-rollup-source-unreadable` and '
    + '`form-total-amount-unreadable`.\n\n'
    + 'NOT MOVED: the rate field, the factor fields, the currency and unit codes and the document date keep their '
    + 'own field permissions; hiding only the converted value leaves the amount or quantity readable; a caller '
    + 'served the amount or quantity whole reads the converted value as before; a `summary` roll-up over the '
    + 'converted value answers to the parent field\'s own permissions; a declaration outside `record` mode converts '
    + 'nothing and is followed by nothing; a write by a caller who is not served the amount or quantity still '
    + 'stores the right converted value.\n\n'
    + 'STORED ROWS: no record and no stored metadata is rewritten, and the rule binds from the first read after the '
    + 'release runs. No mechanical rewrite exists: granting the read and withholding it are both access decisions.',
  acceptanceCriteria:
    'For every object that declares `homeAmount` or `baseQuantity`, list the permission sets that hide the declaring '
    + 'amount or quantity, and the capabilities its `requiredPermissions` and masking rule name, and decide as the '
    + 'replacement says. Then sign in as a holder of each set you changed and of one you left: the first reads the '
    + 'converted value on a record and on a dashboard that totals it; the second is served neither. '
    + '`os validate` names a roll-up over a converted value whose amount or quantity a set hides, where the '
    + 'roll-up itself stays readable, with the warning `security-rollup-source-unreadable`.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
