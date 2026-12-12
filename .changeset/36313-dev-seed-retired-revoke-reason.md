---
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
'@objectstack/core': patch
---

fix(auth): sessions and API keys the development-seed retirement revokes record `dev_seed_retired`, not `admin_password_reset`

Clause-②: yes (widening)
Metadata-protocol: none

At a boot outside development mode, the server retires what the development seed issued to an account still on its seed password. It used to record those revocations with the forced password reset's reason, `admin_password_reset`, so an audit reader saw an administrator password reset that no administrator made. They now record their own reason, `dev_seed_retired`: on `sys_session.revoke_reason` for each retired session (the acting-as sessions included) and on `sys_api_key.revoked_reason` for each retired key.

`sys_api_key.revoked_reason` gains the option **Development seed retired**, labelled in every shipped locale, and its description says who restores such a key. Restoring stays a platform administrator's act, as it was: the restore guard, the AI service-account restore door and the `API_KEY_REVOKED` refusal treat `dev_seed_retired` as they treat `admin_password_reset`, and their messages name the development seed instead of a password reset. `sys_session.revoke_reason`'s description names the new value. An administrator's forced reset and every other revocation path record what they recorded before.
