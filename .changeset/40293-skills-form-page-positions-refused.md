---
'@objectstack/skills': patch
---

fix(skills): objectstack-data's validation rules list an option label in a form's and a page's predicates as refused

Clause-②: no
Metadata-protocol: none

`rules/validation.md` § Option Values of `objectstack-data` still listed "a form's or page's `visibleWhen`" among the positions that accept an option label with no finding. `os validate` and publish refuse most of them under `display-rule-option-label` since that rule reached the `form` and `page` doors, so they move to the refused list: a `form`'s section and field `visibleWhen`; a page component's `visibleWhen` on a page with one row object (a record page's `object`, an app page's `record` binding); and the `visibleWhen` / `readonlyWhen` / `requiredWhen` of an `object-form` block's `customFields`.

Still listed as accepted, each now named: a page with no row object; the components under a block that binds a row of its own (`dataSource`, `parentDataSource`); a comparison of a field the form re-declares (a form entry with its own `options` or `type`) or of a `customFields` member; an `object-form` bound to no object; a bare form in `views[]`; and `parent.F` in any of these positions.

The `uiReadonlyWhen` item is exact now: the header read as `parent.F` is refused in a FIELD's `uiReadonlyWhen`. In an object's `uiReadonlyWhen` it is accepted, as it is on a line with no single header, which includes a line whose one `master_detail` declares a `relatedList` other than `'primary'`.

The file is no longer than before. The new items are paid for in the same file: the JSON Schema example keeps one property; the `events` and `priority` code blocks are one sentence each; two lines are gone, each restating text that stays elsewhere (the note that unmarked blocks are fragments; the pointer from § Conditional Field Rules back to § Script Validation's tool choice, which keeps the rule); and a few sentences are shorter. One of them is the last bullet of § Conditional Field Rules, which still says that a field-rule predicate is CEL, never brace-wrapped (`{field}`) and never in a Salesforce spelling (`AND`, `IN (...)`), and still sends complex predicates to `objectstack-formula`. Nothing an author can write changes.
