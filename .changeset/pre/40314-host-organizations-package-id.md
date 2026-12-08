---
'@object-ui/app-shell': patch
---

fix(app-shell): the host's 我的组织 page is recognised at its package-id address, ending the sign-up redirect loop

Clause-②: no
Metadata-protocol: none

- **No more endless redirect after sign-up on a host with its own organizations page.** The organization gate lets the host's organizations page through without an active organization. It compared the host row's address literally, but the console rewrites `/apps/<name>/…` to the app's package id, so the check never matched and a new user bounced between that page and `/organizations` forever. Both addresses are now compared as the app's one address (the package id where it is unambiguous), case ignored. Self-hosted deployments are unaffected.
