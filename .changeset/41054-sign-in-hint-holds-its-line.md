---
'@object-ui/app-shell': patch
---

fix(app-shell): the sign-in page's invitation hint holds its line from the first paint, so the dev-admin button and the footer no longer jump

Clause-②: no
Metadata-protocol: none

On a deployment whose sign-up is by invitation only, the sign-in page drew the line "Have an invitation? Open the link in the invitation email to accept it." only once the owner check answered, a moment after the form, the "Sign in as dev admin" button and the footer were already on screen. The line pushed them down, so a first click on the button could land on empty space. While that check is in flight the line's space is now held with the same text drawn invisible, so its arrival moves nothing. Where the check finds no account yet, the held space is released and, as before, no hint is shown there.
