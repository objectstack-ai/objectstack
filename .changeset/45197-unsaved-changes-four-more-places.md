---
'@object-ui/react': patch
'@object-ui/components': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-detail': patch
'@object-ui/app-shell': patch
---

fix(ui): moving the stage, a deleted line, a link and a field edited in place follow the record page's unsaved changes

Clause-②: yes (widening) — `GridCellSelection` takes an optional `isRecordGone`, `InlineEditProvider` an optional `record`, and `@object-ui/react` exports `draftHoldsChanges`
Metadata-protocol: none

These places did not follow the rule that a record page's actions wait while it holds changes nobody has saved:

- **The stage.** `record:path` with `allowStageChange` and the stage menu beside the record's name could still move the record. Their stages are now off, with the reason, until the page has saved or cancelled.
- **A refused cell whose line is then deleted** kept the page's actions off with nothing left on the page to save or cancel. The edit now goes with its record, whoever deleted it. A line that is only on another page or filtered out keeps its edit.
- **A cell typed while its own row was still being saved** was lost without a question when the page was left before it was sent. Leaving now asks.
- **A link of an authored page** (an `a` block) asked twice before leaving. It asks once, whether its address is written with a leading slash or without.
- **A field edited in place** was dropped without a question. Leaving by a link, a menu, a shortcut, an action that opens an address, or by closing or reloading the tab now asks. The browser's Back and Forward do not ask, as before. A value typed back to the stored one is no change: it holds nothing and asks nothing. A record opened in a panel over the page, from a board or a calendar on it, is compared with its own stored values, not with the page's.
