---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

Clearing an entry's translated name in the design mode's menu now keeps that entry's translated search keywords in the language's menu translation. Before, the save deleted the entry's whole translation node, so the keywords written for that language went with the name. A node left with no keywords is still deleted (objectstack#39210).
