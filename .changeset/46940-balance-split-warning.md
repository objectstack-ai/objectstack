---
'@objectstack/spec': patch
'@objectstack/lint': patch
'@objectstack/service-analytics': patch
---

A report, dashboard widget or chart that groups a balance measure in a way its query is refused for is now warned about where it is saved.

Clause-②: yes (widening)
Metadata-protocol: none

A dataset measure with `balance` cannot be grouped by its own date with no bucket size, by that date in two columns, or together with a balance on another date by both dates. The query answers `400 DATASET_INVALID`, and only the person who opened the dashboard was told. `os validate`, `os build`, `os lint` and the save of a dashboard, report, view, object or page now answer the warning `balance-measure-split-refused`, which names the measure, the date and the repair, in the saver's language. It is a warning: the item still saves, and every query is answered or refused as before.

`@objectstack/spec/ui` exports the judgement both sides read, `judgeBalanceSplit`.
