---
"@objectstack/plugin-sharing": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

feat(plugin-sharing): the server side of a sharing rule that takes the business unit from the record

A sharing rule names one business unit today, so an application with forty units writes forty rules. This is the part of the server that serves one rule for all of them, which reads the unit from a field of each record (ADR-0172). No rule can be written that way yet, and no server serves one.

- `sys_sharing_rule` gains one column, `recipient_expand_as`: how far below the unit on the record the rule reaches. Both doors that store a rule refuse it, with the field named, until the key can be authored. An upgrade adds the empty column and changes no stored rule.
- A rule row that carries the column all the same shares with nobody. The log says so once for each rule. It is never served as a plain `field` rule, which would take the unit for a user.
- `bindSharingRuleActivationReconcile` takes `requireTransaction: 'savepoint'` beside `true` and `false`.
