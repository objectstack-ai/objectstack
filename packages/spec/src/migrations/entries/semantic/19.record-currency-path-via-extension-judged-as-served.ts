// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// The upgrade-guide entry of the record-currency follow door (ADR-0144 D2) as
// it now judges the first segment of a TWO-SEGMENT `currencyField` on an amount
// an extension adds: against the object as the server serves it. No D2
// conversion: which field starts the path is the author's to say.
export const entry: SemanticMigration = {
  id: 'record-currency-path-via-extension-judged-as-served',
  surface:
    'data.Field.currencyConfig on a field an `objectExtensions` entry (or a stored `object_extension` item) adds to '
    + 'an object: a record-mode amount whose `currencyField` is a two-segment path `FIELD.CODE` and whose first '
    + 'segment is not a `master_detail` field of the object as the server serves it (its base, every enabled '
    + 'extension, and the incoming body). Where it is asked: a published single save of an `object_extension` item '
    + 'through the `/meta` doors (PUT /api/v1/meta/object_extension/NAME), the batch writers, and an install, '
    + 'upgrade or reload on a running server. Also the owner of the extended object, re-registering with the first '
    + 'segment an extension\'s amount starts at turned into a non-`master_detail` field. On a server that already '
    + 'serves such an amount (a cold boot registers it unasked), also any published single save or batch-writer row '
    + 'of the owner, changed or not, and an unchanged re-publish of that extension. Not the cold boot',
  replacement:
    'Start the path at a `master_detail` field of the extended object (`currencyField: \'MASTER_DETAIL.CODE\'`; the '
    + 'refusal lists the candidates), make the first segment a `master_detail`, or name a code field of the extended '
    + 'object in one segment. When the owner of the extended object is refused because it turns that first segment '
    + 'into a non-`master_detail`, the refusal names the package that adds the amount: keep the field, or have that '
    + 'package move its amount first. When the owner is refused over an extension\'s amount it did not change (a '
    + 'published single save or batch-writer row of the owner while that amount already starts at no `master_detail`), '
    + 'the correction is the extension\'s package: it is saved or upgraded with the pointer corrected, or uninstalled, '
    + 'and the owner is then saved again unchanged. An unchanged re-publish of such an extension is refused the same '
    + 'way: correct its pointer as above before saving it',
  reason:
    'An object body whose record-mode amount names a two-segment path starting at a field that is no `master_detail` '
    + 'is refused 422 INVALID_METADATA at parse. An extension cannot be judged there, because its first segment may '
    + 'be a field only the owner or another extension declares, and the served-object door read only a path whose '
    + 'first segment is a `master_detail`. Such an extension was saved 200 and served, and every later write of the '
    + 'amount was refused ERR_CURRENCY_CODE_REQUIRED. The door now judges the first segment against the object as '
    + 'served, so the save is refused 422 INVALID_METADATA naming the object, the field and the pointer, and a path '
    + 'starting at a `master_detail` the owner or another enabled extension declares is saved as before. An install, '
    + 'upgrade or reload that leaves such a pointer as it found it is not refused over it. A single save and the batch '
    + 'writers judge against the slot left empty, so re-publishing an unchanged extension whose pointer a cold boot '
    + 'admitted is refused there, and so is a published single save or batch-writer row of the owner while an '
    + 'extension\'s amount starts at no `master_detail`, changed or not. Packages installed before '
    + 'this release keep loading at every boot, which is not asked. There is no mechanical rewrite: only the author '
    + 'knows which field carries the child to its parent\'s currency',
  acceptanceCriteria:
    'PUT /api/v1/meta/object_extension/OBJECT?package=PKG with a record-mode amount whose currencyField starts at a '
    + 'master_detail field of the object (for example `order.currency_code`) answers 200, the served object carries '
    + 'the amount, and a write of the amount is stored with the parent\'s code',
};
