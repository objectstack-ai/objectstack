---
'@objectstack/skills': patch
---

docs(skills): objectstack-ai teaches a knowledge source's `affinity` and `expand` (`window`, `follow`)

Clause-②: no
Metadata-protocol: none

`skills/objectstack-ai/SKILL.md`, § Knowledge Sources: the checked example now orders hits by the asker's business unit (`affinity` with `mode: 'nearest'`) and brings each hit's neighbouring passages and the record a lookup points at (`expand: { window: 1, follow: ['product'] }`). A new bullet says that `affinity` only re-orders (an asker matching nothing keeps the store's order), that the save refuses an affinity `field` not pointing at what its `caller` names, and that `expand` rides beside a hit, one hop, read as the asker, outside `topK`. The eval set gains case 17. One restatement is cut to pay for it: the split bullet's "Passages never overlap" (the strict split shape refuses an overlap key with its fix).
