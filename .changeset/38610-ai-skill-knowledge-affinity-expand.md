---
'@objectstack/skills': patch
---

docs(skills): objectstack-ai teaches a knowledge source's `affinity` and `expand` (`window`, `follow`)

Clause-②: no
Metadata-protocol: none

New `skills/objectstack-ai/references/knowledge-sources.md`, routed from § Knowledge Sources of the entry: a checked example that orders hits by the asker's business unit (`affinity` with `mode: 'nearest'`) and brings each hit's neighbouring passages and the record a lookup points at (`expand: { window: 1, follow: ['product'] }`). It says that `affinity` only re-orders (an asker matching nothing keeps the store's order, no hit is dropped), that the save refuses an affinity `field` not pointing at what its `caller` names, that `expand.window` is refused on a `whole` split, and that `expand.follow` brings only the listed lookups' object, id and display title, one hop, read as the asker, outside `topK`. The entry's sentence on an app that cuts its own passages (`documentBy`) moves to the same page, so the entry stays inside its router size. The eval set gains case 17.
