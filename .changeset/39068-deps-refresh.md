---
'@objectstack/driver-odata': patch
'@objectstack/metadata': patch
'@objectstack/plugin-auth': patch
'@objectstack/plugin-email': patch
'@objectstack/mcp': patch
'@objectstack/connector-mcp': patch
'@object-ui/cli': patch
---

fix(deps): the fixed releases for seven advisories

Clause-②: no
Metadata-protocol: none

A downstream install now resolves the fixed release of every dependency these packages declare that `pnpm audit` flagged:

- `fast-xml-parser` 5.12.1 (GHSA-7cfw-w2rf-f3jc): `@objectstack/driver-odata` declares `^5.12.1`; `@objectstack/plugin-auth` keeps its exact pin, now `5.12.1`, the same release `@better-auth/sso` resolves.
- `glob` 14.0.6 (GHSA-qxr8-q827-836c): `@objectstack/metadata` and `@object-ui/cli` declare `^14.0.6`.

The same release refreshes two runtime dependencies to their latest patch level:

- `nodemailer` `^10.6.2` (`@objectstack/plugin-email`).
- `@modelcontextprotocol/sdk` `^1.32.2` (`@objectstack/mcp`, `@objectstack/connector-mcp`).

The transitive `ws`, `cross-spawn` and `minimatch` advisories, and `undici` 8.14.0, are fixed in this repository's own install only; nothing published declares them. No API or export of these packages changes.
