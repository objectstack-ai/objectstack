---
'@objectstack/spec': patch
'@objectstack/service-analytics': patch
'@object-ui/plugin-chatbot': patch
---

fix(spec,service-analytics,plugin-chatbot): the filter of an AI answer names the values of a multi-select field by their option labels

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — `skills/objectstack-ask` cites the answer's `sourceLine` as given, which stays true; no skill page lists the members of `provenance`

A filter on a multi-select field asks for one of its options with `$contains`, and "How this was computed" under an AI answer still showed that option's stored code beside single-choice values that read by their labels. The block now shows the option's label, for an object query and for a metric answer, with the stored value on the tooltip, and so does the answer's source line. A lookup that stores several records reads by the record's name the same way. On any other field the text of a `$contains` is shown as sent.

`query_dataset` now lists a multi-select field of the filter in `provenance.filterFields` under the field's own label. No dataset dimension can group by such a field, so a dataset usually has no dimension for it, and until now a metric answer then named neither the field nor its options. The caller is told them only after the query ran, which refuses a field the caller may not read. A field whose dimension the caller may not use is still not listed.

`provenance.filterFields[].options` lists such an option too, so its description now covers `$contains` and `$notContains` on a field that stores several values. A value of a single-choice field that the same filter also looks for as text is no longer listed, so a listed value reads by its label wherever the filter names it.

Several values in one row are joined the way the reader's language joins a list: `方案报价、赢单` in Chinese, where the block wrote `方案报价, 赢单`.

`FieldMetaLite` in `@objectstack/service-analytics` gains the optional `multiple`. Nothing to change on upgrade.
