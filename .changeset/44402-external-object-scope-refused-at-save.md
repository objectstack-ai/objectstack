---
'@objectstack/metadata-protocol': minor
'@objectstack/service-datasource': patch
---

fix(metadata-protocol)!: an external object that states no organization scope is refused at the save, not at the next boot

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — `skills/objectstack-data/rules/datasources.md` already teaches the three declarations and that the boot refuses an object stating none

Under the `isolated` and `group` tenancy postures the boot refuses, by name, an external object that states no organization scope (ADR-0015 §10). The metadata doors did not ask: importing a remote table, saving such an object or publishing its draft answered success, every read of the object answered no rows, and the server refused its next start.

**BREAKING** Where the posture in force is `isolated` or `group`, these now refuse such an object with `external-object-organization-scope-undeclared`:

- an active save, a publish (one item or a package) and a restore of a stored version: 422 `INVALID_METADATA`;
- `POST /api/v1/datasources/:name/external/tables/:remote/import` (400 `EXTERNAL_IMPORT_ERROR`) and the MCP `import_object` tool (422 `INVALID_METADATA`).

Fix: declare one of three on the object: its own `organization_id` field, when the remote rows carry the organization (map a column of another name with `external.columnMap: { <remote column>: 'organization_id' }`); `tenancy: { enabled: false }`, when every organization shares it; or `systemFields: { tenant: false }`, the same opt-out. `tenancy.tenantField` naming another column is refused too, as the boot refuses it.

An import over REST states the organization column with `rename: { <remote column>: 'organization_id' }`. For a table every organization shares, and from the MCP tool or Studio's import, save the object as metadata with the declaration instead.

A draft is still saved without a declaration; its publish is what is refused. The `single` posture owes no declaration and is unchanged.

An import that the authoring rules refuse now says each finding and its remedy in the error message, where it named only the rule and the path.

<!-- adr-0087: not-required (already-registered external-object-organization-scope-declared) that entry names the same surface, the same three declarations and the same boot refusal; this change makes the save doors refuse what the boot already refuses, and asks for no other rewrite -->
