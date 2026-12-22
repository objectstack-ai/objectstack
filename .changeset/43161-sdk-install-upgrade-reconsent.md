---
'@objectstack/client': patch
---

`client.environments.packages.install` and `.upgrade` can answer all three refusals of a version that needs a person's agreement

Clause-②: yes (widening)
Metadata-protocol: none

The hosted control plane refuses a version that asks for permissions the installation was not granted, with `409 PERMISSION_RECONSENT_REQUIRED`, until the same request agrees to them. It refuses a version that changes what access choices made in the environment cover the same way, with `409 ACCESS_UPGRADE_CONFIRMATION_REQUIRED`. The SDK had no typed way to answer either, so neither method could get past them. `install` over an older version also had no typed way to confirm renamed or retyped stored fields, which `upgrade` has.

Both methods now take the same three options, `upgrade` as its fourth argument and `install` as a new third one:

- `reconsent: true` agrees to the added permissions. The refusal names them in `err.details.widened`.
- `confirmAccessUpgrade` confirms the access changes the refusal lists in `err.details.findings`. It is the token in `err.details.findingSet` of a `409 ACCESS_UPGRADE_CONFIRMATION_REQUIRED`.
- `confirmSchemaUpgrade` confirms the changes to stored fields. It is the token in `err.details.findingSet` of a `409 SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`.

Show the person who decides what the refusal names, and once they agree, call again for the version the refusal names:

```ts
await client.environments.packages.install(
  envId,
  { packageId, version: err.details.version },
  { reconsent: true },
);
```

A version can be refused for more than one of them, one after the other; send every answer then, each token only for the refusal it came from. The SDK never sends any of them by itself: a call without them sends the same request as before.
