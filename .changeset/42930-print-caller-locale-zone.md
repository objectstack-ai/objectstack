---
"@objectstack/service-print": patch
---

Clause-②: no
Metadata-protocol: none

Print: a PDF now follows the caller's language and time zone. The print's browser page was opened with neither, so a user with no saved language got English labels and US dates in the PDF while the same page read in Chinese on their screen. The page is now opened in the user's saved language, else the request's `Accept-Language` when the app lists that language, else the organization's `localization.locale`, then the app's `i18n.defaultLocale`; and in the organization's `localization.timezone` (the platform saves no time zone per user). This applies to a local Chromium and to a remote print browser alike. A value the browser does not accept is dropped and logged, and the print goes on. A print refused because the record cannot be read now carries its `userMessage` in the request's language too.
