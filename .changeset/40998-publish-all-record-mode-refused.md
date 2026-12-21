---
'@objectstack/lint': minor
'@objectstack/metadata-protocol': minor
'@objectstack/spec': minor
---

fix(metadata-protocol)!: "Publish all" and a package-bound object draft's verdict refuse an object edit that newly leaves a stored dataset's record-mode total ungrouped

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered dataset-record-mode-measure-ungrouped-refused) that entry registers the object save that newly leaves a stored dataset's record-mode total ungrouped as refused 422 naming the dataset; this change carries that same refusal to a package's "Publish all" and the package-bound draft verdict, and the entry's reason is edited to name them among the doors that refuse -->

An object edit that makes a field some stored dataset totals ungrouped a `record`-mode amount or quantity (`currencyConfig.currencyMode: 'record'`, `unitConfig.unitMode: 'record'`), or re-points its code or unit field, is now refused at a package's "Publish all" too, and the draft verdict of a package-bound object draft reports it (`publishable: false`). The batch answers `outcome: 'refused'` with `INVALID_METADATA` on the object, the issue `measure-record-mode-ungrouped-refused` (or `measure-derived-unit-mixed-refused`) located on the dataset, and nothing publishes.

Until now those two doors judged the edit against the package's drafts with the edited object among them, so the dataset already read as ungrouped and the edit published; the dataset then stopped compiling (`400 DATASET_INVALID`) and every widget on it stopped. The object's active save, its per-item publish and the draft verdict of an object outside a package already refused it.

Still accepted: a "Publish all" that carries the dataset's grouping dimension beside the object edit, and an unrelated object edit beside a dataset that was already ungrouped before it. A draft that breaks a live sibling under any other rule publishes exactly as before.

Fix: add a dimension over the code or unit field to the dataset in the same package publish (or before it), or point the measure at the amount's home field (`currencyConfig.homeAmount.field`). Stored metadata is not rewritten or refused at boot.
