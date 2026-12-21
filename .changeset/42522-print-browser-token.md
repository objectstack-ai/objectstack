---
"@objectstack/service-print": minor
---

Clause-②: yes (widening)
Metadata-protocol: none

Print: a remote browser that authenticates its DevTools connection by header can now be used. Set `OS_PRINT_BROWSER_TOKEN` (or the `browserToken` plugin option) beside `OS_PRINT_BROWSER_ENDPOINT`, and every connection — the startup probe and each print — sends `Authorization: Bearer <token>`. Without it, the connection is made exactly as before. A token with no remote endpoint, or beside a local executable, is reported as a misconfiguration naming the variable to fix. The token never appears in a log line, the engine's status or an error. The docs also correct the `ws://` guidance: besides loopback, a browser on a private container network this host shares with it (typically behind a token) may use `ws://`; off that network it stays `wss://`.
