---
'@object-ui/types': patch
---

A derived zod node now keeps the `xReference` registry key, the metadata type a property's names refer to, which `@objectstack/spec` publishes on a book group's `pages` (objectstack#38945). It joins `xRef` and `xExpression` in the carry set, so the census that fails on an unclassified protocol key stays green.
