---
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
---

fix(objectql): a read the organization wall denies answers nothing, whatever a before-hook hands back

Clause-②: no
Metadata-protocol: none

The read's executor boundary holds the organization wall recorded on the read after every `beforeFind` hook: a read the wall denies answers no rows (`find`) or `null` (`findOne`), on a tenant object and on a federated one. The driver's tenant scope is the one the wall judged, whatever a hook does afterwards, and an elevation's tenant keys are judged by the values they hold. Nothing changes for a read the wall admits.
