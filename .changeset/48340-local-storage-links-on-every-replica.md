---
"@objectstack/service-storage": patch
---

fix(storage): a local upload or download link signed by one replica opens on every replica

The local storage adapter signed its links with a key each process made up for itself. With several replicas over one shared upload directory, a link signed by one replica was refused by the others, so uploads and downloads failed at random. `StorageServicePlugin` now derives the key from `OS_AUTH_SECRET`, which every replica already shares, and keeps it across a storage settings change, so links handed out before the change stay valid. A `local.signingSecret` passed by the host still wins. With neither set, a single node keeps a random key, and a cloud-managed process always does.

Where several replicas are declared over the redis cluster driver, file storage is the local adapter and no key is shared, the boot is refused and names `OS_AUTH_SECRET`; a storage settings change onto the local adapter is not applied there. `os start` already refuses that deployment for sign-in. To fix it, set the same `OS_AUTH_SECRET` on every replica (`openssl rand -hex 32`). S3 is not affected.

Clause-②: no
Metadata-protocol: none
