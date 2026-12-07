---
'@objectstack/plugin-approvals': patch
---

feat(plugin-approvals): the approval notification topics carry their texts as catalog keys in eleven languages and declare the variables they send

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator picking an approval topic for a notification preference or template. The texts are shown in the administrator's language only once the preference-options door passes the caller's locale (#39969); until then that door serves the English fallback.

- **Before:** the fifteen approval topics registered with the messaging service's topic registry carried English text only, and declared no variables, so a template author was offered the generic variables.
- **After:** each topic's name and description, and each variable's description, is a key of the plugin's own translation bundle in its eleven languages, with the English as the fallback. Every topic declares `title`, `body` and `actionUrl`; the four that also go by e-mail (`approval.requested`, `approval.reminder`, `approval.approved`, `approval.rejected`) declare `approvalUrl` as well — exactly the payload members the approval service sends under each.

Nothing to do on upgrade.
