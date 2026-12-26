---
'@objectstack/spec': minor
'@objectstack/service-analytics': patch
'@object-ui/plugin-chatbot': patch
---

fix(spec,service-analytics,plugin-chatbot): the filter of a metric answer names its fields by label and its dates in words

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — `skills/objectstack-ask` cites the answer's `sourceLine`, whose words are unchanged; no skill page lists the members of `provenance`

The "How this was computed" block under a metric answer showed a date window as "Close Date: Today" and, in the same row, the question's own filter as `close_date` and `{today}`. The filter now reads like the window: each field by its label, in the reader's language, with the machine name on the tooltip, and a date in the words of the dashboard's date filter: `{today}` as "Today", and a `$between` of a preset's two bounds as that preset ("This quarter"). This holds for a filter that is one flat list of conditions (or a lone `$and` / `$or` of them); any other filter, such as `$gte` with `$lte` in one condition, is still shown as sent. A field the answer has no label for still shows its machine name. In an answer read from an object, date tokens read in the same words; its fields are named as before.

`query_dataset`'s `provenance` (`DatasetProvenanceSchema`) gains one optional member, `filterFields`: a list of `{ name, label }` for the fields `runtimeFilter` names. A field is listed only when a dimension the caller may use labels it, or, under its own label, when no dimension reads it and the caller may read it and filter on it, and the list is left out when it would be empty or when two fields would read the same. These are the labels `sourceLine` already used, and `sourceLine` reads as before. `runtimeFilter` itself is still the filter as sent. Nothing to change on upgrade: an answer stored without the new member draws as it did.
