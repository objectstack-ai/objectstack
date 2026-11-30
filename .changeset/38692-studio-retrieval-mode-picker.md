---
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(studio): a knowledge source's retrieval-mode picker offers the modes its store runs

Clause-②: no
Metadata-protocol: none

The `source.retrieval.mode` row of the knowledge source form names a new picker, `knowledge-retrieval-mode`. Studio reads the source's store (the one its `adapter` names, else the deployment's) and its modes from the knowledge service's `index_status` answer, offers those modes, and names which mode the blank choice means ("Store default (Hybrid (both))"). A store that reports no modes, such as memory, is said to declare none ("驱动未声明检索方式"), and a mode already written there is kept and flagged. When the store's modes cannot be read (an author who is not a platform administrator, a store not mounted), the picker offers the three modes and the save judges the choice, as before.
