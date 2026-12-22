---
'@objectstack/lint': minor
'@objectstack/spec': minor
'@object-ui/console': minor
'@objectstack/console': minor
---

fix(lint): a dashboard number filter bound to a non-numeric field, and a text filter bound to a field that holds no text, are refused at publish; Studio's filter rows offer the fields their filter type can compare, judged on the object field's declared type

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered ui-dashboard-number-filter-field-not-numeric-refused, ui-dashboard-text-filter-field-holds-no-text-refused -->

A dashboard `globalFilters` entry of `type: 'number'` sends an equality with the number typed, and one of `type: 'text'` searches its field for the text typed. Save, publish and `os validate` judged only that the bound field exists, so both were accepted on a field they cannot compare.

- **A number filter on a non-numeric field is refused by `dashboard-filter-field-unknown`.** Over a text or option field the engine compared the number as text, so `5` matched the stored `"5"` and never `"5.0"`; over a boolean field the widget's query was refused; over a date, time, relationship, autonumber or JSON field it compared a value the field never holds. The numeric types are `number`, `currency`, `percent`, `rating`, `slider`, `progress` and `summary`.
- **A text filter on a field that holds no text is refused by the same rule.** The engine refuses a text search (`INVALID_FILTER` 400) on a numeric, boolean, date, datetime, time or structured-JSON field, so the widget failed to load whenever the filter held a value. A text, option, relationship, autonumber or file field passes; the judgement is the engine door's own (`filterOperatorFieldTypeFit`).
- Both are judged on the effective field: the filter's `field`, or the widget's `filterBindings` re-target, dotted paths included. Publish answers `422 INVALID_METADATA` with the rule id; a draft still saves and its diagnostics report the same verdict; `os validate` reports an error finding. A `formula` field, a field with no declared type, a `select` or `lookup` filter and a filter with no `type` are not judged.
- **A date filter on a `textarea` (or any other text-stored) field** no longer says the widget reads zero: like a `text` field, it may hold ISO date text that the window matches by text order. The verdict is unchanged.
- **Studio's filter rows.** In a widget's Filter Bindings section, each row offers the dataset dimensions whose object field its filter type can compare: the Date row date and datetime fields, a number row numeric fields, a text row fields that hold text; a select or lookup row every dimension. The type is the object field's declared type, which is what publish reads, so a dimension with no declared type over a date field is now offered on the Date row, and a dimension declared `date` over a `time` field is not. Until the object's fields load, the dimension's own type decides.

To fix a refused dashboard, point the binding (or the filter's `field`) at a field of the right type (`filterBindings: { amount: 'revenue' }`), give the filter the type that compares its field (`type: 'text'` over a text field, `type: 'number'` over a numeric one), or opt the widget out (`filterBindings: { amount: false }`).
