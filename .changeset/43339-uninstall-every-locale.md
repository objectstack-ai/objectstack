---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): uninstalling a package removes its email templates in every language

Clause-②: no
Metadata-protocol: none

Uninstalling an app that stored an email template in a second language used to report that template as deleted while its translated version stayed stored. The uninstall now removes the template in every language, published and draft, and its answer counts each one. If a stored item cannot be reached, the uninstall no longer counts it as deleted, and the server log names it.
