---
'@object-ui/fields': minor
'@object-ui/app-shell': minor
'@object-ui/i18n': minor
'@objectstack/plugin-sharing': minor
---

feat(sharing): Setup's record shares name the sharing rule behind a rule grant (`widget: 'sharing-rule-ref'`)

Clause-②: yes
Metadata-protocol: added

A rule grant in Setup → Record Shares now shows the rule that made it, by its label: "Open deals to sales" instead of a rule's row id or machine name. Since each rule writes its own grant rows, an admin asking "why can this person see this record?" can now tell two rules apart and knows which one to edit. The All list now has the rule column next to Source, Rule Grants already had one, and on a phone each share's card names its rule too.

A text field opts in with `widget: 'sharing-rule-ref'`. Its stored value can be a declared rule's name or an organization rule's `sys_sharing_rule` row id, and the console looks for both. A value that neither list holds is drawn as "Deleted rule", with the stored value in the tooltip. A row whose `source` is not `rule`, or a list that cannot be read, shows the stored text as before. `sys_record_share.source_id` declares the key, with `dependsOn: ['source']` so every list fetches the row's source. The column stays a text column, so nothing is stored or migrated.
