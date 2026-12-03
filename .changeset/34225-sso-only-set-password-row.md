---
'@objectstack/platform-objects': patch
'@objectstack/spec': patch
---

fix(platform-objects): with SSO-only mode on, Setup → Users no longer offers Set Password on a user the identity provider provisioned

Clause-②: no (narrowing: hides an action on rows its door already refuses)
Metadata-protocol: none

Who sees it: a platform administrator on Setup → Users of an environment in SSO-only mode (`ssoOnlyMode` / `OS_AUTH_SSO_ONLY`).

- **Set Password is hidden on an IdP-provisioned user's row** (`source = idp_provisioned`) while SSO-only mode is on. The server refuses that password write (`409`), so the button only ever led to a refusal.
- **Still offered:** on local-password users, on your own row (the break-glass password a platform administrator may set for themselves), and on every row when SSO-only mode is off. If the console has not received the SSO-only flag, or the row's identity source, the button shows as before and the server still decides.
- The `ssoEnforced` entry of the public auth feature registry now says that Set Password reads it to hide those rows; no served flag changes.
