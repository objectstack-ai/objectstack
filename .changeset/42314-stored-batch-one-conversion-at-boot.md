---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): at boot, each stored object row runs the conversion chain once

Clause-②: no
Metadata-protocol: none

The boot read converts an environment's stored object rows of one state together so a child relationship's keys can move onto its parent row. A row no move touched was then converted a second time on its own. Boot now serves every stored object row off the batch's one run of the chain: a row no move touches gets exactly the result its own conversion gives, with the same warning, printed once per process as before, so a later read of the row warns nothing new. Nothing about the served metadata or the stored rows changes.
