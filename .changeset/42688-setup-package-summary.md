---
"@object-ui/app-shell": patch
---

Setup's Access overview, Positions and Permission sets open without downloading the full package list. They read each package's name and read-only state from the slim `GET /api/v1/packages/summary`, which the browser confirms with the server on every visit and does not download again while it is unchanged. Home's pending-drafts row, the Studio command palette and the action switch on a read-only app read the same slim list. Nothing on screen changes.

Clause-②: no
Metadata-protocol: none
