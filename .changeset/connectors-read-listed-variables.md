---
'@objectstack/cli': minor
'@objectstack/cloud-connection': patch
'@objectstack/lint': patch
'@objectstack/platform-objects': patch
'@objectstack/runtime': patch
'@objectstack/service-automation': minor
'@objectstack/spec': minor
'@objectstack/types': minor
---

feat(service-automation,cli)!: a connector reads only the server variables the operator lists

Clause-②: yes (narrowing)
Metadata-protocol: semantic
Skills-docs: updated here — content/docs/automation/connectors.mdx, content/docs/deployment/environment-variables.mdx, skills/objectstack-automation/references/integration-recipes.md

<!-- adr-0087: registered connector-credential-server-variable-not-listed -->

**BREAKING** for a server that supplies a connector's credential as an environment variable.

A connector's `auth.credentialRef` or `auth.vendorPublicKeyRef` is answered by the environment variable of the same name only when the operator lists that name in the new server setting `OS_CONNECTOR_ENV_CREDENTIALS`. The list holds exact names, separated by commas and compared as written. It is empty until it is written, on every server, in every posture, under `os serve` and `os dev`. A name that is not listed behaves as an unset variable: a value stored under Connector Credentials is used, and with none the connector is degraded with a reason that names the setting. A wildcard or another entry that is not a name lists nothing, and a name the platform keeps stays closed; the server says both at startup.

**What to change:** list the variables your connectors read. FROM `BILLING_API_TOKEN=…` alone TO the same variable and `OS_CONNECTOR_ENV_CREDENTIALS=BILLING_API_TOKEN`. That restores the earlier behaviour for the names listed. Run `os doctor` before the upgrade is served: it names each connector, its variable and the line to write, and so does the server log at startup. Neither prints a value.

A name that can be listed has ASCII letters, digits, `_`, `-` and `.`, and starts with a letter or `_`. A variable with another name has to be renamed, together with the connector's reference, or its value stored under Connector Credentials.

A value stored under Connector Credentials is used as before, and a host that injects its own `credentialResolver` keeps its own rule.

`@objectstack/types` exports `CONNECTOR_ENV_CREDENTIALS_ENV`, `readConnectorEnvCredentialList`, `connectorEnvCredentialListProblems`, `connectorEnvCredentialLine`, `isListableConnectorEnvCredential`, `unlistableConnectorEnvCredentialReason`, `unlistedConnectorEnvCredentials` and `unlistedConnectorEnvCredentialMessage`, with the types `ConnectorEnvCredentialList` and `ConnectorCredentialUse`. `@objectstack/spec/shared` exports `shownCredentialReference`, the one way a sentence shows a reference.
