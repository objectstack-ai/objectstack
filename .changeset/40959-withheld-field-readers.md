---
'@objectstack/metadata-protocol': minor
'@objectstack/service-analytics': minor
---

fix: a dataset, report or dashboard naming a field a disabled package adds saves, and its query says which package to re-enable

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: follow-up owed — content/docs/api/metadata-api.mdx

Disabling a package that adds fields to another object through `objectExtensions` withholds those fields from the served object. Datasets, reports and dashboards saved while the package was on keep naming them, and re-enabling the package serves them again.

- **Before.** While the package was off, every save of such a body was refused `422 INVALID_METADATA` as if the field name were a typo, even a label rename: `dataset-field-unknown` on a dataset's dimension, measure or filter, `report-filter-field-unknown` on a report's `runtimeFilter`, `widget-filter-field-unknown` on a dashboard widget's `filter`. A dashboard tile on the dataset showed the analytics refusal `400 INVALID_FIELD` worded as a typo ("which object … does not have", "point its `field` at one of the object's fields, or remove the dimension", then the object's whole field list). Followed, that advice deletes the field that re-enabling the package would bring back.
- **Now.** The save doors for `dataset`, `report` and `dashboard` judge field names against the storage fold, as the `view` and `form` doors already did. A field the disabled package adds is accepted, and a name no package declares is still refused `422` by the same rule at the same path. The analytics query over such a field is still refused `400 INVALID_FIELD`, with the same `field`, `object` and `param`. Its sentence now names the disabled package and says that re-enabling it restores the read with no edit, and it lists no fields. This covers a dimension, a time dimension, a measure, a `where` / `runtimeFilter` member and a field read through a relationship path. With the package on, nothing changes.
- **`AnalyticsServiceConfig`** gains the optional `getWithheldExtensionFields`, which is the registry's reading of the fields each disabled package adds, keyed by field and naming the package. `AnalyticsServicePlugin` wires it from the data engine's registry. A host that builds `AnalyticsService` by hand without it keeps the typo sentence. Nothing it refused before is now accepted.

Flows, formulas, validation rules and every other type are still judged against the served object. Written while the package is off, they would read or write a value the served object does not carry.
