---
'@objectstack/rest': patch
---

fix(rest): an administrator reading a public `form` item on a walled posture is told why it is not offered

Clause-②: no
Metadata-protocol: none

Since forms became their own metadata type, a public form is a `form` item, but `GET /meta/form/NAME` (and `/meta/forms/NAME`) carried no intake reason: only `GET /meta/view/NAME` stamped one. On a walled tenancy posture (`isolated` or `group`) an administrator reading an open public form bound to an organization-walled object now gets the same `_diagnostics.warnings` entry the view read gave, located at the item's own `sharing` and naming the slug, the object, its organization column and the posture, on both the cached and the uncached read. The form item is judged the way the anonymous form doors and the save/publish advisory already judge it: its own `sharing` and its own `object`. An open posture, a `tenancy: { enabled: false }` object or a form not open to anonymous intake gets no warning, and the cached read's ETag is unchanged when there is none.
