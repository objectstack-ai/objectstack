---
'@objectstack/rest': patch
---

fix(rest): the history and diff of a dashboard, app or book two packages hold resolve the named package

`GET /meta/:type/:name/history?package=ID` and `/diff?package=ID` of a
`dashboard`, `app` or `book` that two packages hold answered `409` (ambiguous —
name the package) even when `package` WAS named. These types are gated per
caller, so the doors read the item's current document first, through
`fetchCurrentMetaDocument`, which asked for it by type and name alone — the
`package` selector was not passed through, so it could not choose between the
two holders, and the `409` fired before the versions read (which does take the
package) was reached. The selector is now threaded to that first read, as it
already is to the versions read: a named package resolves to one holder, and a
read naming no package of a two-holder name still refuses `409`.

Clause-②: no
Metadata-protocol: none
