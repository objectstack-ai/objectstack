---
'@objectstack/types': patch
'@objectstack/connector-rest': patch
'@objectstack/connector-openapi': patch
'@objectstack/connector-slack': patch
'@objectstack/connector-mcp': patch
'@objectstack/service-automation': patch
---

fix(connectors): a connector's credential goes only to its configured origin and never appears in an error

Clause-②: no
Metadata-protocol: none

Three rules now hold for every built-in HTTP connector, whichever way its credential is configured:

- **A credential goes only to the configured origin.** `rest`, `openapi` and `slack` still follow redirects. A redirect to another origin (scheme, host or port) is sent `Accept`, `Accept-Language`, `Content-Language`, `Content-Type` and `User-Agent` only: no credential, no default header and no per-request header. If your upstream redirects to an origin that needs the credential, for example from `http` to `https`, set `baseUrl` to that origin.
- **A credential a request header cannot carry is refused before anything is sent.** The refusal names the connector, never the value. Set the credential again as a single line of text. The credential door still stores a multi-line value, because a signing key or a stdio server's environment can need one.
- **No error of a connector call carries the credential**, in any spelling, for built-in and custom providers alike.

`@objectstack/types` exports the rules for a connector of your own: `fetchWithinCredentialOrigin`, `assertSendableHeaders` and `withoutBorrowedCredentialThrown`.
