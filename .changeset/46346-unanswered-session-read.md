---
'@object-ui/auth': patch
---

fix(auth): a session read that nobody answered no longer signs the person out

Clause-②: no
Metadata-protocol: none

The console reads the session again while you work, for example when the server renews the session token. When that one read met a network failure or a server that could not answer (`5xx`, `408`, `429`), the console showed the sign-in page, although the session was still valid. What you were typing was lost, and so was a secret that is shown only once.

Now you stay on the same page. The console asks again by itself until the server answers, and that answer decides: an ended or revoked session still opens the sign-in page. If nobody answers and the stored token is of another session, for example because an impersonation started or stopped, the sign-in page still opens.

Every session read now gives up after 10 seconds, as the one at page load already did, and counts as "nobody answered".

A `200` answer to the session read that is not JSON, such as a network's own sign-in page, also counts as "nobody answered". A JSON answer that names no user counts as "no session". Both used to leave the console signed in with no user. Nothing to migrate.
