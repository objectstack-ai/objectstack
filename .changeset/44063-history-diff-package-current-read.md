---
'@objectstack/rest': patch
---

fix(rest): the history and diff of a dashboard, app, book or doc two packages hold resolve the named package

`GET /meta/:type/:name/history?package=ID` and `/diff?package=ID` of a
`dashboard`, `app`, `book` or `doc` that two packages hold answered `409`
(ambiguous — name the package) even when `package` WAS named. These types are
gated per caller, so the doors read the item's current document first, through
`fetchCurrentMetaDocument`, which asked for it by type and name alone — the
`package` selector was not passed through, so it could not choose between the
two holders, and the `409` fired before the versions read (which does take the
package) was reached. The selector is now threaded to that first read, as it
already is to the versions read: a named package resolves to one holder, and a
read naming no package of a two-holder name still refuses `409`.

Threading the selector makes that first read a precise qualifier read, so where
the named package holds no item of the name while another holder does — a
package that stored then deleted the name while another ships it in code, or a
`view` addressed with `?package=` (a type gated per caller but not stored per
package) — it refuses `not-held-by-qualifier`. The name IS held, so that first
read is retried by name alone and the door carries on with what the by-name read
answers — exactly as it did before the selector reached the first read: the
holder's own log for a `dashboard`, `app`, `book` or `doc`, and the `400` ("drop
the `package` selector") a `view` answers. The by-name read's own refusals
stand, and a read naming no package of a two-holder name still refuses the
ambiguous `409`.

Clause-②: no
Metadata-protocol: none
