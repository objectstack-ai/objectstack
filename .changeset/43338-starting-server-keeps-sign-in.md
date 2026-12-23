---
'@object-ui/console': patch
'@object-ui/auth': patch
---

fix(console): a server that is still starting no longer signs the person out

Clause-②: no
Metadata-protocol: none

Opening the console asks the server whether the stored sign-in is still good. A server that was starting answered 503, and the console read that as a refusal: it removed the sign-in and opened the sign-in page. Now a 5xx, 408 or 429 answer, a network error, and no answer within 10 seconds keep it. The loading screen stays while the console asks again, for about a minute, and nothing is shown as signed in before the server confirms it. A 401, any other refusal, and a 200 that names no user still remove the sign-in, on the later checks too.
