---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): an invitation opened under another account offers to sign out and switch

Clause-②: no
Metadata-protocol: none

When the accept page's invitation lookup is refused because the signed-in account is not the invitation's recipient, the page now names the signed-in address (and the invited address, masked as the public invitation preview serves it, when the preview answers) and offers "Sign out and switch account" as its primary action. Signing out returns the visitor to sign-in with the invitation as the return path, where they can sign in or sign up with the invited address and come back to accept. "Go to organizations" stays as the secondary action, and every other refusal keeps the page as it was. The organization namespace gains three keys in every locale (`organization.accept.signOutToSwitch`, `wrongAccountDescription`, `wrongAccountInvitedDescription`). No metadata changed. Nothing to migrate.
