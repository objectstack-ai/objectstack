---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(studio): granting a package's suggested permission set to every member asks first on Studio's permission-set page

Clause-②: yes (widening)
Metadata-protocol: none

In Studio, on a package's permission set page, Grant on a pending "every member gets … by default" suggestion now opens a dialog before anything is granted, as the app's Marketplace page already does. The dialog names the permission set by its label, says every signed-in user in the environment gets it at once (and new members automatically), and names the package. Cancel grants nothing; Grant to every member runs the same accept as before. Dismiss, Revoke and Reconsider are unchanged. New keys `engine.studio.access.suggestGrantConfirmTitle`, `suggestGrantConfirmBody` and `suggestGrantConfirmAction` in the `en` and `zh` catalogues of the published `@object-ui/i18n` `./namespaces/studio` entry, which widen its key face; Cancel reuses `engine.studio.cancel`. No prop or metadata changed. Nothing to migrate.
