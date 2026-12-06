---
'@objectstack/service-settings': patch
---

fix(service-settings): the home-currency lock names the objects that use it in the caller's language

Clause-②: no
Metadata-protocol: none

The Localization page's statement and the refused-save message for `localization.currency` list the objects that use the home currency. They used the objects' authored labels. A zh-CN admin read 「已被 1 个对象（Invoice）和 4 条汇率使用」 while the navigation named the same object 「发票」.

- The objects are now named by the object's translated label. It is negotiated the way the metadata route negotiates it: the i18n service's bundle, the request locale, the declared fallback and the source locale. A renamed packaged object reads its new name.
- With no i18n service, no request locale, or a service that fails, the authored label is used, as before.
- The refusal's `constraint.objects` still carries the machine names (objectstack#39710).
