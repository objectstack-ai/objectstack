---
'@objectstack/service-knowledge': patch
---

fix(knowledge): the warning about search words naming an unregistered knowledge source names Setup → Apps & AI → Search Terms

Clause-②: no
Metadata-protocol: none

When search words name a knowledge source that is not registered, the server log said to correct them in "Setup → Search Terms", a path without its group. It now says Setup → Apps & AI → Search Terms, where the Search Terms page sits. The knowledge guide also names the embedder's page as Setup → Apps & AI → AI Model Service (it said "Settings → AI & Embedder") and the store's page as Setup → Apps & AI → Knowledge.
