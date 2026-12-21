---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the bare per-item draft publish counts only enabled packages as draft holders, as the bare draft save and discard do

Clause-②: yes (widening)
Metadata-protocol: none

The per-item publish naming no package (`publishMetaItem` with no `packageId`, REST `POST /api/v1/meta/:type/:name/publish` with no `?package=`) now judges the name's draft holders as the bare draft save and the bare draft discard already do. A disabled package holds no name.

- **One enabled package holds a draft beside a disabled package's draft.** The publish promotes the enabled package's draft into its active row. Before, it refused `409 RESOURCE_CONFLICT` naming both packages, so a draft the bare read served and the bare save edited could not be published without `?package=`.
- **Active rows bound to a disabled package, beside the one enabled holder of the name.** The publish promotes the enabled holder's draft, as the bare discard acts there. Before, it refused `NO_DRAFT` at the disabled package's address.
- **Two or more enabled packages hold drafts beside a disabled one.** Still refused `409 RESOURCE_CONFLICT`, now naming only the enabled packages, as the bare save and discard name them.

Unchanged: a publish naming its package, and every arrangement with no disabled package among the draft holders.
