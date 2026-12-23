---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): a pending draft in a list read by package carries the package that holds it, so the email template preview shows that draft's own publish verdict

Clause-②: no
Metadata-protocol: none

A list of one package's metadata with drafts previewed (`GET /meta/:type?package=…&preview=draft`, and the reads made inside the server) gave a draft the `_packageId` of another installed package when that package ships the same name in code. It happened for `email_template`, `dashboard`, `report`, `view` and `doc`. The draft carried the other package's `_packageVersion`, `_provenance` and lock keys as well. The draft now keeps the package that holds it and nothing of the other package, as the read of one item with drafts previewed already answered. A draft held by a package's customization (`<package>.custom`), read in the list of that customization, is corrected in the same way.

`POST /email/render` with `previewDrafts` asks for the publish verdict at that package. It answered no verdict for such a draft, or the verdict of another draft of the same name: "can be published" for a draft whose publish is refused, and the reverse. It answers the verdict of the draft it renders.

Published items in these lists, and lists that name no package, answer as before.
