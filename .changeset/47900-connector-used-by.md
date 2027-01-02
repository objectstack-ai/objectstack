---
'@objectstack/metadata-protocol': patch
'@objectstack/rest': patch
---

fix(metadata-protocol): "Used by" names the flows, mappings and datasources that use a connector

Clause-②: yes (widening)
Metadata-protocol: none

`GET /api/v1/meta/connector/NAME/references` answered an empty list for every connector, and Studio's "Referenced by" tab showed that as "Safe to delete." beside the delete button, while a flow was calling the connector.

The answer now lists each item that names the connector: a flow with a step that calls it (`connectorConfig.connectorId`, a step inside a loop or a branch included), a mapping that pulls through it (`connectorSource.connector`) and a datasource that borrows its credential (`external.connector`). The references query follows the read permission of stored metadata types: an item of a type the caller may not read is answered as a row with an empty `name` and no `label`. A connector that none of these names is still answered with an empty list.
