---
'@objectstack/cli': patch
'@objectstack/lint': patch
---

Clause-②: yes (widening)
Metadata-protocol: none

`os lint --item FILE --type TYPE` gives the verdict of more rules on one item. A rule that goes through every collection and judges each entry by itself (filter tokens, empty filter combinators, visibility predicates, action and hook bodies, the reserved word "role", properties nothing reads) now judges the item; before, one look at another collection put the whole rule under "not run". A rule made of parts is judged part by part: the reference-integrity suite member by member, and the expression rule for the passes that the save door runs on one view or page. For one plain item of each type, an object goes from 7 to 24 judged rules, a view from 1 to 7, a dashboard from 1 to 4, an app from 0 to 4 and a page from 9 to 13.

A rule that needs the rest of the app is still named and its findings are still not reported. That includes a rule that reads only the item's own type but needs another item of it, such as the object that this object's tree view shows; it is listed with `otherItems: true`.

A view body that only the metadata door takes (a standalone view item or a flattened list overlay) is judged as that. A rule that would say something else of the same list view inside a container, where an app holds it, is listed with `placement: true`, and the naming and label conventions of a container are listed as not run. Before, those conventions failed such a body for its dotted name and for the missing `list.label`.

`--json` gains `judgedParts` (`rule`, `part`), and an entry of `notJudged` may carry `parts` (each part that could not judge the item, with what it read), `otherItems: true` and `placement: true`. `judged`, `notJudged[].rule` and `notJudged[].reads` keep their meaning; `reads` no longer lists a collection the rule only went through.

`@objectstack/lint` exports `recordStackReads` (it returns a `RecordingStack`) and `EVERY_STACK_KEY`, and an `AuthoringRule` may name its `members` or `passes` (`AuthoringRulePart`). What `os lint`, `os validate`, `os build` and the save door report on a whole app does not change.
