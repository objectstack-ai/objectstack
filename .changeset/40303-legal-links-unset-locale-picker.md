---
'@objectstack/plugin-auth': patch
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
'@object-ui/fields': patch
---

fix(auth): no terms or privacy link unless the operator sets one; editing a user's language offers the language picker

Clause-②: no
Metadata-protocol: none

- **Terms and privacy links.** The sign-in and sign-up pages of a deployment that set no `OS_TERMS_URL` / `OS_PRIVACY_URL` linked "Terms" and "Privacy" to the objectstack.ai pages, even on a self-hosted, branded deployment. The auth config now serves `features.termsUrl` / `features.privacyUrl` only when the variable is set to a non-blank value, trimmed; unset, empty or blank serves no key, and the console shows no link. The spec descriptions of both keys and the environment-variable reference say so.
- **User language.** Setup's user form showed `sys_user.locale` as a free-text box expecting a tag such as `zh-CN`. The field now declares the `locale-tag` widget, the pick-or-type language input the notification template already uses: it suggests the deployment's languages and still takes any tag. The field stays `text` with the same bound, and the language-tag validation rule still judges what is saved. The picker now offers **Clear** below its list when the field is optional and holds a tag, so a user's language can go back to unset and follow the deployment default again; a required field (a notification template's language) never offers it.

**Upgrade:** a deployment that relied on the objectstack.ai default links sets both `OS_TERMS_URL` and `OS_PRIVACY_URL` to keep them; without them, the sign-in and sign-up pages show no legal links.
