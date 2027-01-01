---
'@objectstack/core': patch
'@objectstack/service-automation': patch
'@objectstack/service-messaging': patch
'@objectstack/plugin-approvals': patch
---

fix(messaging): a recipient named by email is found in any letter case

Clause-②: yes (widening)
Metadata-protocol: none

- A recipient of a `notify` step, of any other notification, and the `escalateTo` of an approval step whose escalation only notifies, given by email, names the account that carries the address, whatever the letter case. `Mail@Example.com` named nobody where the account was `mail@example.com`: an inbox step failed, a computed address failed on email too, and a step that names both channels sent the mail and left the inbox empty.
- An account spelled exactly as written comes first, then the one stored in lower case, as sign-up stores every address. An account stored in mixed case is sure to be found by its exact spelling only, as before.
- An address no account carries is answered as before. Where the notification belongs to an organization, an address of a user outside it gets the same answer as one nobody holds.
- The addresses of one notification are read together instead of one by one, so a step with many recipients is faster.
- An approver from a `field` or an `expression` given by email now follows that person's out-of-office delegation, as a `user` approver does.
- `@objectstack/core` exports `accountIdsByAddress` and its type `AccountsByEmailRead`: which account each address of a list names for a recipient.
