---
'@objectstack/service-settings': patch
'@objectstack/plugin-audit': patch
---

fix(service-settings,plugin-audit): the Localization page lists months, currencies and time zones in Spanish and Japanese

Clause-②: no
Metadata-protocol: none

On Setup › Localization, the fiscal year start, default currency and default time zone lists were in English for Spanish and Japanese readers, on a page that is otherwise translated. Every option now reads in those two languages, as it does in the others. Stored values are unchanged.

In Simplified Chinese, the activity log's `Origin` field reads 来源. It read 来源代码, which means source code.
