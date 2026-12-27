---
'@objectstack/plugin-sharing': patch
---

Clause-②: no
Metadata-protocol: none

perf(plugin-sharing): a boot reads once for all the declared sharing rules it checks (#45945)

Before the server listens, every declared sharing rule has the grants of recipients it no longer reaches withdrawn. Each rule sent three requests of its own to find out that there was nothing to do. The activation ledger, the stored rows that hold a declared name and the holders of the rules' grants are now read once for all of them. What is withdrawn, and when, is unchanged. If the ledger cannot be read, the warning is logged once for the boot instead of once per rule.
