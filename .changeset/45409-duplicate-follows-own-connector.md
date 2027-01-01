---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a copied package pulls and calls through its own connector

Clause-②: no
Metadata-protocol: none

A package copied under a new namespace, by duplicating it or by an unmanaged install with `targetNamespace`, renames the connectors it holds. What names them kept the old name. Each pull of the copied mapping was refused, and a copied flow step could call the original package's connector.

The copy now follows the rename in the three places that name a connector: a mapping's `connectorSource.connector`, a datasource's `external.connector`, and the `connectorConfig.connectorId` of a flow step, a step inside a loop or a branch included. A connector the package does not hold keeps its name.

A copy made earlier is not changed. Point its mapping, datasource or flow step at the copy's connector and save it.
