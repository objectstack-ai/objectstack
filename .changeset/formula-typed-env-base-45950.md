---
'@objectstack/formula': patch
---

Clause-②: no
Metadata-protocol: none

perf(formula): the typed check environments share one prepared standard library per typing (#45950)

Each field map an expression is checked against made its own environment and registered the whole standard library into it. That part is now prepared once and copied, so a boot or a metadata publish that checks many expressions spends less processor time. No verdict changes.
