---
'@objectstack/types': patch
---

fix(i18n): a project that declares a regional language tag keeps its own names for the platform's objects

Clause-②: no
Metadata-protocol: none

A project can declare a regional tag that the platform's language list does not have, such as `de-DE`, `en-GB`, `fr-FR` or `ko-KR`. A reader who picked German or English in the Console asks for `de` or `en`, and saw the platform's names for its objects, fields and options even where the project had renamed them for `de-DE` or `en-GB`. On screen, and in mails, notifications, activity lines and refusals, that reader now sees the project's names first, and the platform's in the same language for every name the project does not give. A package that declares `i18n` is still read in the languages it declares.
