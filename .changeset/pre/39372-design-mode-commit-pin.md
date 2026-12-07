---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): design mode no longer saves over another admin's change; each item is refused when someone else published it after you opened it

Clause-②: no
Metadata-protocol: none

When two administrators change the same item in design mode, the second 「Save」 used to publish over the first without a word. Each item's commit now publishes pinned to the published version read when the item was opened for the mode: a dashboard, a report, a list's shared view, and an object's layout (header buttons, record tabs, field groups and highlight fields, in the object's own package or in its customization package for an installed app). When someone else published the item since, the save of that item is refused and nothing is written over their change. The draft the save wrote is taken back, the item is listed as not saved with the reason "Changed by someone else since you opened it, so your changes were not saved over theirs. They are still staged.", and its edits stay staged. Items saved before it stay saved, as with any other refused item. The app menu keeps its own rule: its edits are replayed over the menu as stored when you save, and its publish is pinned to that read.

`@object-ui/i18n` adds one key in every language: `designMode.results.changedElsewhere`.
