---
'@objectstack/runtime': patch
---

fix(runtime)!: a start from a built artifact alone puts the app's `server` block in force

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill says what a start from an artifact alone does with the `server` block

<!-- adr-0087: not-required (already-registered trust-proxy-true-refused, trust-proxy-range-floor) those entries prescribe the same rewrite; this asks the same rule at one more start, and nothing stored changes -->

`os start --artifact <file>` (and `os serve`) in a directory with no
`objectstack.config.ts` left the artifact's `server` block out of the config
it runs on, and said nothing about it. Behind a reverse proxy every caller was
then judged by the proxy's address, although the app names its proxy in
`server.trustProxy`: all people shared one sign-in limit, and the IP
allow-list and the login audit read the proxy's address. The inbound limit
declared in `server.security.rateLimit` was never applied either.

`createDefaultHostConfig` now returns the artifact's `server` block, so that
start applies it as a start in the project directory does.

**BREAKING** for a server started this way whose artifact declares a
`server.trustProxy` the platform refuses: the bare `true`, or a malformed or
too wide network. That start ignored the value and now stops with the message
a start in the project directory already gives. FROM
`server: { trustProxy: true }` TO
`server: { trustProxy: { networks: ['10.20.0.0/28'] } }`, listing your own
proxies' addresses; then build the artifact again. Leave the key out when no
proxy stands in front of the server.

Also new on such a server: `server.security.rateLimit` begins to answer `429`
over the declared budget, and the networks an app names are trusted. Every
address inside them can state its client address, so read the `server` block of
an app somebody else built before you run it.

A start in the project directory is unchanged: it reads the block from the
project's own config, never from the compiled artifact beside it.
