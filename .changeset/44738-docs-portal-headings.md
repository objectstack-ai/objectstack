---
'@object-ui/console': patch
'@object-ui/i18n': patch
---

fix(console): the docs portal states a refused, missing or failed page in the session language (#44738)

Clause-②: no
Metadata-protocol: none

A reader refused a manual page, or opening one that is not installed, saw an English heading whatever the session language was. That heading, the sentence under "Documentation not found", the "Failed to load documentation" heading, and the empty and unknown book messages now follow the session language, in every built-in language pack. The reason the server gives for a refusal is shown as served.
