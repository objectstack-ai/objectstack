---
"@objectstack/service-storage": patch
---

fix(storage)!: a local upload or download link signed by one replica opens on every replica

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no export or type of the package root changes: the refusal reads the deployment environment only and is a boot failure with a message, not a wire error code. Nothing at rest records the answer, so there is nothing for a migration to rewrite and no tombstone. -->

The local storage adapter signed its links with a key each process made up for itself. With several replicas over one shared upload directory, a link signed by one replica was refused by the others, so uploads and downloads failed at random. `StorageServicePlugin` now derives the key from `OS_AUTH_SECRET`, which every replica already shares. The key stays the same across a storage settings change and a restart, so links handed out before either stay valid until they expire. A `local.signingSecret` passed by the host still wins. With neither set, a single node keeps a random key, and a cloud-managed process always does.

**BREAKING**, for one deployment shape only: several replicas declared (`OS_EXPECT_MULTI_NODE=true` or `OS_CLUSTER_REPLICAS` greater than 1) over the redis cluster driver, with file storage on a local root declared shared (`OS_STORAGE_LOCAL_ROOT_SHARED=true`), and neither `OS_AUTH_SECRET` nor `local.signingSecret` set. Its links failed at random before. That boot is now refused, and a storage settings change that would switch such a deployment onto the local adapter is not applied (it logs an error and the current adapter keeps serving). `os start` already refused it for sign-in.

What to do, one of:

- Set the same `OS_AUTH_SECRET` on every replica (`openssl rand -hex 32` generates one).
- In a host that builds the plugin itself, pass the same `local.signingSecret` on every replica.
- Use S3.

What does not change: a single node, a declaration over any other cluster driver, and the S3 adapter boot exactly as before.
