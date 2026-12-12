---
'@object-ui/app-shell': patch
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
---

fix(studio): a new AI skill takes its instructions, context pack and answer sources on the create page

Clause-②: no
Metadata-protocol: none

Studio's AI Skill → New form now shows every row the edit form shows: Instructions, Tools, Context pack and Answers from in the AI Instructions section, and Trigger conditions in the Triggers section, which still opens collapsed. Before, the create form showed only the keys the served schema marks required plus the label, name and description it always keeps, so Instructions, Context pack, Answers from and Trigger conditions were hidden and an administrator had to save a skill with no instructions and reopen it to write them.

The Surface row's help text no longer names an internal design record or says "resolve time". It now reads "Which agent can use this skill: Ask answers questions in conversation, Build creates and changes the app, or choose Both. Defaults to Ask." in English, with a matching translation in every shipped locale (zh-CN, zh-Hant, ja-JP, ko, es-ES, pt-BR, fr, de, ru, ar).

The skill schema and the rules that decide which skills an agent loads are unchanged.
