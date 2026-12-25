---
'@objectstack/platform-objects': patch
'@objectstack/plugin-auth': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(platform-objects): the questions before removing a member and leaving an organization name what ends for good

Clause-②: yes (widening)
Metadata-protocol: none

**Remove Member** and **Leave Organization** now say, before the person confirms, that the API keys, calendar links and connected apps of that organization stop working for good, and must be set up again after a return. They said only that access is lost, so an administrator who removed the wrong person and added them back at once found out afterwards. The console's own pages (`/organizations/…/members` and `…/settings`) say the same, in all eleven languages, and so do the descriptions of the two actions that an AI assistant reads. What ends has not changed.

In `@objectstack/plugin-auth`:

- `MembershipEndedSessionEngine` declares an optional `delete`, which ending the links and connected apps needs. A host that binds `registerMembershipEndedSessionTrigger` to an engine without it still compiles; a removal that finds a link or an app then succeeds and logs what to end by hand, as before.
- When the person's remaining memberships cannot be read, the connected apps that name the organization are now ended all the same. Only an app that names no organization waits for that read, and the failure is still logged once.
