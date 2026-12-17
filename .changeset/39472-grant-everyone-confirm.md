---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(marketplace): granting a package's suggested permission set to Everyone asks first

Clause-②: yes (widening)
Metadata-protocol: none

On an app's Marketplace page, Grant on a pending "suggests granting … to all signed-in users (the Everyone position)" row now opens a dialog before anything is granted. The dialog names the position in words and the package, and says every signed-in user in the environment gets the permission set at once. Cancel grants nothing; Grant to everyone runs the same accept as before. New keys `marketplace.suggestedBindings.grantConfirmTitle`, `grantConfirmBody` and `grantConfirmAction` in every marketplace language pack. Dismiss, Revoke and Reconsider are unchanged. The three keys widen the published `@object-ui/i18n` `./namespaces/marketplace` key face. No prop or metadata changed. Nothing to migrate.
