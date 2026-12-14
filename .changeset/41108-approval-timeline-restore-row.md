---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): the approval timeline names the restore entry, and tells put back, nothing put back and refused apart

Clause-②: yes (widening)
Metadata-protocol: none

When a reject, recall or abandonment puts a record back to its values before submission, the approval timeline on the record page and on the request's own page now shows that entry as "Restored to the values before submission", with its own teal dot, in every shipped language. Before, it showed the raw word `restore`, in English, with a grey dot.

When the restore ran but put back no field (every field had moved, was closed or did not land), the entry reads "No value was put back to before submission", with a lighter teal dot. The console reads this from the actions route's new `restore_unchanged` member on the restore row.

When the record could not be put back (a rule or hook of the app refused the write, or the platform held it back), the entry reads "The values before submission were not put back", with an orange dot, and the server's sentence naming the cause stays below it as before.

`@object-ui/i18n` gains three `approvalsInbox` keys, `actRestore`, `actRestoreUnchanged` and `actRestoreRefused`, in all eleven packs; their wording is the server's own activity-feed wording for the same outcomes. No prop or metadata changed. Nothing to migrate.
