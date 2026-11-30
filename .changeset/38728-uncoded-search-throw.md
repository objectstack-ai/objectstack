---
'@objectstack/service-knowledge': patch
---

fix(service-knowledge): a source whose adapter's search throws without a code is refused, never answered as no hits

Clause-②: no
Metadata-protocol: none

When a knowledge source's adapter throws from `search` with an error that carries no ADR-0112 `code` and `status` (an embedder that cannot be reached, a timeout outside the store), the search now names that source in `refused`, coded `SERVICE_UNAVAILABLE` (503), with a platform sentence naming the source; before, the source read as if it had matched nothing. The thrown message is not shown to the caller (it can carry hosts, SQL or keys); the operator's `error` log line keeps it, as before. Sources that answer are still served beside the refusal; when no searched source answers, the search is refused whole (the first refusal's code and status, with `refused`), as for coded refusals. A source that answers the first round and fails the refill is refused for the whole search, its first-round hits dropped, as a coded refusal of the refill already was. Behaviour change for callers: when the only searched source's adapter throws without a code, the search is now refused (503 `SERVICE_UNAVAILABLE`, its `refused` naming the source) instead of answering no hits; when other sources are searched too, those still answer and the failing one is listed in `refused`. A coded refusal and a source that matches nothing are unchanged.
