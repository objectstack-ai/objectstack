---
'@objectstack/client': patch
---

`client.environments.packages.install` and `.upgrade` can answer both refusals of a version that asks for more

Clause-②: yes (widening)
Metadata-protocol: none

The hosted control plane refuses a version that asks for permissions the installation was not granted, with `409 PERMISSION_RECONSENT_REQUIRED`, until the same request agrees to them. The SDK had no typed way to say so, so neither method could get past it. `install` over an older version also had no typed way to confirm renamed or retyped stored fields, which `upgrade` has.

Both methods now take the same two options, `upgrade` as its fourth argument and `install` as a new third one:

- `reconsent: true` agrees to the added permissions. The refusal names them in `err.details.widened`.
- `confirmSchemaUpgrade` confirms the changes to stored fields. It is the token in `err.details.findingSet` of a `409 SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`.

Show the person who decides what the refusal names, and once they agree, call again for the version the refusal names:

```ts
await client.environments.packages.install(
  envId,
  { packageId, version: err.details.version },
  { reconsent: true },
);
```

A version can be refused for both, one after the other; send both options then. The SDK never sends either by itself: a call without them sends the same request as before.
