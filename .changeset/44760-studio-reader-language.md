---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): a new dashboard card is titled in the author's language, and an item's history and a flow's runs no longer show English codes

Clause-②: yes (widening)
Metadata-protocol: none

- **A new dashboard card.** Its default title is written in the author's display language: 新饼图 in a Chinese console, "New pie chart" in an English one. The three places that add a card (the canvas, the dashboard panel, the page's design mode) write the same title. The number card is now titled "New metric", without "(kpi)". Titles already stored do not change.
- **An item's history.** The notes the server writes itself read in the reader's language, rows already stored included: a rollback names the version it went back to, and a publish of the whole package and an undone publish say so. A plain publish shows no note, because its badge says it. A note a person wrote is shown as written. The history list in the permission set matrix now follows the session's language, where it showed English badges.
- **A flow's runs.** A step's status and node type, a run's status and what started it read in words, in the names the flow designer uses. A node type a plugin adds reads by the name its descriptor carries, and keeps its code when it has none. On a narrow screen a failed step's error moves below its row, where it used to cut the step's name.
- **`@object-ui/i18n`** gains the keys for these words in the `studio` namespace.
