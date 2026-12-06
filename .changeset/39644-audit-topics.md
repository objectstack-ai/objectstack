---
'@objectstack/plugin-audit': patch
---

Clause-②: no
Metadata-protocol: none

The `@mention` and comment reply notification topics (`collab.mention`, `collab.reply`) now reach the template and preference topic pickers with their name and description in each of the audit package's 11 languages, and with the payload members a template for them can use: `title`, `body`, `actorName`, `url` (in-app notices) and `mentionUrl` (e-mails).
