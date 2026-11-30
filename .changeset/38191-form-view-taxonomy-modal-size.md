---
'@object-ui/types': patch
---

docs(types): the `ObjectFormSchema` key taxonomy lists `modalSize` as a tombstone on the spec form view

Clause-②: no
Metadata-protocol: none

The key taxonomy in the `ObjectFormSchema` doc comment, which ships in the package's `.d.ts`, listed `modalSize` among the keys that share a name and meaning with the spec `FormViewSchema`. `@objectstack/spec` 19.0.0 retires `modalSize` from the form view (ADR-0049), so the comment now lists it under the ObjectUI extensions, beside `drawerSide` and `drawerWidth`: a tombstone on the spec form view that the React `ObjectForm` block keeps as its own prop. No type changes.
