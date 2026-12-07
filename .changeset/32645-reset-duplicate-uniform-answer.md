---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): a password-reset request whose link the database refuses as a duplicate answers the uniform reset answer, not an empty 500

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who asks for a password-reset link more than once on a deployment whose `sys_verification` table still carries the UNIQUE index on `value` that #11701 retired (a database created before it that schema sync never dropped it from).

- **Before:** the second live reset link of one user was refused by that index, and `POST /request-password-reset` answered a 500 with an empty body. The forgot-password page showed "Auth request failed with status 500".
- **Now:** the refused request answers the same `200` and the same body every reset request gets ("If this email exists in our system, check your email for the reset link"), and no mail is sent for it (on a deployment with a host `secondaryStorage`, the link is kept in that cache only and is mailed). The link the earlier request sent still works. The server logs one warning naming the leftover index as the usual cause.
- Only the reset link's row reads the duplicate refusal this way. Every other write keeps the refusal it had. A conflict status here would answer an address with an account differently from one without, so this door does not get one.
