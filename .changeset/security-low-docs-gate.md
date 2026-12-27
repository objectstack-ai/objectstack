---
'@objectstack/rest': patch
---

fix(rest)!: a book audience shape the docs gate does not know is judged, not skipped

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no skill under `skills/` teaches how the docs gate reads a book's `audience`, and `content/docs/ui/doc-pages.mdx` already lists the four forms and says the gate fails closed

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or export changes and no stored row is rewritten; the four declared audience forms read as before, and a stored value outside them never had a declared meaning to convert from -->

**BREAKING** for a stored book whose `audience` is none of the four declared forms (`'org'`, `'public'`, `{ permissionSet }`, `{ systemPermission }`): no reader is admitted to the book or to a page only it claims.

The docs doors (`GET /meta/doc`, `GET /meta/doc/:name`, `GET /meta/book/:name/tree`, an app's `doc` navigation entries, and the MCP tools `search_package_docs` and `read_package_doc`) now ask one question before they skip the per-page verdict: does every book's audience admit a signed-in reader who holds nothing? Only an absent, `'org'` or `'public'` audience does. Any other shape, one this server does not know included, is judged by the audience rule itself, and that rule denies a shape it does not know. Every save already refuses such a shape; a book that carries one opens again once it is saved with a declared audience.
