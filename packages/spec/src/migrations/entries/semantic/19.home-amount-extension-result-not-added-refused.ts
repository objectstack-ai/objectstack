// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #44152 — an object extension's `homeAmount` names results the extension adds
// itself, the rule `unitConfig.baseQuantity` has from its first release. The
// refusal is `refuseDishonestHomeAmount` with `extension`
// (`packages/spec/src/data/object.zod.ts`); what only the registry's fold sees is
// refused at the write (`packages/objectql/src/extension-results.ts`). Semantic
// only, with no D2 conversion: which new field stores the result is the
// author's choice, and its rows need a recompute.
export const entry: SemanticMigration = {
  id: 'home-amount-extension-result-not-added-refused',
  surface:
    'objectExtensions[].fields.<amount>.currencyConfig.homeAmount.field and .rateField on a record-currency amount '
    + '(data.ObjectExtensionSchema), naming a field the extension does not add in its own fields, or adds without '
    + 'what an object is asked for: readonly true, no expression, a dynamic currency field for field, a number field '
    + 'with no scale below 12 for rateField. Also a rateDate that names a field the extension adds itself and that is '
    + 'no date or datetime field, and homeAmount on a field of the extension that is no stored currency field. And an '
    + 'extension that declares an amount of the object again with '
    + 'another homeAmount than the object\'s, or with none',
  replacement:
    'Add both result fields to the extension\'s fields under names the object does not have, for example '
    + 'freight_home: Field.currency({ readonly: true }) and freight_rate: Field.number({ readonly: true }), and point '
    + 'homeAmount at them. For an amount of the object, declare its homeAmount and its two result fields in the '
    + 'extension exactly as the object does, or change its display with fieldPatches. rateDate and currencyField may '
    + 'still name fields of the object; a rateDate the extension adds is a date or a datetime field',
  reason:
    'The engine writes both results, and one column has one writer: a result is a field the extension adds itself. '
    + 'The extension parse judges homeAmount as the object parse does, at fields.AMOUNT.currencyConfig.homeAmount and at '
    + 'its .field, .rateField and .rateDate; a rateDate the extension does not add is left to the engine. A result under a name the object already has, and '
    + 'an amount of the object declared again in another way, show only when the server puts the extension onto the '
    + 'object: the object is served, the boot log names the amount once, and every write that carries a value for it '
    + 'is refused with VALIDATION_FAILED. Two amounts that share one rate field across the object and an extension '
    + 'are refused too; the extension adds a rate field of its own. NOT mechanically converted: the new field\'s name '
    + 'is the author\'s choice. OLDER BUILT ARTIFACTS: an artifact with such an extension fails its '
    + 'ObjectStackDefinitionSchema parse at load, so the whole artifact is refused; rebuild it after fixing the source. STORED sys_metadata extension '
    + 'rows are kept as authored and still load, a [metadata_spec_invalid] line names one at boot, and its next save '
    + 'is refused with 422 INVALID_METADATA until it is fixed. Stored DATA rows are not changed.',
  acceptanceCriteria:
    'objectstack validate reports no issue at fields.AMOUNT.currencyConfig.homeAmount, or at its .field, .rateField or '
    + '.rateDate, of any object extension; the boot log has no [Registry] line saying that an extension declares homeAmount or an '
    + 'amount again and that every write of it is refused; a record written with a value for each changed amount '
    + 'stores its home amount and rate in the extension\'s own fields. Rows stored before are filled by '
    + 'os migrate recompute-home-amounts --object OBJECT.',
  relevantWhen: { kind: 'stack-declares', keys: ['objectExtensions'] },
};
