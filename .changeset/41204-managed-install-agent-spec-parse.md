---
'@objectstack/cloud-connection': patch
'@objectstack/spec': patch
---

fix(cloud-connection)!: a managed install-local parses each agent with the save door's schema, as the unmanaged copy already is

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export changes, and no stored row is rewritten; what narrows is the install-local door's answer to a managed install whose agent the agent schema already refuses, a request with no rewritten form -->

**BREAKING** accept-set narrowing of `POST /api/v1/marketplace/install-local` with `installMode: 'managed'` (the default), shipped as `patch`: no key an author writes changes (`Metadata-protocol: none`). No switch restores the old behaviour.

The managed registration stored each agent of the package unparsed, so an agent carrying a key the agent schema refuses (the removed `tenantId` or `knowledge`, or any key the schema does not declare) or a value it refuses was registered as written, while the same package installed with `installMode: 'unmanaged'` was refused `422 INVALID_METADATA` and rolled back by the save door. A managed install, and its `dryRun: true` preview, now parse every agent the install would register (each body's `agents`, each body's `plugins[].agents`, each `packages[]` entry's, and a multi-package artifact's top-level agents), after the forward conversion of an older package, with the schema the save door judges an agent by. The first agent it refuses stops the install before anything is registered or written: `422 INVALID_METADATA`, the message naming the agent and the schema's findings (the first three, as the unmanaged refusal words them), `details.failedItem` (`type: 'agent'`, `name`), `details.path` (where the agent sits in the artifact) and, on a multi-package artifact, `details.packageId`.

FROM: an agent such as `{ name: 'ticket_triage', label: …, instructions: …, tenantId: 'tenant_1' }` installed managed and registered with `tenantId` kept. TO: `422 INVALID_METADATA`, "agent 'ticket_triage' failed spec validation: <root>: Unrecognized key(s) on this agent: `tenantId`. …". An agent written with `id` and no `name`, which the registration took under its `id`, is refused the same way (the schema requires `name` and does not declare `id`); the unmanaged copy refuses it `400 INVALID_REQUEST`. The fix is the finding's own: delete the key, or write the value as the schema states, and rebuild; `os validate` reports the same findings before packaging.

Not moved: an agent still carrying the retired `access` or `permissions` after the conversion is refused first, as before, `422 VALIDATION_ERROR` with the retirement's rows; so is an agent outside the customer-agent bounds. An older package whose conversion deletes `access` / `permissions` installs as before. The unmanaged branch is unchanged: its save door refuses such an agent as it did.

The error-code ledger (`ERROR_CODE_LEDGER`, `@objectstack/spec/api`) records `INVALID_METADATA` under `@objectstack/cloud-connection` as well, as the install-local door's provenance for that existing code; no code is added.
