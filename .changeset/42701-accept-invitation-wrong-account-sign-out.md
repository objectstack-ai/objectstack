---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): an invitation opened under another account offers to sign out and switch

Clause-②: yes (widening) — three new organization.accept language-pack keys (signOutToSwitch, wrongAccountDescription, wrongAccountInvitedDescription) in every locale @object-ui/i18n ships; nothing is removed or renamed
Metadata-protocol: none

When the accept page's invitation lookup is refused because the signed-in account is not the invitation's recipient, the page now names the signed-in address (and the invited address, masked as the public invitation preview serves it, when the preview answers) and offers "Sign out and switch account" as its primary action. Signing out returns the visitor to sign-in with the invitation as the return path, where they can sign in or sign up with the invited address and come back to accept, except where the deployment's sign-out follows an identity-provider logout URL: there the provider decides where the browser lands, and the invitee reopens the link from the mail (follow-up: objectstack-ai/objectstack#42893). "Go to organizations" stays as the secondary action, and every other refusal keeps the page as it was. The organization namespace gains three keys in every locale (`organization.accept.signOutToSwitch`, `wrongAccountDescription`, `wrongAccountInvitedDescription`). No metadata changed. Nothing to migrate.
