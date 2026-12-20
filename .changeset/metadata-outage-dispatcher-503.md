---
'@objectstack/runtime': patch
---

Clause-②: no
Metadata-protocol: none

`GET /meta/object/:name` on the runtime dispatcher now answers a metadata store outage (`503 SERVICE_UNAVAILABLE`) as `RestServer`'s plain read does. It used to fall through to the engine registry and answer `200` with the registry's bare schema, so one transport served a schema the other said it could not read. A protocol miss, and a host whose protocol has no `getMetaItem`, are still served from the registry.
