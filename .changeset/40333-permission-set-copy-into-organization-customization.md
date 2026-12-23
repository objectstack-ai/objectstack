---
'@objectstack/runtime': patch
---

fix(runtime): a permission-set copy into the organization customization package is judged as the plain create into it is

Clause-②: yes (widening)
Metadata-protocol: none

`POST /api/v1/security/permission-sets/:name/clone` with `package` naming the installed organization customization package (`com.objectstack.organization-customization`, its id and its `org_customization` namespace) no longer asks the two dependency-closure questions, the source's package and the objects the set grants on. Only the installed and writable questions remain, as at the save into that package, which already admits a set granting on any installed app's objects. A copy of an app-shipped set, or of a set in that package that grants on an app object, used to be refused `409 RESOURCE_CONFLICT` (`new_similar_target_outside_closure`) while the same set created by hand saved there; it now lands in the package, 200. A package that only shares the id, under another namespace, is still judged by the full rule. No key, code or route changes, and nothing an author wrote needs a change.

An export of that package holding a set that grants on an app's object installs only where that app's objects exist, or where that package already holds a published set of the same name that grants on that object: elsewhere, the install answers one `422 INVALID_METADATA` that lists every such set and writes none, a set created by hand included.
