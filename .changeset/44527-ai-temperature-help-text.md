---
'@objectstack/service-settings': patch
---

fix(service-settings): the Temperature help text on the AI settings page says who the setting applies to

Clause-②: no
Metadata-protocol: none

The text said only "0 = deterministic, 2 = highly creative." It now also says, in every language of the page, that the built-in assistant uses 0.2 until the setting is changed, that an agent or a request with its own temperature keeps it, and that some models ignore the setting.

The setting itself is unchanged: 0 to 2, no enforced step, default 0.7.
