---
'@objectstack/metadata-protocol': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
'@object-ui/console': patch
---

fix(metadata-protocol): the doc list lists the environment's own doc beside the packages that ship its name

Clause-②: no
Metadata-protocol: none

- `GET /api/v1/meta/doc` (and `getMetaItems({ type: 'doc' })` on both faces) left out the environment's own doc when
  one or more enabled packages ship a doc of the same name, while `GET /api/v1/meta/doc/NAME` serves that doc first.
  The list now holds it beside each package's doc, under the environment's envelope: no `_packageId` or
  `_packageVersion`, and its own `_provenance`, as the by-name read serves it.
- Each package's doc of the name keeps its own body and envelope in the same list. A list scoped to a package
  (`?package=X`) is unchanged, and every other type keeps leaving such an entry out.
- The MCP docs tool `read_package_doc`, called with no `package`, now answers the environment's own page of a name
  that one or more installed apps also ship, as `GET /api/v1/meta/doc/NAME` does; before, it answered the app's page
  beside one app and refused with a 400 beside two. With no environment page, a name two or more apps ship is still
  refused until `package` names one, and the refusal names only those apps. A search hit for the environment's page
  reads back as that page.
- A book that belongs to a package shows that package's own doc of a name, not the environment's doc of the same
  name: `resolveBookTree` (and so `GET /api/v1/meta/book/NAME/tree`) and the Console docs sidebar leave the
  environment's doc out of a group's derived members, its `...` rest, an explicit `group` placement and the
  Uncategorized group wherever one of the book's packages (the book's own, or a group's `package`) ships a doc of that
  name, whatever order the groups come in. A page a group pins, by name or as `{ doc }`, still resolves to the group's
  package's doc first, then the environment's, then the last listed. The environment's doc still appears in a book none
  of whose packages ships that name. For a book that names no package, `resolveBookTree` and the tree route resolve it
  as before, and the tree's response shape is unchanged; the Console sidebar reads such a book one doc per name, as
  the next bullet says.
- The Console docs sidebar now reads a name several docs share as one doc, the way the book tree route does: the
  group's package's doc, else the environment's, else the last listed, so the sidebar and the tree route list the
  same pages.
