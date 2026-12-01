---
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
---

fix(objectql): a read keeps its organization wall, whatever a before-hook hands back

Clause-②: no
Metadata-protocol: none

`find` and `findOne` hold the organization wall recorded on the read after every `beforeFind` hook, on a tenant object and on a federated one:

- a read the wall denies answers no rows (`find`) or `null` (`findOne`);
- a read the wall admits answers only the organizations the wall admits, whatever query or tenant options the hooks leave;
- the read's driver options and every later step of the read run on the context as it stood before the hooks.

An elevation's tenant options are judged by the values they hold: an element that names no organization is outside the wall. Nothing changes for a read whose hooks leave its query and options alone.
