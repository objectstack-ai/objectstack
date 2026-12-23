---
'@object-ui/console': patch
'@object-ui/i18n': patch
---

fix(console): the login page says so when the sign-in service refuses a system's address

Clause-②: yes (widening)
Metadata-protocol: none

A sign-in service refuses to sign a person in to a system whose address it does not accept (one that is not HTTPS, or not registered for that system) and opens its own login page with `error=invalid_redirect`, or with `error=invalid_request` and a description that begins "Redirect URI must use HTTPS". Two things went wrong there.

A person already signed in at the sign-in service was sent on at once and the reason was dropped. Where the console then opened the same system, the sign-in started over, and after a few rounds the person read "Too many sign-ins were started from this network just now". The page now stays, says that the sign-in service does not accept the address of the system, that trying again will not help and to tell the administrator, and offers one button, "Go to my account".

A person not signed in read "the sign-in link expired or was already used. Please try again." They now read the same true sentence above the sign-in form.

`invalid_request` with any other description, or none, is not a refused address (an identity provider's own refusal, or a callback without a code) and is shown as before.

The code and the server's description are under "Technical details" in both cases, as text. The three new texts are translated in all eleven languages.
