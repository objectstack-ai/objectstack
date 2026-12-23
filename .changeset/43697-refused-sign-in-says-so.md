---
'@object-ui/console': patch
'@object-ui/i18n': patch
---

fix(console): a person already signed in is told when a sign-in was refused, whatever the reason

Clause-②: yes (widening)
Metadata-protocol: none

A sign-in that is refused comes back to the login page with an `error` code. A person who was already signed in was sent on to the console at once, and unless the code was one of a few, nothing said that the sign-in had been refused. `invalid_client`, a sign-in service that does not know the system, is one such code.

The page now stays for every code. It says that something stopped the sign-in, that the person is still signed in here and to tell the administrator if it happens again. The code and the server's description are under "Technical details", and one button, "Go to my account", leads on. An address the sign-in service refused keeps its own sentence.

Unchanged: a refused account link is still told on the page the person lands on, `signup_disabled` still goes to Linked Accounts, an OAuth or mobile sign-in hand-off still goes first, and a person who is not signed in reads the same sentence as before above the sign-in form.

The two new texts are translated in all eleven languages.
