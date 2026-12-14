---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): the approval timeline labels cancelled and out-of-office rows, and reads a refused restore's cause in the reader's language

Clause-②: yes (widening)
Metadata-protocol: none

On the record page and the request's own page, the approval timeline now shows a request the platform voided as "Approval request cancelled" (the server's own wording for it) and an approver slot handed to an out-of-office cover as "Routed to an out-of-office cover", each with its own dot, in every shipped language. Before, both showed their raw kind, `cancel` and `ooo_substitute`, in English with a grey dot.

When a restore to the values before submission was refused, the line under it now names the cause in the reader's language ("A rule or hook of the app refused the write", "The record could not be read", "The record kept changing" or "A value could not be written safely"), read from the actions route's new `restore_refused_cause`. When the app's refusal names a rule, the line names it too ("Rule 'lock_amount' of the app refused the write"), read from the new `restore_refused_rule`, so the rule an administrator acts on stays visible on a phone and to a screen reader. Before, it showed the server's English sentence in every language; it is still shown as before when a server does not send the cause.

`@object-ui/i18n` gains seven `approvalsInbox` keys in all eleven packs: `actCancel`, `actOooSubstitute`, `restoreRefusedCause{App,Unreadable,KeptChanging,Unguarded}` and `restoreRefusedCauseAppRule` (with a `{{rule}}` placeholder). Every action kind the platform writes now has a timeline label, and a test fails for a new kind that has none. No prop or metadata changed. Nothing to migrate.
