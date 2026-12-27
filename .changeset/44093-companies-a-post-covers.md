---
"@objectstack/core": patch
---

**The platform can say which companies each post of a person covers.** `resolvePostCompanies` answers, for a person in an organization, what each of their posts covers: the nearest business unit of kind Company at or above the unit the post is held at, and every company below that unit. A post at the top unit of a group covers every company below it. A post in a head-office department, which has no company above it, covers none. A post without a unit, and a permission set given to the person directly, count where the person belongs, once per business unit. A person who belongs to no unit covers no company that way, except an owner or administrator of the organization, who then covers every company.

**The answer is per post, never one set for the person**, so that a right can be held to the companies of the post that brings it. It also says whether the post is held at group level, which is not the same as covering no company: a tree of units without any company is not the group. A business unit that is switched off gives nothing to the posts held there or to its members; a company that is switched off is still covered from above.

**Nobody's access changes, and no request reads anything more.** Nothing calls the function yet: no permission, list or screen depends on the companies of a post in this change.

**New in `@objectstack/core`:** `resolvePostCompanies` for the posts of a person, and `resolveCoveredCompanies` for business units, which `resolveOwningCompanies` shares its walk with. A read that fails throws `AuthzStoreUnavailableError`; it is never answered as "covers none".

Clause-②: yes (widening)
Metadata-protocol: none
