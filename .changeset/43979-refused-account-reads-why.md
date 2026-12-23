---
'@object-ui/auth': patch
'@object-ui/console': patch
---

fix(auth, console): a person whose account is refused twice at sign-in reads why instead of getting the sign-in form again and again

Clause-②: no
Metadata-protocol: none

Under direct sign-in, an identity provider can refuse an account that is not a member of the environment's organization, for example after the person was removed from it. The page sends that person to the provider's sign-in form once, so they can choose another account, and stops on the reason when the account is refused again. On a browser that had held a session, it never stopped: the tab's note that the form had been shown was swept away with the ended session's data before the page read it, so every refusal looked like the first, until the sign-in limit answered "too many sign-ins".

The note now survives that sweep. It holds `1` and nothing about a person, and a sign-in that works drops it, so a later refusal in the same tab goes to the sign-in form once again.
