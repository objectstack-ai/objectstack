---
'@object-ui/auth': patch
---

fix(auth): creating or switching an organization through a page action no longer flashes the organization gate's loading state

Clause-②: no
Metadata-protocol: none

- After a page action creates an organization, sets one active or accepts an invitation, the console re-reads the session to follow the organization the server moved. That re-read used to hand the provider a new user object even when the signed-in person had not changed, so the provider loaded the organization list a second time: `isOrganizationsLoading` went up again, the organization gate showed its loading fallback and the current page remounted once.
- The re-read now keeps the held user when the session answer names the same person with the same fields. A different person, or a changed field, is still taken, and that person's organizations still load.
