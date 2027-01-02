---
"@objectstack/connector-mcp": patch
---

feat(connector-mcp): the `mcp` provider accepts a host fetch

Clause-②: yes (widening)
Metadata-protocol: none

`createMcpProviderFactory` and `ConnectorMcpPlugin` take an optional `fetchImpl`, as the `rest` and `openapi` providers already do. Every request of an http transport goes through it: the handshake, `tools/list` and each tool call, with a static credential or one the instance asks its credential handle for. Without the option the global `fetch` is used, as before.
