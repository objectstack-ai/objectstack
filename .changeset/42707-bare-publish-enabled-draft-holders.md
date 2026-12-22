---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the bare per-item draft publish counts only enabled packages as draft holders, as the bare draft save and discard do

Clause-②: yes (widening)
Metadata-protocol: none

The per-item publish naming no package (`publishMetaItem` with no `packageId`, REST `POST /api/v1/meta/:type/:name/publish` with no `?package=`) now judges an ambiguous draft address as the bare draft save and the bare draft discard already do. A disabled package, and the customization pair of a disabled holder, hold no name.

- **One enabled package holds a draft beside a disabled package's draft, or beside a disabled holder's customization pair's draft.** The publish promotes the enabled package's draft into its active row. Before, it refused `409 RESOURCE_CONFLICT` naming both, so a draft the bare read served and the bare save edited could not be published without `?package=`.
- **Two or more enabled packages hold drafts beside a disabled one.** Still refused `409 RESOURCE_CONFLICT`, now naming only the enabled packages, as the bare save and discard name them. Beside a disabled holder's customization pair's draft, the refusal still names the pair, as the save and discard do.
- **One enabled package holds a draft beside a disabled one, and the registry counts a second enabled holder of the name.** Unchanged: refused `409 RESOURCE_CONFLICT` naming the draft holders, the disabled one included, as the bare save and discard answer there.

Unchanged: a publish naming its package, an address that is not ambiguous, a type the registry does not read by package, and a refusal of a package's own item beside a name another enabled package ships (#42531), which still answers first.
