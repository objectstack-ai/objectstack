---
"@object-ui/console": patch
"@object-ui/app-shell": patch
---

perf(console): an unfinished first-run checklist is drawn from the last answers instead of ten reads on every page load

Clause-②: no
Metadata-protocol: none

An unfinished first-run checklist no longer sends its reads again on every full page load. The administrator's browser keeps each answer (settings, colleagues, connected assistant, first record) and draws the "Get started" count from it. A question is asked again when the list is opened, after a change made in this browser to what decides the row, or once its answer is ten minutes old. A first record that was created is not asked again.

An organization's Members and Invitations pages, and the page that authorizes an AI assistant, now announce what they changed, as the record pages do, so the count follows an invitation or an authorization made there.
