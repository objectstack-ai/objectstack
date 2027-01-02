---
"@objectstack/spec": patch
"@objectstack/service-datasource": patch
"@objectstack/objectql": patch
"@objectstack/lint": patch
---

fix(datasource): no message or description still advises MongoDB or the in-memory driver

Clause-②: no
Metadata-protocol: none

MongoDB and the in-memory driver were removed in 19.2. Some texts still spoke as if both could be used.

- **A start with a datasource on one of them** now says that the driver is no longer supported and what to use, also when its stored credential cannot be read. Before, it blamed the credential. This is the answer of the built-in driver factory; a host that supplies its own factory for one of these drivers still connects, and is told the same only when the stored credential cannot be read. Such a start now also stops when objects are routed to the datasource by a `datasourceMapping` rule, as it already did without a credential. When the server is started anyway with `OS_ALLOW_DRIVER_CONNECT_FAILURE`, the warning says that the objects fail until the datasource is pointed at a supported database, and no longer "until it is reachable".
- **A MongoDB datasource that binds a secret and names no user** is refused as before. The message now says to move the data or to remove the binding; it used to say to add a username.
- **The refusals of a condition, a grouping or a read scope through a related record** name only the SQL drivers as the ones that serve it.
- The published descriptions of filters, queries, batches and discovery, and two lint explanations, no longer name the two drivers.

What metadata is accepted and refused does not change.
