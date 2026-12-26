---
'@objectstack/platform-objects': patch
---

fix(platform-objects): a Traditional Chinese reader gets the platform's Traditional Chinese text on a host without `@objectstack/service-i18n`

Clause-②: no
Metadata-protocol: none

On a host that runs the in-memory translation fallback, the platform's zh-Hant bundle was overwritten by its zh-CN text while it was loaded, because the fallback answers a locale it does not hold yet with a related one. The platform's own bundle now yields only to what is stored for exactly that locale, for every language it ships. An app's own words for a language still win in either boot order, and a language with no bundle still falls back. Hosts with `@objectstack/service-i18n` are unchanged.
