---
'@object-ui/auth': patch
---

fix(auth): a person's first organization, created from a page action, lands on the page its hop names instead of bouncing to /organizations

Clause-②: no
Metadata-protocol: none

Who sees it: a person with no organization yet who creates one from a page button whose `onSuccess.navigate` opens an organization page (the cloud control plane's 我的组织 → get-started, cloud#5539).

- **Before:** the hop landed while the console was still reading the new active organization from the server, so the organization gate saw no organization and sent the person to `/organizations` (on the cloud control plane, back to 我的组织).
- **After:** while that read runs for a console holding no active organization, the provider's `isOrganizationsLoading` is raised, so the gate waits for the answer and then draws the page. A read that fails still lets the gate decide. A person who already had an organization sees no change.
