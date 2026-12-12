---
'@objectstack/objectql': minor
'@objectstack/spec': minor
---

fix(objectql)!: an extension's two-segment `currencyField` whose first segment is no master_detail is refused at the save

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered record-currency-path-via-extension-judged-as-served -->

**BREAKING** accept-set narrowing of the record-currency follow door (ADR-0144 D2, amended). A record-mode amount that an `objectExtensions` entry or an `object_extension` item adds, whose `currencyField` is a two-segment path `FIELD.CODE` and whose first segment is not a `master_detail` field of the object as served (a field the object does not hold, the amount itself, a `lookup`, or any other type), is now refused 422 `INVALID_METADATA`. The refusal names the object, the field and the pointer, says why the first segment cannot carry a child to a parent's currency, and lists the object's `master_detail` candidates. An object body was already refused the same pointer at parse; an extension could not be judged there, because its first segment may be a field only the owner or another extension declares, and the served-object door read only a path whose first segment is a `master_detail`. Such an extension was saved 200 and served, and every later write of the amount was refused `ERR_CURRENCY_CODE_REQUIRED`.

- **Where it is asked.** A published single save of an `object_extension` item (PUT `/api/v1/meta/object_extension/NAME`), the batch writers, and an install, upgrade or reload on a running server, as for the other follow-door pairs. Also the owner of the extended object, re-registering with the first segment an extension's amount starts at turned into a non-`master_detail` field: the refusal names the package that adds the amount, before its remedy. On a server that already serves such an amount (a cold boot registers it unasked), a single save and the batch writers judge against the slot left empty, so these are refused too: any published single save or batch-writer row of the owner, changed or not, and an unchanged re-publish of that extension. Not the cold boot.
- **Not refused.** A path whose first segment is a `master_detail` the owner, another enabled extension or the same body declares (its second segment is judged as before), and an install, upgrade or reload that leaves such a pointer as it found it.

Fix: start the path at a `master_detail` field of the extended object (`currencyField: 'MASTER_DETAIL.CODE'`), make the first segment a `master_detail`, or name a code field of the extended object in one segment. An owner refused over an extension's amount it did not change is corrected through the extension's package: it is saved or upgraded with the pointer corrected, or uninstalled, and the owner is then saved again unchanged.
