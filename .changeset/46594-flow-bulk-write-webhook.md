---
'@objectstack/plugin-security': patch
'@objectstack/objectql': patch
'@objectstack/spec': patch
---

fix(plugin-security,objectql): a bulk update or delete made by a system flow reaches the webhooks of its organization, whoever started the flow

Clause-②: no
Metadata-protocol: none

A webhook on `bulk_update` or `bulk_delete` that belongs to an organization did not receive a bulk write made by a `runAs: 'system'` flow, an action body or a system hook, unless a platform administrator started it: the event carried no `organizationId`, and such a webhook receives only the events of its own organization.

- **With several organizations** (`isolated`), the event now names the organization the write was already held to. The rows a write reaches do not change. A scheduled flow that declares its `organization` is included; its event names none when a before-hook changes the rows' organization. The bulk update of such a scheduled flow now reads the rows it matched once before it writes, as every other caller's already does.
- **On a `single` deployment**, every bulk event now names the deployment's organization when exactly one exists, a person's own bulk write included. With several organizations, or none, the key stays absent. The organizations are counted once per inbound request: one read of at most two ids for the bulk events of a request there, and one for each bulk event outside a request (a job, a scheduled flow).
- `BulkDataEventSchema.organizationId` keeps its shape; its description states both cases.

No app has to change. A webhook that belongs to an organization starts to receive bulk events it missed. A consumer that read an absent `organizationId` as "a `single` deployment" should read the key instead.
