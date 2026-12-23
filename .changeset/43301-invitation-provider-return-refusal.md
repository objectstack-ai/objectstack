---
'@object-ui/app-shell': patch
---

fix(app-shell): the invitation page answers when joining fails after a provider sign-in

An invitee who came back from a provider sign-in to an invitation that had been revoked or had expired stayed on "Loading invitation…", with no reason and no button. The page now shows that the invitation is unavailable and why. When joining fails for another reason and the invitation is still pending, the page shows it with its Accept button.

Clause-②: no
Metadata-protocol: none
