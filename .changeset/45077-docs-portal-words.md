---
'@object-ui/console': patch
'@object-ui/i18n': patch
---

fix(console): the documentation page of an app follows the session language, and a failed load is not called missing documentation (#45077)

Clause-②: yes (widening)
Metadata-protocol: none

- The documentation page of an app (`/apps/APP/docs`) said three things in English whatever the session language was: the article count on each card, the sentence for an app with no documentation, and the link under it. They now follow the session language. The link reads "All documentation", the words the sidebar already uses for that link.
- When the list of documents failed to load, a single name under the portal (`/docs/NAME`) said that no book or document with that name is installed, and the documentation page of an app said that the app ships no documentation. Both now say that the documentation could not be loaded, with the reason the server gave.

`@object-ui/i18n` gains one key under `help`: `appHasNoDocs`.
