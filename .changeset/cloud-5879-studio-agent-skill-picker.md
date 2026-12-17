---
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@objectstack/platform-objects': patch
'@objectstack/metadata-core': patch
---

feat(studio): the agent form's Skills row offers only the skills the agent's runs can use

Clause-②: no
Metadata-protocol: none

The Skills row of Studio's AI agent form was a free tag box. It is now a picker (`widget: 'ref-multi:skill'`) that offers the skills resolving for the agent's package by the same rule the publish door and the hosted run use (`resolveAgentSkillName`): the agent's own package, a skill held by exactly one declared dependency, or a built-in skill. Each offer says where it comes from ("From Acme Base", "Built-in skill"). A name already stored that does not resolve stays listed, with its label, and is flagged in plain words: switched off, not available to this app, several skills share this name, not for agents, not found. Under the list, each flagged skill gets one line saying what to do about it (switch it back on, add the app that ships it as a dependency, keep one of the same-named skills, pick another skill). With no skill list (or a failed read) the row still takes typed names, which the publish door judges. The row's help text now describes the picker in every shipped locale. English and Chinese text.

The picker loads the rule from `@objectstack/metadata-core` lazily. That import now also links in a browser dev server: the package's `node:module` import is a namespace import, so the empty stand-in a dev server serves for it no longer fails the module at link time.
