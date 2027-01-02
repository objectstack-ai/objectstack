---
"@objectstack/lint": minor
---

feat(lint): a calendar view may be filtered by a field of a related record

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up owed — skills/objectstack-ui/rules/list-views.md

`list-view-field-dotted` refused a condition such as `account.industry` in the `filter` of a `calendar` view, because the view's subscription link sent the condition in a form the server refuses. Since 19.1.0 the link serves it, so the refusal had no reason left.

- **Accepted now.** A calendar view's `filter` may name one field of a related record wherever a list view's may: in an app package (`os validate`, `os build`) and when a shared view is saved on a running platform.
- **Still refused, as in any list view.** A formula field of the related object, a related object the data API does not list, a view of the audit log, `userFilters`, and a view that a page names in a block other than `list-view`.
- **Platform version.** Require 19.1.0 or later in the package's `engines`, as for a column of a related record.
