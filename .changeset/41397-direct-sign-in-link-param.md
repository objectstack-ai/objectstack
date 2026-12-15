---
'@objectstack/plugin-auth': patch
---

feat(plugin-auth): direct sign-in names its provider on the sign-in page's error address

Clause-②: yes (widening)
Metadata-protocol: none

When the direct sign-in door (`GET /api/v1/auth/sign-in/direct`) starts a social or generic-OAuth provider, the error address it hands the vendor now carries `link=<provider id>` beside the kept `redirect` (framework ADR-0166 D3). A sign-in the vendor refuses, such as `signup_disabled` for an identity linked to no account, lands on `/login?error=…&link=<provider id>`, so the console can name the provider and, after the person signs in another way, offer to link it. An SSO provider names nothing, since it is not linked through `/link-social`. A successful sign-in is unchanged.
