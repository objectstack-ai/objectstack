---
'@objectstack/platform-objects': patch
---

fix(platform-objects): the help on a signing key's Expires At says what happens at that time

Clause-②: no
Metadata-protocol: none

The field help of `sys_jwks.expires_at` said the key may no longer be used to verify tokens. At that time the key stops signing new tokens; the tokens it signed keep verifying for 30 more days. The help now says so in every shipped language.
