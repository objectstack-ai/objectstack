---
'@objectstack/lint': patch
---

refactor(lint): the long-form rule explanations live in one source file per rule family

Clause-②: no
Metadata-protocol: none

The table `os explain RULE_ID` prints moved, entry by entry and word for word, from one source file into one file per rule family. Nothing an author or a caller reads changes: `os explain` prints the same bytes for every rule id, `RULE_EXPLANATIONS` holds the same entries in the same key order, `explainRule` answers the same, and the published declaration files are byte-identical. The bundled `@objectstack/lint/rule-explanations` entry still imports nothing; only its bytes moved (module order and source-path comments).
