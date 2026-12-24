---
'@object-ui/auth': patch
'@object-ui/console': patch
---

fix(auth, console): a refused sign-in, password change or invitation reads in the language chosen in the console, not the browser's

Clause-②: no
Metadata-protocol: none

The auth client's requests carried the browser's `Accept-Language`, so a person who chose Japanese in an English browser read the server's refusals in English. Every request `createAuthClient` sends to an API path now states the language on `<html lang>`, by the same rule `createAuthenticatedFetch` follows: an `Accept-Language` the caller set stays, and a page that names no language adds no header. A language switch applies from the next request.

The console's early boot reads of the organization list, the member row and the auth config state the same language, so the boot sends as many requests as before.
