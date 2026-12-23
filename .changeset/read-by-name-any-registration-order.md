---
"@objectstack/metadata-protocol": patch
---

fix(metadata-protocol): opening a customized item answers the same whichever package was installed first

Clause-②: no
Metadata-protocol: none

One package ships a dashboard, report or email template, another package stores its own item of the same name, and the environment keeps its own customization or draft of it. What the reads below answered there depended on which of the two packages registered first. Now each gives one answer in both orders:

- A read, a draft read, a preview, the layered read and a list that name the shipping package (`GET /api/v1/meta/:type/:name?package=ID`) serve the environment's customization in both orders. With the shipping package registered last they answered `409 RESOURCE_CONFLICT` naming both packages, or the list showed the shipped item. The delete naming that package follows the read, so it removes the customization there too. `os migrate stored-references` no longer lists such a row: it has one owner, the package that ships the item, so no holder's own address refuses it. `os migrate packageless-overlays` is the command that moves it. The read naming no package still answers `409` naming both packages while both are enabled.
- The draft read, the preview and the layered read naming no package serve the environment's draft beside a disabled package's draft, while an enabled package ships the item. With the shipping package registered first the draft read answered `404 NO_DRAFT`. The answer carries no `version`: a draft save naming no package is refused there, `409 RESOURCE_CONFLICT`, and writes neither draft, so there is none to pin.
- The draft read naming the other package serves the environment's draft where that package stores none, also while the shipping package is disabled.

Two packages that both ship the name still answer `409` naming both, and a name only a disabled package holds stays hidden with it.
