---
'@objectstack/platform-objects': patch
---

fix(platform-objects): the knowledge source form's "Order for the asker" help text in Chinese (Simplified), Japanese and Spanish no longer ends in a cut English half-sentence

Clause-②: no
Metadata-protocol: none

The `source.affinity` help text in the zh-CN, ja-JP and es-ES translation bundles carried a full translation followed by the English source from its second example onward. Each now holds the translated sentence alone. The other seven non-English bundles still serve the untranslated English text whole, unchanged by this fix.
