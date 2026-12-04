---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): the Assignment Rules page and the rule form's Object help say which records a rule routes

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator setting up assignment rules in Setup, reading in English.

- **The page sentence and the Object help now state the scope.** A rule routes only a new record created without an owner, for example from a public form or an integration. A record a signed-in user creates is owned by that user and stays with them, so a rule tried by creating a record yourself does nothing. The routing itself is unchanged.
- **Translated locales still show the earlier sentence.** Their copy of these two strings is not updated in this release.
