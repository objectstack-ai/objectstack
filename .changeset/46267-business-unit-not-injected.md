---
'@objectstack/spec': patch
'@objectstack/lint': patch
---

docs(spec, lint): four upgrade entries no longer list `owning_business_unit_id` as a column the platform adds

Clause-②: no
Metadata-protocol: none

The platform adds `owning_business_unit_id` to no object since 19.1.0. The upgrade entries `hook-condition-reference-traversal-refused`, `injected-column-field-type-judged`, `injected-lookup-hop-judged` and `validation-rule-required-when-injected-column-null-guard`, and three comments in `@objectstack/lint`, still listed it among the columns the platform adds. They no longer do. What is checked is unchanged: a field of that name which an object declares itself is judged as any declared field is.
