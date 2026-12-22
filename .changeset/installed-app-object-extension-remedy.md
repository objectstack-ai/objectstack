---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a refused save of an installed app's object names the extension that is accepted

Saving an installed app's `object` in place, naming the app's own package, is refused with `ITEM_LOCKED` (403). The refusal said "Edit the source artifact and redeploy", which an administrator of an installed app cannot do. It now says to save an `object_extension` under the object's name in the app's paired `.custom` package, which adds fields and validation rules or changes labels. The same refusal for a `position` now names the adjustment in Setup. Codes, statuses, `lockSource` and which writes are refused are unchanged.

Clause-②: no
Metadata-protocol: none
