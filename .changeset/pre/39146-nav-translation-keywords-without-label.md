---
'@objectstack/spec': minor
---

feat(spec): a translation bundle can give a navigation entry this locale's keywords without pinning its label

Clause-②: yes (widening)
Metadata-protocol: added

Widened: a navigation translation node, `apps.APP.navigation.ID` in a translation bundle, in a registered `translation` item, in the platform's own translations (`PlatformTranslationData`) and in the body `GET /i18n/translations/:locale` serves (`ServedTranslationData`), now parses with `keywords` and no `label`; its `label` is optional whenever `keywords` is present.

Before, a node had to carry `label`, so an author who only wanted to add this locale's search words for an entry had to restate a label too, and that pinned label went stale when the source label changed. Now the node can carry only `keywords`: the served app keeps the label the locale chain finds next (another locale's, else the entry's source label), and the locale's keywords are added to the entry's own, as before.

A node with neither `label` nor `keywords` is still refused, and so is an empty `keywords` list, which translates nothing (at both the node and the navigation item), at the node's `label` path, with a message that names both keys. `os i18n check` and `os lint` still report a keywords-only node's label as untranslated where the label is owed: coverage reads `apps.APP.navigation.ID.label` and finds nothing there.
