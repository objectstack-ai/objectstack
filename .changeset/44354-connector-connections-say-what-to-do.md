---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): the connector connections page says what to do, not what the server logged

Clause-②: yes (widening)
Metadata-protocol: none

Under Setup, the connector connections page printed the server's reason for a connector that is not working as it came: a text written for a log, in English in every language, with an API address and an internal document number.

- A connector that only waits for its first connection and names no credential now shows "Not connected" and the Connect button, and nothing else.
- A connection that stopped working, a credential to check, and a connector that is not working right now each get one sentence in the reader's language that says what to do.
- The server's own text stays on the page, behind Details.

The `settings-pages` locale packs gain four keys under `connectorConnections`: `reconnectReason`, `credentialBeforeConnect`, `notWorkingCredential` and `notWorking`.
