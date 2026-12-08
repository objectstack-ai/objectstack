---
'@object-ui/console': patch
'@objectstack/console': patch
---

fix(console): "Use the deployment default" language switches the Console back to the deployment language

Clause-②: no
Metadata-protocol: none

Who sees it: a signed-in person who picks another language on Account › Preferences and then picks "Use the deployment default".

- **Before:** the person's saved language was cleared on the server, but the Console stayed in the language picked before, also after a reload. This browser still held that language under `objectui-locale`, `objectui-locale-seed` and `os:boot:lang`, and the boot read them. The person was stuck until they picked the deployment language by hand, which saved it as their own.
- **Now:** "Use the deployment default" forgets those three cached values, asks the server which language a person with no language of their own is served, and switches the Console to it at once. Later boots follow the deployment default, so a later change to it reaches the person. A failed save leaves everything as it was.
- Someone already in that state picks "Use the deployment default" once more. Nothing else to do on upgrade.
