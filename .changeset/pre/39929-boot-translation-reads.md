---
'@object-ui/console': patch
---

perf(console): a returning visit asks the app's translations and the locale list while the page is still loading

Clause-②: no
Metadata-protocol: none

Who sees it: a signed-in person reopening the console, on any route.

- **Before:** `GET /i18n/translations/LANG` and `GET /i18n/locales` left only once the console had rendered and its session check had answered.
- **Now:** the page asks both while it is still parsing, beside the session check, in the language the console last booted in, and the console takes each answer instead of asking again. Every read still goes out once.
- The same rules as the shell's early reads apply: the console takes an early answer only when its own request is the same one (URL, Bearer, language, tenant header, session user, a plain `GET`, within a minute), and a session check that answers signed out or fails aborts them. A language changed since the last load costs one request, never a wrong answer.
