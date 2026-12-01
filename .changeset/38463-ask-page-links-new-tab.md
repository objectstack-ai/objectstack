---
'@object-ui/app-shell': patch
---

feat(app-shell): links in an answer on the app's AI inquiry page (`ai:chat`) open in a new tab

Clause-②: no
Metadata-protocol: none

On an app's AI inquiry page only, clicking a link in an answer no longer replaces the page, so the conversation stays where it was.

- An in-app record link or citation, a list link, and a draft review card's App Studio link open in a new tab. The tab opens the same address a same-tab click opened before, under the console's base path, with `?section=` for a cited section.
- The AI drawer is unchanged: its links still open in the same tab (ui ADR-0057 A3).
- On both, the record-write card's "open full form" button still opens in the same tab, because the proposed values travel with that navigation and a new tab would not receive them.
- External links are unchanged: they already open in a new tab after the link-safety confirmation.

`ChatPane` and `ChatDockConversation` gain an optional `openLinksInNewTab` for a host that keeps its conversation in place. The drawer passes none.

Nothing to migrate.
