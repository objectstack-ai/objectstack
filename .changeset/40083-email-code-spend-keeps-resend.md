---
'@objectstack/plugin-auth': patch
---

fix(auth): a resend during a correct verification-code check keeps its new code; the internal count path answers 404

Clause-②: no
Metadata-protocol: none

Three follow-ups to the email verification code:

- A correct code is ended by its one-time spent marker alone; its stored row is no longer deleted after the check. A resend that lands while a correct check is being answered therefore keeps its newly issued code (before, the check's delete took the newer row). A spent code is still refused `400 VERIFICATION_CODE_INVALID`, the answer an address with no code gets, and uses no check.
- The spent marker now lives two hours past the code's expiry, so the vendor's sweep of expired rows never clears it while the code it ends can still be read.
- The internal path code requests are counted under, `GET /api/v1/auth/verify-email/code`, asked for by name now answers `404` with no body, as a path the auth router does not serve; before, a code request there was answered as one at the public entry, and any other request there `400 VERIFICATION_CODE_INVALID`. The public entry, `GET /api/v1/auth/verify-email?email=&code=`, and every answer it gives are unchanged.
