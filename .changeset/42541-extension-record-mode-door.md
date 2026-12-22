---
'@objectstack/lint': minor
'@objectstack/metadata-protocol': minor
'@objectstack/spec': minor
---

fix(lint, metadata-protocol)!: an object extension that newly leaves a stored dataset's record-mode total ungrouped is refused at save and publish

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered dataset-record-mode-measure-ungrouped-refused) that entry registers the object save that newly leaves a stored dataset's record-mode total ungrouped as refused 422 naming the dataset; this change carries that same refusal to an object extension write, and the entry's reason is edited to name it -->

An `object_extension` write that makes a field some stored dataset totals ungrouped a `record`-mode amount or quantity (`currencyConfig.currencyMode: 'record'`, `unitConfig.unitMode: 'record'`), or re-points its code or unit field, is now refused, as the same edit on an object is. An active save and the per-item publish answer `422 INVALID_METADATA`; a package's "Publish all" answers `outcome: 'refused'` and publishes nothing; the draft verdict reports `publishable: false`. The issue, `measure-record-mode-ungrouped-refused` or `measure-derived-unit-mixed-refused`, names the dataset.

Until now an extension write never ran this rule, so it published; the dataset then stopped compiling (`400 DATASET_INVALID`) and every dashboard widget on it showed that error, a plain record count included.

Still accepted: an extension that leaves the currency or unit mode alone, a "Publish all" that carries the dataset's grouping dimension beside the extension, and an unrelated extension edit beside a dataset that was already ungrouped before it. For the same reason, an extension edit is no longer refused for a Change Owner cascade on another object that already could not run before the edit.

Fix: add a dimension over the code or unit field to the dataset in the same package publish (or before it), or point the measure at the amount's home field (`currencyConfig.homeAmount.field`). Stored metadata is not rewritten or refused at boot.
