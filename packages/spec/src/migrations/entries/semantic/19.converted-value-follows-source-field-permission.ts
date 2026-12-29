// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// A stored home amount and a stored base quantity follow the field permissions
// of the amount or quantity that declares them, as a computed field follows
// its inputs. The maintainer ruled the home amount half on 2026-12-29
// (ADR-0144 D5, note of that day); the question named amounts only. The base
// quantity half is the security seat's extension of the same rule (ADR-0158
// U7, note of that day): it was not ruled separately, and it was approved with
// the change that registered this entry. No D2 conversion: whether the holders
// of a permission set should read the amount or quantity is an access decision
// only the app's administrator can make. Stored rows and stored metadata need
// none.
export const entry: SemanticMigration = {
  id: 'converted-value-follows-source-field-permission',
  surface:
    'objects[].fields.<amount>.currencyConfig.homeAmount.field on a record-currency amount, and '
    + 'objects[].fields.<quantity>.unitConfig.baseQuantity.field on a record-unit quantity (data.FieldSchema; the '
    + 'same two keys in objectExtensions[].fields), on an object where a permission set hides the amount or '
    + 'quantity (`readable: false`), or the amount or quantity declares `requiredPermissions` or a `maskingRule`, or '
    + 'is itself a computed field',
  replacement:
    'Decide, for each permission set, whether its holders should read the converted value. If they should: let '
    + 'them read the amount or quantity that declares it, whole (delete the set\'s `readable: false` row, or grant '
    + 'the capability the field\'s `requiredPermissions` names). If they should not: change nothing. FROM a set '
    + 'with `fields: { \'invoice.amount\': { readable: false } }` whose holders read `amount_home` TO the same set '
    + '(its holders are no longer served `amount_home`), or to the set without the row (they read both). '
    + 'An amount or quantity that declares a `maskingRule` and no `requiredPermissions` is served masked to '
    + 'everyone, so no grant brings its converted value back: give the field `requiredPermissions`, or delete the '
    + '`maskingRule`. In integrations and import files used by people who are not served the amount or quantity '
    + 'whole, leave the converted field out of the payload: a save that names it is refused. No key turns the '
    + 'rule off',
  reason:
    'The home amount is the amount converted, and the base quantity is the quantity converted, so each is served '
    + 'by the field permissions of the amount or quantity that declares it, as an `expression` field is served by '
    + 'those of the fields it reads. A caller who is not served the amount or quantity whole is not served the '
    + 'converted value. Any one of these is enough: a set they hold marks it `readable: false` and no other set '
    + 'of theirs opens it (a `readable: true` row of its own, or `viewAllFields` on the object); they lack a '
    + '`requiredPermissions` capability; it is served to them masked; or it is itself computed from a field they '
    + 'may not read. For that caller the converted value is absent from records, from the answer of a write and '
    + 'from an expanded reference; a filter, sort, group or aggregate that names it is refused with '
    + 'PERMISSION_DENIED, so a dashboard widget or a dataset measure over it is refused; it is left out of the '
    + 'object\'s served fields and writable fields; a save that names it is refused with PERMISSION_DENIED, where '
    + 'before it was accepted and the value ignored; and a stored computed field that reads it follows it in turn. '
    + 'An amount or quantity with a `maskingRule` and no `requiredPermissions` is served masked to every caller, '
    + 'administrators included, so its converted value is served to nobody. `os validate` reads the two keys in '
    + '`security-rollup-source-unreadable` and `form-total-amount-unreadable` for a field a permission set hides '
    + 'or whose capability it lacks; it does not report a field masked with no `requiredPermissions`.\n\n'
    + 'NOT MOVED: the rate field, the factor fields, the currency and unit codes and the document date keep their '
    + 'own field permissions; hiding only the converted value leaves the amount or quantity readable; a caller '
    + 'served the amount or quantity whole reads the converted value as before; a `summary` roll-up over the '
    + 'converted value answers to the parent field\'s own permissions; a declaration outside `record` mode converts '
    + 'nothing and is followed by nothing; a write by a caller who is not served the amount or quantity, and that '
    + 'does not name the converted value, still stores the right converted value.\n\n'
    + 'STORED ROWS: no record and no stored metadata is rewritten, and the rule binds from the first read after the '
    + 'release runs. No mechanical rewrite exists: granting the read and withholding it are both access decisions.',
  acceptanceCriteria:
    'For every object that declares `homeAmount` or `baseQuantity`, list the permission sets that hide the declaring '
    + 'amount or quantity, the capabilities its `requiredPermissions` names, and whether it declares a `maskingRule` '
    + 'with no `requiredPermissions`, and decide as the replacement says. Then sign in as a holder of each set '
    + 'you changed and of one you left: the first reads the converted value on a record and on a dashboard that '
    + 'totals it; the second is served neither, and a save of theirs that leaves the converted field out is '
    + 'accepted. '
    + '`os validate` names a roll-up over a converted value whose amount or quantity a set hides, where the '
    + 'roll-up itself stays readable, with the warning `security-rollup-source-unreadable`.',
  relevantWhen: { kind: 'stack-declares', keys: ['objects', 'objectExtensions'] },
};
