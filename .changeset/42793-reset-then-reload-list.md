---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): after a customization is reset, a later change to the app reaches every reader without a restart

Clause-②: no
Metadata-protocol: none

When you customized an item an app ships (an email template, dashboard, page, report, dataset or app) and then reset it, the running server kept a second copy of the app's version from the moment of the reset. If the app's source changed after that and the server reloaded it, opening the item showed the new version, but the list, the email render endpoint and the mail that was sent kept the old one until the server restarted.

A reset now leaves the server holding exactly what it held before the customization was saved, so the next reload reaches the item, the list, the render endpoint and sent mail alike. Items no app ships, and resets of an item while its app is not loaded, behave as before. No action is needed; a server that already serves the old version after a reset picks up the new one when it restarts on this release.
