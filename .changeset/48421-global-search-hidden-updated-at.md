---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): global search answers a person who may not read `updated_at` of an object

Clause-②: no
Metadata-protocol: none

Global search (`GET /api/v1/search`, Ctrl+K in the Console) sorts each object by the time of its last change. Where a permission set hides `updated_at` of one searchable object, whoever held it got 403 for the whole search, every other object included. That object is now searched without the sort, and its matches come in the order of their ids, which says nothing about when a record changed. Objects whose `updated_at` the person may read still list the latest change first.
