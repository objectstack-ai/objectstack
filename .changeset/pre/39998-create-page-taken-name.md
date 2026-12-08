---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): the Studio create page refuses a name its package already holds, instead of saving over the published item

Clause-②: no
Metadata-protocol: none

Who sees it: a Studio author creating an item on the create page (`/studio/PACKAGE/metadata/TYPE/new`).

- **Before:** a name that a published item already held in the same package was accepted. The create's draft write pins `If-None-Match: *`, which the server refuses only over a draft, so the draft was written and the publish that follows replaced the live item with the new, near-empty one. For a permission set, every holder lost its grants at once.
- **Now:** before anything is written, the page reads the target package's published items and drafts of that type. A name either holds is refused with a translated sentence naming the item that holds it, and nothing is sent. The same name in another package is still allowed (ADR-0150 D2/D9).
- A create the server still refuses `409 METADATA_CONFLICT` (a draft saved after the check) says the same translated sentence, never the server's English conflict text.
- `@object-ui/i18n` `studio` namespace (en, zh): new key `engine.studio.create.taken`, the type-neutral sentence. A permission set, an object and a flow say their own existing sentences.
