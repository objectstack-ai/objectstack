---
'@objectstack/runtime': patch
'@objectstack/cloud-connection': patch
---

A deployment with no AI service now says which AI agents will not run on it.

An agent installs and publishes on any deployment, but only the AI service of ObjectOS Cloud or Enterprise runs one. On a deployment without it, nothing said so.

- **At boot**, the server logs one warning that names every published agent (with its package) that will not run, and the missing AI service.
- **At install**, `POST /api/v1/marketplace/install-local` logs one warning that names the agents the package delivers. A managed install also answers one `agent-without-ai-service` element in `advisories`, which `os package install` prints.

It is a warning only: no install, boot, validation or publish is refused, and nothing is said on a deployment that has an AI service. An agent with `active: false` is not named.

Clause-②: yes (widening)
Metadata-protocol: none
