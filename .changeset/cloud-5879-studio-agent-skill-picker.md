---
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(studio): the agent form's Skills row offers only the skills the agent's runs can use

Clause-②: no
Metadata-protocol: none

The Skills row of Studio's AI agent form was a free tag box. It is now a picker (`widget: 'ref-multi:skill'`) that offers the skills resolving for the agent's package by the same rule the publish door and the hosted run use (`resolveAgentSkillName`): the agent's own package, a skill held by exactly one declared dependency, or a built-in skill. Each offer says where it comes from ("From Acme Base", "Built-in skill"). A name already stored that does not resolve stays listed and is flagged with the reason the door will refuse it: switched off, outside the declared dependencies, held by more than one package, or not a question-answering skill. With no skill list (or a failed read) the row still takes typed names, which the publish door judges. English and Chinese text.
