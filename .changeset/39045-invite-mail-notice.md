---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
'@object-ui/core': patch
'@object-ui/types': patch
'@object-ui/i18n': patch
'@object-ui/react': patch
'@object-ui/components': patch
'@object-ui/app-shell': patch
---

feat(console): an action's confirm and param dialogs draw its declared `notices`; the invite dialogs warn before submit when this server delivers no mail

Clause-②: yes (widening)
Metadata-protocol: none

- **The console draws `notices`.** The dialog an action opens before it runs (the confirm dialog of a param-less action with `confirmText`, or the param dialog of an action with `params`; an action with both draws them in the param dialog only) shows each declared notice between its title and its description, while the notice's `visible` holds against the record the action runs against, the signed-in user and `features`. `severity` picks the tone and the icon (`info` when omitted). `title` and `body` read the translation bundle at `objects.<object>._actions.<action>.notices.<notice>.*` first, then the authored text. A condition that cannot be evaluated draws nothing and is reported once in the browser console, naming the action and the notice. The four action renderers forward the key to the runner.
- **Invite User and Resend Invitation warn first.** The four `invite_user` actions (`sys_user`, `sys_member`, `sys_invitation`, `sys_organization`) and `sys_invitation.resend_invitation` declare `mail_not_delivered`, a warning drawn while the server reports `features.emailDelivery` not true: no email will go out, who can still accept (an invitee whose social or SSO sign-in verifies the address), and that a platform administrator creates the account for anyone else. The invitation is still created, and the toast after it still reports the `link_only` outcome. Translated in all ten shipped locales.
- **The feature registry books notice reads.** `PublicAuthFeatureEntry` gains optional `noticePaths` (`<object>.actions.<action>.notices.<name>`) for notices whose condition reads a flag; a notice gates nothing, so it is booked apart from `gatedInputs`. `emailDelivery` books the five invite notices. The platform-objects guard checks both directions: every booked path is a declared notice reading the flag, and every `features.*` read in a notice condition is booked.
