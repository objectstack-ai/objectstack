---
"@objectstack/service-datasource": patch
"@objectstack/runtime": patch
"@objectstack/cli": patch
"@objectstack/spec": patch
---

chore(drivers)!: the MongoDB driver package is deleted

Clause-②: yes (narrowing)
Metadata-protocol: none
<!-- adr-0087: not-required (already-registered datasource-mongodb-and-memory-drivers-refused) the refusal of a MongoDB datasource carries the migration; this change deletes the package nothing opens any more -->

**BREAKING** `@objectstack/driver-mongodb` is no longer part of ObjectStack. 19.1 is the last version that carries it, and no later version is published. `@objectstack/cli` and `@objectstack/runtime` no longer install it, and `@objectstack/service-datasource` no longer lists it as an optional peer.

| FROM | TO |
| --- | --- |
| an app that runs on MongoDB | PostgreSQL or MySQL, after moving the data: https://objectstack.ai/docs/deployment/move-from-mongodb |
| `import { MongoDBDriver } from '@objectstack/driver-mongodb'` in a host | `SqlDriver` from `@objectstack/driver-sql` |
| `@objectstack/driver-mongodb` in a `package.json` | delete the line; on 19.1 it stays installable |
| code that reads the error code `MONGODB_MULTI_TENANT_UNSUPPORTED` | delete the branch: nothing raises it, and `ErrorCode` no longer accepts it |

Your data in MongoDB is not touched.

The messages of `os db clean` name the database without its credentials.

A `memory` datasource that names a file is now answered like every other one on that driver, with the refusal that names SQLite. It used to be able to meet the rule about the files a datasource may open first.
