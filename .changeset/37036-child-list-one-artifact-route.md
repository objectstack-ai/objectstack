---
'@objectstack/lint': patch
'@objectstack/skills': patch
---

fix(lint): a lookup into another package's object is refused with the route that builds

Clause-②: no
Metadata-protocol: none

A package whose child object looks up an object another package defines (an extension package's child list on `crm_account`, say) is refused by `os validate`, `os build` and `os lint` with `object-reference-unknown` when it is built on its own. The verdict is unchanged. Its fix line used to offer only "point it at one of this stack's objects, or at a platform object", which is no fix for a lookup that is meant to cross packages.

- **`@objectstack/lint`.** On a build, the fix line of a `lookup` or `master_detail` target that resolves to no object now also names the route that builds: both packages composed into one artifact with `composeStacks(stacks, { manifest: 'preserve' })`. It says that a manifest `dependencies` entry does not resolve the name at build. Every other site of the rule, the publish doors and a platform-shaped miss keep their fix lines.
- **`@objectstack/skills`.** `objectstack-data` § Object Extension Model says the same of `os validate` / `os build` beside its `place` example, whose child list `acme_contract` sits on another package's `crm_account`.

No build that passed fails, and none that failed passes.
