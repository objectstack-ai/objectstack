---
'@objectstack/client': patch
---

`client.environments.packages.upgrade` can confirm an upgrade that renames or retypes stored fields

Clause-②: yes (widening)
Metadata-protocol: none

The hosted control plane refuses such an upgrade, when the package does not declare the rename, with `409 SCHEMA_UPGRADE_CONFIRMATION_REQUIRED` until the same request confirms the changes. The SDK had no way to send that confirmation, so the upgrade could not be finished through it.

`upgrade` now takes an optional fourth argument, `{ confirmSchemaUpgrade }`. The refusal carries both things you need: `err.details.findings` says what the new version changes, and `err.details.findingSet` is the token that confirms exactly those changes. Show the findings to the person who decides, then call again with the token:

```ts
await client.environments.packages.upgrade(envId, packageId, version, {
  confirmSchemaUpgrade: err.details.findingSet,
});
```

A token for other findings is refused again, with the current findings and their token. Calls that pass no confirmation send the same request and get the same answer as before.
