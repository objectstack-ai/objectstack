---
'@objectstack/runtime': patch
---

fix(runtime): a start from a built artifact alone puts the app's `server` block in force

Clause-②: no
Metadata-protocol: none

`os start --artifact <file>` (and `os serve`) in a directory with no
`objectstack.config.ts` left the artifact's `server` block out of the config
it runs on, and said nothing about it. Behind a reverse proxy every caller was
then judged by the proxy's address, although the app names its proxy in
`server.trustProxy`: all people shared one sign-in limit, and the IP
allow-list and the login audit read the proxy's address. The inbound limit
declared in `server.security.rateLimit` was never applied either.

`createDefaultHostConfig` now returns the artifact's `server` block, so that
start applies it as a start in the project directory does.

What to expect after the upgrade, on a server started this way whose app
declares the block: `server.security.rateLimit` begins to answer `429` over
the declared budget, and a `server.trustProxy` the platform refuses (the bare
`true`, or a malformed network) now stops the start with its message. Rebuild
the artifact with the proxies named as `{ networks: [...] }`.

A start in the project directory is unchanged: it reads the block from the
project's own config, never from the compiled artifact beside it.
