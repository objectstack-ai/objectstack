---
'@objectstack/types': patch
'@objectstack/connector-rest': patch
'@objectstack/connector-openapi': patch
'@objectstack/connector-slack': patch
'@objectstack/connector-mcp': patch
'@objectstack/service-automation': patch
---

fix(connectors): a connector's credential goes only to its configured origin and never appears in an error

Clause-②: yes (widening)
Metadata-protocol: none

Three rules now hold for every built-in HTTP connector, whichever way its credential is configured:

- **A credential goes only to the configured origin.** `rest`, `openapi` and `slack` still follow redirects. A redirect to another origin (scheme, host or port) is sent `Accept`, `Accept-Language`, `Content-Language`, `Content-Type` and `User-Agent` only: no credential, no default header and no per-request header. If your upstream redirects to an origin that needs the credential, for example from `http` to `https`, set `baseUrl` to that origin.
- **A credential a request header cannot carry is refused before anything is sent.** The refusal names the connector, never the value. Set the credential again as a single line of text. An `mcp` instance over http is then degraded with that reason. The credential door still stores a multi-line value, because a signing key or a stdio server's environment can need one.
- **Nothing a connector call throws carries the credential**: the value itself, trimmed, URL-encoded or base64. An error that carries it, or that is too large or too opaque to read whole, is replaced by one with the same message (the credential withheld), `name`, `code` and `status`, and without its stack, cause and other properties. Not read are functions and symbols, and, of an error, an array, a `Map`, `Set`, `Date`, `URL` or byte value, its private state and any accessor its class declares other than an error's `name`, `message`, `stack`, `cause`, `errors`, `code`, `status` and `statusCode`: a class of your own that keeps something secret there has to leave it out itself. A response that should be JSON and is not fails with the connector's name and, over `rest`, `openapi` and `slack`, the HTTP status, and quotes none of the body. For an instance declared with a custom provider, the automation service withholds the credential it resolved for the instance and the ones it recently handed out per dispatch.

`@objectstack/types` exports the rules for a connector of your own: `fetchWithinCredentialOrigin` (a request is a URL and its init, not a `Request` object), `assertSendableHeaders`, `readConnectorAnswer`, `withoutBorrowedCredentialThrown` and `rewrittenThrown`, with the type `PresentedConnectorAuth`.
