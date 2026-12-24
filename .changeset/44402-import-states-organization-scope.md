---
'@objectstack/spec': patch
'@objectstack/service-datasource': patch
'@objectstack/mcp': patch
'@objectstack/runtime': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(service-datasource): importing a remote table can state whose rows it holds, over the API, the MCP tool and in Studio

Clause-②: yes (widening)
Metadata-protocol: none

Under the `isolated` and `group` tenancy postures every external object states its organization scope (ADR-0015 §10), and the server refuses to start with one that states none. An import had no way to say it, so an administrator who imported a table in Studio had to save the object again as metadata.

- **`organizationScope` on the import.** `ImportObjectOpts` (`@objectstack/spec/contracts`), `POST /api/v1/datasources/:name/external/tables/:remote/import` and the MCP `import_object` tool take one new optional key. `'shared'`: every organization reads the same rows; the object is saved with `tenancy: { enabled: false }`. `{ column }`: the remote column that holds each row's organization id; it is imported as the object's `organization_id` field, so a member reads only their own organization's rows.
- **A shared import of a table that has its own organization column now says so.** The import saves what was stated and names that column in its `review`. A listed remote table (`RemoteTable`) carries it as the new optional `organizationColumn`, and Studio names those tables when "Shared" is picked, before anything is imported.
- **Refused, never dropped.** A column that is not among the imported ones, a `rename` that gives that column another name, and a value that is neither form answer 400 `EXTERNAL_IMPORT_ERROR`, and nothing is saved.
- **Studio asks.** Where the deployment keeps its organizations apart, the import dialog, "Import selected" and "Sync objects" ask whose data it is, with nothing preselected, and import once it is answered. Under the `single` posture nothing is asked and the request is unchanged.

An import that leaves the key out saves the same definition as before. Where the server refuses it for stating no organization scope, the refusal names the key.
