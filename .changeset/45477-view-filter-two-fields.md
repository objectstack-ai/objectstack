---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/metadata-protocol': minor
'@object-ui/core': minor
'@object-ui/components': minor
'@object-ui/plugin-list': minor
'@object-ui/app-shell': minor
---

feat(spec,lint): a view's filter can compare two fields of the record

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up #44628

A filter rule's `value` can name another stored field of the same record, so a list shows the records where the two differ in the way the rule says. The query engine already compares two columns; the rule had no way to ask for it, and an app kept a third field in step by an automation instead.

```ts
// more is left to deliver than is already on order
filter: [{ field: 'left_to_deliver', operator: 'greater_than', value: { $field: 'on_order' } }]
```

- **`@objectstack/spec`.** Accepted with `equals`, `not_equals`, `greater_than`, `less_than`, `greater_than_or_equal`, `less_than_or_equal`, `before` and `after`, wherever a view filter rule is written: a list view's `filter`, an any-of group, a preset tab, a page block's filter. A view of an AI solution blueprint (`BlueprintView.filters`) is the exception and refuses it. A page filter stored in the old condition form that compares two fields is now rewritten into this rule by the protocol 18 conversion, with the same meaning; it used to be left as stored and reported. The name is a bare field name; a dotted path, a list of fields and `addDays` are refused with a sentence of their own. New exports: `ViewFilterFieldReferenceSchema`, `ViewFilterFieldReference`, `VIEW_FILTER_FIELD_COMPARISON_OPERATORS` and `isViewFilterFieldReference`.
- **`@objectstack/lint`.** The named field is judged like every filter field (`list-view-field-unknown`, `page-field-unknown`). `filter-field-comparison-refused` (error) refuses two fields the query engine cannot compare (a number with a text, a formula on either side), two amounts that are not in one currency and two quantities that are not in one unit: the comparison converts nothing. For an amount or a quantity kept in each record's own currency or unit, the hint names `currencyConfig.homeAmount` or `unitConfig.baseQuantity`; for two fixed codes, or a fixed currency against the organization's, it says to declare both the same way or to store one side converted.
- **`@objectstack/metadata-protocol`.** A preset tab that names a second field the object lacks is reported on the served view. A field removal or type change names the filter rules that compare the field with another; on a type change such an entry of `stillShownBy` carries no `operator`, because the pair is what stops comparing.
- **`@object-ui/core`.** A list held in memory no longer matches an ordering between two fields when either is empty, as the server answers (`null` used to count as 0). A filter that names a field of a disabled package as its second field is left out of the read, as one that names it first already was.
- **`@object-ui/components`, `@object-ui/plugin-list`.** The filter panel hands such a value on as it is written when the row's field changes, and drops it when the operator changes to one that takes a list or a range. The filter bar's pickers read it as nothing picked. An amount kept in each record's own currency gets no "currency is" condition beside such a rule.
- **`@object-ui/app-shell`.** A filter read from a link, from the list's draft or from a personal view is judged by the second field too, as it already was by the first.

A record where either field is empty never matches an ordering, so give a number that starts empty a default of 0. A user who may not read either field is refused the list, as with any filter. The Console's filter panel does not offer or label such a rule yet. Nothing that was accepted before is refused, and nothing needs migrating.
