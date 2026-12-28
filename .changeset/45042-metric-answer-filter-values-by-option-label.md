---
'@objectstack/spec': patch
'@objectstack/service-analytics': patch
'@object-ui/plugin-chatbot': patch
---

fix(spec,service-analytics,plugin-chatbot): the filter of a metric answer names its select values by their option labels

Clause-②: yes
Metadata-protocol: none
Skills-docs: none — `skills/objectstack-ask` cites the answer's `sourceLine` as given, which stays true; no skill page lists the members of `provenance`

A metric answer showed the stored code of a select value in its filter: `needs_analysis` where every list and form says "Needs Analysis". The "How this was computed" block and the answer's source line now both show the option's label, in the reader's language, and the block keeps the stored value on the tooltip. This holds where the filter compares a whole stored value (`$eq`, `$ne`, `$in`, `$nin`, or a plain value). The text of a `$contains` on a field that stores one value, a value that is no option of the field, and a value whose label would read the same as another value are still shown as sent. A multi-select field is filtered by `$contains` only, and the option it asks for reads by its label.

Each entry of `query_dataset`'s `provenance.filterFields` gains one optional member, `options`: a list of `{ value, label }` for the options the filter compares that field with. It is left out when there are none. A field the caller is not told the label of names no option either. `runtimeFilter` is still the filter as sent, and the query runs on the stored values. Nothing to change on upgrade: an answer stored without the new member draws as it did.
