---
'@object-ui/components': patch
---

fix(ui): an action group member, a page header action and an element button no longer show busy behind a param or result dialog

Clause-②: no
Metadata-protocol: none

An action that collects params first, or answers with a result dialog (Setup › API keys › Create key shows the new key once), showed its button busy while the dialog waited on the person. `action:button`, `action:icon` and `action:menu` already stopped doing that. Now an `action:group` member (its own button inline, the group's trigger in a dropdown), a `page:header` action (inline or in the `⋯` menu) and an element `button` with an action behave the same way: idle while the param dialog is open, busy once the collected values are sent, and idle again when the request answers, including while a result dialog is open. A cancelled dialog leaves them idle. A second press while the run is in flight is still ignored. No metadata changed. Nothing to migrate.
