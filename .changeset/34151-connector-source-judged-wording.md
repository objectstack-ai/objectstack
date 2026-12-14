---
'@objectstack/spec': patch
---

docs(spec): `connectorSource.input` names which `openapi` operations judge the watermark

Clause-②: no
Metadata-protocol: none

The `connectorSource.input` description, the jobs guide and the sync architecture note said an `openapi` operation that "declares any parameter" must declare the pull's watermark parameter. That was too wide. The text now matches what the connector builds: an operation is judged once it declares a request body, or a `path`, `query` or `header` parameter the connector does not fill itself. Cookie parameters, the `Accept`, `Content-Type` and `Authorization` headers, and the parameters the connector's `auth` or an `apiKey` security scheme fills do not count. An unresolved `$ref` parameter leaves every parameter location open, so the watermark passes there undeclared. Text only: no behaviour changes.
