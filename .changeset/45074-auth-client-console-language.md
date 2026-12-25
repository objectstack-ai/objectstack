---
'@object-ui/auth': patch
'@object-ui/console': patch
---

fix(auth, console): the auth client's requests state the language chosen in the console, not the browser's

Clause-②: no
Metadata-protocol: none

The auth client's requests carried the browser's `Accept-Language`. In a Japanese console on an English browser, a refusal the page has no words of its own for, such as a new password that was used recently, was shown in English. Every request `createAuthClient` sends to an API path now states the language on `<html lang>`, by the same rule `createAuthenticatedFetch` follows: an `Accept-Language` the caller set stays, and a page that names no language adds no header. A language switch applies from the next request.

Whatever else the server words from a request's language on these routes follows too: a reset or verification mail to a person who has saved no language of their own, and the texts a host puts in the public auth config.

The console's early boot reads of the organization list, the member row and the auth config state the same language, so the boot sends as many requests as before.
