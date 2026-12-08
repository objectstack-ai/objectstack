---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

fix(console): sign-in, sign-up and password forms show a sentence in the reader's language for a refused origin, a disabled account and a password outside the length bounds

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: anyone signing in, registering or changing a password in the console, in every language the console ships.

- **Wrong address.** A sign-in or sign-up sent from an address the server does not trust (a second host name or port for the same server) showed 「Invalid origin」. It now says the system does not accept the request from the address the page was opened at, and names the address to open instead (the server's public base URL, `features.publicBaseUrl` on `/auth/config`); a server that does not publish one gets the sentence pointing at the address the administrator gave out.
- **Disabled account.** A sign-in by an account an administrator banned showed the vendor's English 「You have been banned from this application…」. It now says the account is disabled and to ask an administrator to enable it again. An account the identity provider deactivated keeps its own sentence.
- **Password length.** A password shorter or longer than the server's configured bounds showed 「Password too short」 / 「Password too long」. The profile page's password change, the reset and set-password pages and the sign-up form now say the password is shorter than this system's minimum (choose a longer one, or ask an administrator what the minimum is), or longer than it allows. No number is named: the minimum is configurable and not yet published to the console.
