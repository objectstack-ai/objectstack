---
'@objectstack/service-messaging': patch
'@objectstack/plugin-security': patch
---

feat(security): the access upgrade notice says an adjustment's cell and values in Setup's words, per recipient

Clause-②: yes (widening)
Metadata-protocol: none

A keyed notification's params (`EmitInput.keyedText.params`) take a keyed-sentence param, `{ key, params, fallback }`: a catalog sentence with holes of its own, rendered in each recipient's language with its own params, else `fallback`. It is taken as a top-level param and as a list item's param. It is one level deep: its params fill a hole by themselves (text, `{ key }`, or a typed label param), never a sentence or a list. `emit()` refuses a malformed one before writing anything, and a stored row holding one is delivered as its literal. The new type is exported as `NotificationSentenceParam`, and `NotificationScalarParam` widens to include it.

`@objectstack/plugin-security`'s translation bundle carries the access vocabulary in its `messages` group, in all eleven locales: the operation words, the allowed / record-scope / app-visibility values, the default-visibility values, and one cell sentence per kind of cell. The `en` and `zh-CN` words are Setup's permission-set and upgrade-notice words. The access upgrade notice composes each adjustment's cell (for example `Deal × Create`, `Deal.Amount × Readable`, `permission set “Auditor”`, `default visibility`) and its values (`Allowed`, `Only the owner`, `Whole organization`) from them, per recipient, in place of the cell address and the stored value. A value the cell does not take is still said as stored. The plan's sentence (`os package install --dry-run`) keeps addresses and stored values.

After a real upgrade whose only findings are access adjustments, the notice's opening now says the adjustments differ from the upgraded app or no longer apply, not that the upgrade renamed, removed or collided with an item. The notification topic's label and description no longer frame every notice as an upgrade's.
