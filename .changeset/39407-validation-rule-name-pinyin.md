---
'@object-ui/app-shell': patch
---

fix(studio): a validation rule whose error message is written in Chinese is named through its pinyin

Clause-②: no
Metadata-protocol: none

A new rule's API name follows its error message until the author edits the name, and the field says so ("API name (filled in from the message until you edit it)"). A message written in Chinese derived nothing, so the rule kept its minted `validation_1`, while every other Studio door that names an item from its words (new object, field, report, dataset, permission set) derives Chinese through its pinyin. The rule panel now does the same: `工时超过四十` names the rule `gongshi_chaoguo_sishi`. The pinyin dictionary loads on demand, so a Chinese message typed before it arrives renames the rule when it lands, once; a name the author typed is never replaced, and a script with no romanisation (Japanese kana) keeps the minted name as before.
