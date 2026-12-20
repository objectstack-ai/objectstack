---
'@objectstack/platform-objects': patch
'@objectstack/plugin-auth': patch
---

fix(identity): an invitation's record title is its address alone, "Pending SSO Sign-In" is translated, and Add to Organization Directly answers an address with no account with the way out the stack really offers, in the administrator's language

Clause-②: no
Metadata-protocol: none

- **Invitation record title.** `sys_invitation.display_title` (the record title) is now the invited address alone. It read `Invitation for someone@example.com` in every language, because a formula's literal words are not a translatable leaf; the record page, lookups and recent items on a Chinese console showed the English prefix. The field and the title pointer stay as they were.
- **Identity source option.** The `idp_pending` option of `sys_user.source` ("Pending SSO Sign-In") is translated in every shipped pack (zh-CN 「待 SSO 首次登录」), and the zh-CN help names all three stored values, as the English help does.
- **No account behind the invitation.** `POST /api/v1/auth/organization/admit-invitation` still refuses with `404 RESOURCE_NOT_FOUND` when no account uses the invited address. Its sentence now names Create User only where that button exists (the admin plugin is mounted); otherwise it asks the administrator to have the person accept the invitation from its link, where they sign up or sign in first. The refusal carries a `userMessage` in the request's language (`Accept-Language`; English for a language it is not written in), which the console shows in place of `message`; `message` stays English. The 「直接加入组织」 confirm text ends with the link instead of Create User in every pack.
