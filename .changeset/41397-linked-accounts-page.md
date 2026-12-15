---
'@object-ui/auth': patch
'@object-ui/i18n': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@objectstack/platform-objects': patch
---

feat(console): a Linked Accounts page where a person links and unlinks their own sign-in methods

Clause-②: yes (widening)
Metadata-protocol: none

The Account app's Linked Accounts entry now opens a page instead of the `sys_account` list (framework ADR-0166 D5). It lists every way the signed-in person can sign in:

- Their password, shown as "Password". It is not a linked account, so it has no Unlink button; the password is managed on the profile page.
- Each identity linked to their account, with an Unlink button. Unlinking asks first, naming the method and the account. The last way in is not offered. A session older than the server's fresh age is asked to sign in again, and the page says nothing changed.
- Each sign-in method the deployment serves that they have not linked, with a Link button. Linking goes to that service to confirm and comes back to the page, whether it was linked or refused. A refusal is said on the page.

The page also reads `?link=<provider id>`. It asks the person whether to link that method, and the link starts only when they press the button. An empty `?link=` points at the list. A method the deployment does not serve says no link was started, and the value is not shown.

A sign-in refused with `signup_disabled` (the method is linked to no account here and signing up through it is off) now has its own sentence on the login page. When the address names a method the deployment serves, the sentence names it, and after the person signs in another way the console takes them to Linked Accounts to link it. When that method is the only way in, the sentence says to ask an administrator.

`@object-ui/auth` adds `listLinkedAccounts`, `unlinkAccount` and `linkSocialAccount` to the client and the auth context (optional members, supplied by `createAuthClient`), the `LinkedAccount` and `LinkSocialAccountOptions` types, `CREDENTIAL_PROVIDER_ID`, `LINK_PROVIDER_PARAM` and `refusalReturnURL`. `SocialSignInButtons` now sends a refused sign-in back with the pressed provider as `?link=`. `@object-ui/i18n` adds the page's copy and the three `signup_disabled` sentences in all eleven language packs.
