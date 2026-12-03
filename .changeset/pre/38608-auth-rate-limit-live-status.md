---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): Setup → Authentication says which auth rate limit runs while nothing is saved for it

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator reading Setup → Authentication, Anti-abuse, on a deployment where nothing is saved for the two rate-limit fields.

- **What was wrong.** With nothing saved, the two fields read 10 requests per 60 seconds, the console defaults. No request was held to that cap. Without a `rateLimit` in the server configuration, the auth library's own per-path limits run, and only in production. With one, that limit runs as one limit for every path that has no rule of its own, and the auth library keeps its own rules for sign-in, sign-up and password reset.
- **What the page says now.** While neither field has a saved value or an `OS_*` override, the page's live-status banner states, as an `info`, that the cap the fields show is not applied and which limit runs instead. That is one of: the auth library's own per-path limits; the server configuration's pair, printed as the auth library reads it (an `enabled` left out means production only); or rate limiting turned off by the server configuration. It also says that a saved value applies to sign-in, sign-up, password reset, invitation acceptance and the phone-code endpoints. The statement comes after any `warning` the page already states, in all eleven console languages.
- **What does not change.** The two fields still read 10 and 60 with `source: 'default'`. No value, source or save rule changes. Once either field is saved, the banner drops this statement and the saved pair runs as before.
