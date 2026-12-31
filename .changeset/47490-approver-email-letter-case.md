---
'@objectstack/plugin-approvals': patch
---

fix(approvals): an approver named by email is found in any letter case

Clause-②: no
Metadata-protocol: none

- An approver (`user`, `field` or `expression`), a fallback approver, an out-of-office delegate, a `reassign` target and an escalation's `escalateTo` given by email name the account that carries the address, whatever the letter case. `Mail@Example.com` named nobody where the account was `mail@example.com`: the person was left off the step, and a `reassign` was refused.
- The slot stores the address as the account spells it, so the request is in the person's inbox and they can decide it. The out-of-office delegation of a `user` approver applies as well.
- A person whom `excludeUsersInFields` names by email is kept out by any spelling as well.
- Where several accounts differ only in letter case, an exact spelling names that account and any other names nobody. The log says which address it was.
- An address no account carries is answered as before: no slot, a warning, and the step's `onEmptyApprovers`.
