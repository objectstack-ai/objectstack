---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a disabled package's draft no longer makes a by-name draft read ambiguous, for every type

Clause-②: yes (widening)
Metadata-protocol: none

A draft read that names no package (`GET /api/v1/meta/TYPE/NAME?state=draft`, `?preview=draft`, and `/layers`) is refused `409 RESOURCE_CONFLICT` when more than one package holds a draft of that name. For a type the registry does not read by package (`object`, `view`, `action`, `job`, `doc`, `position` and others) that count included disabled packages. So a name drafted in one enabled and one disabled package was refused, while the preview list and `listDrafts` showed only the enabled package's draft.

A disabled package's draft is now no holder for any type but `package`, which a disable never hides:

- one enabled package holds a draft: that draft is served, with its own version;
- several enabled packages hold one: still refused `409`, and the refusal names the enabled packages only;
- only disabled packages hold one: there is no pending draft, the answer a single disabled holder already gets. `?state=draft` answers `404 NO_DRAFT` instead of the `409`.

Unchanged for such a type: the enabled customization pair (`PACKAGE.custom`) of a disabled package still holds its own draft, except where the changesets `44343-read-beside-disabled-package-rows`, `44158-stored-row-out-of-the-shippers-slot` and `43184-disabled-rows-not-stored` no longer show it. A name drafted in that pair and in another enabled package is still refused `409` naming both, unless the disabled package has a published item of the name stored and the enabled one has too, or ships the name in code (changesets `44343-read-beside-disabled-package-rows` and `43184-disabled-rows-not-stored`).

Nothing is deleted: enabling the package again brings its draft back. The save, publish and discard doors are unchanged here.
