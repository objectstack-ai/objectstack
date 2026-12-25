---
'@objectstack/platform-objects': patch
---

fix(platform-objects): the five system datasets have a name in every platform language

Clause-②: no
Metadata-protocol: none

The data source list of a new report or dashboard widget showed User Metrics, Organization Metrics, Session Metrics, Package Installation Metrics and Audit Log Metrics in English for every reader, beside the translated names of the app's own datasets. The platform translation bundles now carry `datasets.NAME.label` for all five, in Chinese (Simplified and Traditional), Japanese, Korean, Spanish, French, German, Portuguese, Russian and Arabic, so `GET /meta/dataset` answers the name in the reader's language. The English names are unchanged.
