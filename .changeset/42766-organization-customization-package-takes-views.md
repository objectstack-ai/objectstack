---
'@objectstack/spec': minor
'@objectstack/metadata-core': minor
'@objectstack/metadata-protocol': minor
'@objectstack/runtime': minor
'@objectstack/cloud-connection': minor
'@objectstack/cli': patch
'@object-ui/app-shell': patch
---

feat(spec): the organization customization package takes shared views

Clause-②: yes (widening)
Metadata-protocol: added

A shared view of a platform object, such as Users, Organizations or Teams, can be saved into the organization customization package (`com.objectstack.organization-customization`), published, exported and installed into another environment. Before, a save of any view into it was refused with `422 WRITABLE_PACKAGE_REQUIRED`, and the only place left for such a view was a business app.

The package's row now serves `admittedTypes: ['position', 'permission', 'view']`, and a refusal of another type names the three. When a create names no package, this package still comes first for a position or a permission set. For a view it is listed in its ordinary place, because it is a view's home only when the object is the platform's.

A view in it follows the rules of a view in any package. A view of an app's object is refused at publish, because the package declares no dependency on the app, and a view never overrides one the platform ships. An install writes permission sets, then positions, then views. `os package install` names no item types in its success line any more.

`@objectstack/spec/kernel` and `@objectstack/spec/browser-safe` export `isOrganizationCustomizationNamedFirst(type)`, true for the two types the package is named first for.
