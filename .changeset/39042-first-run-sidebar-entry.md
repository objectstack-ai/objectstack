---
'@object-ui/console': patch
'@object-ui/app-shell': patch
---

feat(console): the first-run checklist lives at the bottom of the sidebar only, and its entry stays until every row is done

Clause-②: no
Metadata-protocol: none

An administrator's first-run checklist is no longer drawn as a card at the top of the Setup app's first page (系统概览 on a fresh install). It lives in the 「Get started n/m」 entry at the bottom of the sidebar (after the app's menu on a phone), which opens it in place.

That entry now stays until every row is done, optional rows included (email delivery, inviting colleagues, the built-in AI, connecting an external AI assistant), or until the administrator hides it with 「Hide on this device」. Before, it went away as soon as the required row (the organization's basics) was done, which left the optional rows reachable only from the Setup page card. Home's checklist card (the no-apps page, and a phone's Home) is unchanged: it still stands aside once the required rows are done.

Nothing is written to the server: hiding the checklist stays a record in this browser, and no row's state changes.

For hosts building on `@object-ui/app-shell` from this workspace: the slot that drew a host element above the Setup app's first page, `SetupFirstPageSlotProvider` (and its type `SetupFirstPageSlot`), is removed. Nothing is drawn there any more; a host that provided one drops the provider.
