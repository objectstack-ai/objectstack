---
'@objectstack/lint': minor
'@objectstack/metadata-protocol': minor
'@objectstack/runtime': patch
'@objectstack/service-automation': minor
'@objectstack/spec': minor
---

feat(service-automation,lint)!: a reference in metadata names a credential of the app, never a setting of the platform

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: updated here — content/docs/automation/connectors.mdx, content/docs/deployment/validating-metadata.mdx, skills/objectstack-automation/references/integration-recipes.md

<!-- adr-0087: registered connector-credential-platform-name-refused -->

**BREAKING** for a connector or an `api` flow whose credential reference is the name of a platform setting.

A connector's `auth.credentialRef` and `auth.vendorPublicKeyRef`, and an `api` flow's `config.secretRef`, name a credential of the app. The environment is not read for a name the platform keeps: any name that starts with `OS_` or `OBJECTSTACK_`, and `AUTH_SECRET`, `BETTER_AUTH_SECRET`, `DATABASE_URL`, `PGPASSWORD`, `TURSO_AUTH_TOKEN` and `TURSO_DATABASE_URL`, in any case. Nor is it read for a reference that holds a control character or `=`, which is no variable's name. A connector that names one is degraded with a reason that says to choose another name, and a post to such a flow is refused as unavailable. A value stored under Connector Credentials or answered by the host's credential resolver is used as before.

`os validate`, `os build` and `os lint`, and the save and the publish, refuse such a name: in a connector with `connector-credential-platform-name`, in an `api` flow with `flow-secret-platform-name`. An item already stored with one stays readable, and its other keys can still be saved: the name it already has is a warning there.

**What to change:** give the credential a name of its own, without the prefix. FROM `credentialRef: 'OS_BILLING_TOKEN'` TO `credentialRef: 'BILLING_TOKEN'`, and rename the environment variable to match in the same release.

`@objectstack/spec/shared` exports `isPlatformEnvName`, `platformEnvNameReason`, `unreadEnvReferenceReason`, `PLATFORM_ENV_PREFIXES` and `PLATFORM_ENV_OLDER_NAMES`. `@objectstack/lint` exports `validateConnectorCredentialNames`, `validateFlowSecretNames`, `connectorPlatformCredentialNameSites`, `flowPlatformSecretNameSites`, `CONNECTOR_CREDENTIAL_PLATFORM_NAME` and `FLOW_SECRET_PLATFORM_NAME`, with the types `PlatformCredentialNameFinding` and `PlatformCredentialNameSite`.
