---
'@object-ui/console': patch
---

fix(console): signing in with the wrong account returns to the identity provider's sign-in form instead of stopping on a refusal page

Clause-②: no
Metadata-protocol: none

Under direct sign-in, an environment's identity provider can refuse the account a person signed in with: the account is not a member of the environment's organization (`not_member`), or its invitation is not accepted yet (`invitation_pending`). The sign-in page used to stop on a refusal page there, and its retry button started the same sign-in again, so the provider handed the same account straight back. Now the page starts the direct sign-in door again with `prompt=login`, which the door forwards to the provider, and the provider shows its sign-in form so the person can choose another account.

- **Once per refusal.** If the person picks the refused account again, the page holds on the refusal sentence as before; its button starts the sign-in again with `prompt=login` when pressed. The tab remembers whether its last start carried the prompt; a tab that cannot store that note holds on the refusal instead of restarting.
- **Never toward a SAML provider.** The door refuses `prompt` on a SAML provider with a JSON `400`. The page restarts only when the server reports no usable enterprise SSO (`features.sso` not `true`), because then the door can start only an `oidcProviders` entry. With enterprise SSO usable, the page keeps today's refusal page.
- The retry address no longer carries the refusal's `objectstack_error_reason` back to the page.

No configuration changes and nothing to migrate.
